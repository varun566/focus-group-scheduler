import { trace } from "@opentelemetry/api";
import Fastify, { type FastifyBaseLogger } from "fastify";
import {
  cancelBooking,
  createBooking,
  getBooking,
  getModeratorSchedule,
  getSchedule,
  type BookingRequest,
} from "./bookings";
import type { Db } from "./db";
import { servePage } from "./page";
import { facilityDate } from "./time";

const MAX_INT = 2_147_483_647; // Postgres int, so larger ids fail validation, not the query
const id = { type: "integer", minimum: 1, maximum: MAX_INT };
const idParams = { type: "object", properties: { id } };
// Year 0 is a valid date to the format check, but Postgres has no such year.
const pattern = "^(?!0000)";
const date = { type: "string", format: "date", pattern };

const bookingSchema = {
  body: {
    type: "object",
    required: ["roomId", "moderatorId", "start", "end"],
    additionalProperties: false,
    properties: {
      roomId: id,
      moderatorId: id,
      // date-time requires an offset, so every accepted time is an exact instant.
      start: { type: "string", format: "date-time", pattern },
      end: { type: "string", format: "date-time", pattern },
    },
  },
  headers: {
    type: "object",
    properties: { "idempotency-key": { type: "string", minLength: 1, maxLength: 255 } },
  },
};

const ERROR_STATUS = {
  slot_taken: 409,
  unknown_room_or_moderator: 422,
  idempotency_key_reused: 422,
} as const;

/**
 * Accepts UTC and Area/City names. Node also knows names like "+05:00" and "CET", but
 * Postgres reads those differently (reversed sign, no daylight saving time), so the day
 * would be wrong.
 */
function isTimeZone(tz: string): boolean {
  if (tz !== "UTC" && !tz.includes("/")) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function buildApp(db: Db, logger?: FastifyBaseLogger, allowReset = false) {
  const app = Fastify(logger ? { loggerInstance: logger } : { logger: false });

  app.setErrorHandler((error: Error & { statusCode?: number }, req, reply) => {
    const status = error.statusCode ?? 500;
    if (status < 500) {
      return reply.code(status).send({ error: "invalid_request", message: error.message });
    }
    // The details go to the log. The client gets nothing internal.
    req.log.error({ err: error }, "request failed");
    return reply.code(500).send({ error: "internal_error" });
  });

  // The HTTP instrumentation cannot see Fastify's routes and names every span "POST".
  app.addHook("onRequest", (req, _reply, done) => {
    const route = req.routeOptions.url;
    if (route) {
      trace.getActiveSpan()?.updateName(`${req.method} ${route}`).setAttribute("http.route", route);
    }
    done();
  });

  // Liveness does not check the database. Restarting this process would not fix it.
  app.get("/healthz", () => ({ status: "ok" }));
  app.get("/readyz", async () => {
    await db.query("SELECT 1");
    return { status: "ready" };
  });

  app.post<{ Body: BookingRequest; Headers: { "idempotency-key"?: string } }>(
    "/bookings",
    { schema: bookingSchema },
    async (req, reply) => {
      // Written this way round so that a time Date cannot parse is rejected too.
      if (!(Date.parse(req.body.start) < Date.parse(req.body.end))) {
        return reply
          .code(400)
          .send({ error: "invalid_request", message: "end must be after start" });
      }
      const result = await createBooking(db, req.body, req.headers["idempotency-key"]);
      if (!("booking" in result)) {
        req.log.warn({ outcome: result.outcome, ...req.body }, "booking rejected");
        return reply.code(ERROR_STATUS[result.outcome]).send({ error: result.outcome });
      }
      if (result.outcome === "replayed") reply.header("idempotent-replayed", "true");
      return reply.code(201).send(result.booking);
    },
  );

  app.get<{ Params: { id: number } }>(
    "/bookings/:id",
    { schema: { params: idParams } },
    async (req, reply) => {
      const booking = await getBooking(db, String(req.params.id));
      return booking ?? reply.code(404).send({ error: "not_found" });
    },
  );

  app.post<{ Params: { id: number } }>(
    "/bookings/:id/cancel",
    { schema: { params: idParams } },
    async (req, reply) => {
      const booking = await cancelBooking(db, String(req.params.id));
      return booking ?? reply.code(404).send({ error: "not_found" });
    },
  );

  app.get("/facilities", async () => {
    const { rows } = await db.query(
      `SELECT f.id, f.name, f.tz AS "timeZone",
              json_agg(json_build_object('id', r.id, 'name', r.name) ORDER BY r.id) AS rooms
       FROM facilities f JOIN rooms r ON r.facility_id = f.id GROUP BY f.id ORDER BY f.id`,
    );
    return rows;
  });

  app.get("/moderators", async () => {
    const { rows } = await db.query("SELECT id, name FROM moderators ORDER BY id");
    return rows;
  });

  // Without ?date this shows today, meaning today at the facility and not on the server.
  app.get<{ Params: { id: number }; Querystring: { date?: string } }>(
    "/facilities/:id/schedule",
    {
      schema: {
        params: idParams,
        querystring: { type: "object", properties: { date } },
      },
    },
    async (req, reply) => {
      const { rows } = await db.query<{ tz: string }>("SELECT tz FROM facilities WHERE id = $1", [
        req.params.id,
      ]);
      const tz = rows[0]?.tz;
      if (!tz) return reply.code(404).send({ error: "not_found" });
      const date = req.query.date ?? facilityDate(new Date(), tz);
      return { date, timeZone: tz, bookings: await getSchedule(db, req.params.id, date) };
    },
  );

  // A moderator works in several time zones, so the caller says whose day it is.
  app.get<{ Params: { id: number }; Querystring: { date?: string; tz: string } }>(
    "/moderators/:id/schedule",
    {
      schema: {
        params: idParams,
        querystring: {
          type: "object",
          properties: { date, tz: { type: "string", default: "UTC" } },
        },
      },
    },
    async (req, reply) => {
      const { tz } = req.query;
      if (!isTimeZone(tz)) {
        return reply.code(400).send({
          error: "invalid_request",
          message: "tz must be UTC or an IANA name such as America/New_York",
        });
      }
      const { rows } = await db.query("SELECT 1 FROM moderators WHERE id = $1", [req.params.id]);
      if (!rows[0]) return reply.code(404).send({ error: "not_found" });
      const date = req.query.date ?? facilityDate(new Date(), tz);
      const bookings = await getModeratorSchedule(db, req.params.id, date, tz);
      return { date, timeZone: tz, bookings };
    },
  );

  // The page shows its Reset button only where the route below exists.
  app.get("/features", () => ({ reset: allowReset }));
  if (allowReset) {
    app.post("/reset", async () => {
      await db.query("TRUNCATE bookings RESTART IDENTITY");
      return { status: "reset" };
    });
  }

  servePage(app);
  return app;
}
