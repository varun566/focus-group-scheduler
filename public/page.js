// The page only calls the public API. It makes no booking decisions of its own: every
// "booked" or "taken" shown here is the server's answer.
const OPEN = 8; // the hours that can be booked from this page, in the facility's time
const CLOSE = 20;
const HOUR = 3_600_000;

const $ = (id) => document.getElementById(id);
let facilities = [];
let moderators = [];
let day = { date: "", timeZone: "UTC", bookings: [] };
let selected; // the booking open in the dialog
let newest; // id of the booking to highlight
let busy = false;

// --- Small helpers

function element(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

async function call(path, options) {
  const res = await fetch(path, options);
  return { status: res.status, body: await res.json() };
}

async function load(path) {
  const { status, body } = await call(path);
  if (status !== 200) throw new Error(body.message ?? body.error);
  return body;
}

/** crypto.randomUUID is missing on plain HTTP pages, getRandomValues is not. */
const newKey = () => crypto.getRandomValues(new Uint32Array(4)).join("-");

function postBooking({ roomId, moderatorId, start, end }, key = newKey()) {
  return call("/bookings", {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": key },
    body: JSON.stringify({ roomId, moderatorId, start, end }),
  });
}

// --- Time. The API gives local times; only a click has to be turned into an instant.

/** How far a zone is ahead of UTC at an instant, in milliseconds. */
function zoneOffset(instant, timeZone) {
  const format = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" });
  const name = format.formatToParts(instant).find((p) => p.type === "timeZoneName").value;
  const [, sign, hours, minutes] = /([+-])(\d+):(\d+)/.exec(name) ?? [null, "+", 0, 0];
  return (sign === "-" ? -1 : 1) * (hours * 60 + Number(minutes)) * 60_000;
}

/** The instant when a facility's clock shows this hour on this date. */
function instantAt(date, hour, timeZone) {
  const wall = Date.parse(`${date}T00:00:00Z`) + hour * HOUR;
  // The first guess can land on the wrong side of a clock change, so look twice.
  const guess = wall - zoneOffset(wall, timeZone);
  return wall - zoneOffset(guess, timeZone);
}

/** Hours since midnight of the shown day. Times on another day are cut off at 0 or 24. */
function hourOf(local) {
  const date = local.slice(0, 10);
  if (date !== day.date) return date < day.date ? 0 : 24;
  return Number(local.slice(11, 13)) + Number(local.slice(14, 16)) / 60;
}

function clock(hour) {
  const minutes = String(Math.round((hour % 1) * 60)).padStart(2, "0");
  return `${Math.floor(hour) % 12 || 12}:${minutes} ${hour % 24 < 12 ? "AM" : "PM"}`;
}

// --- Names

const facility = () => facilities.find((f) => f.id === Number($("facility").value));
const roomName = (id) => facility().rooms.find((r) => r.id === id)?.name ?? `Room ${id}`;
const moderatorName = (id) => moderators.find((m) => m.id === id)?.name ?? `Moderator ${id}`;

// --- Calendar

const slotAt = (roomId, hour) => {
  const start = instantAt(day.date, hour, day.timeZone);
  return {
    roomId,
    hour,
    moderatorId: Number($("moderator").value),
    start: new Date(start).toISOString(),
    end: new Date(start + HOUR).toISOString(),
  };
};
const isPast = (slot) => Date.parse(slot.start) < Date.now();
const overlaps = (a, b) =>
  Date.parse(a.start) < Date.parse(b.end) && Date.parse(b.start) < Date.parse(a.end);

function slotButton(room, hour) {
  const slot = slotAt(room.id, hour);
  const button = element("button", {
    type: "button",
    className: "slot",
    textContent: "Book",
    disabled: isPast(slot),
    onclick: () => run(() => book(slotAt(room.id, hour))),
  });
  button.setAttribute("aria-label", `Book ${room.name} at ${clock(hour)}`);
  return button;
}

function bookingButton(booking, firstHour) {
  const from = hourOf(booking.startLocal);
  const to = hourOf(booking.endLocal);
  const button = element(
    "button",
    { type: "button", className: "booking", onclick: () => openDetails(booking) },
    element("span", { textContent: moderatorName(booking.moderatorId) }),
    element("span", { textContent: `${clock(from)} to ${clock(to)}` }),
  );
  if (booking.id === newest) button.classList.add("new");
  button.style.top = `calc(var(--hour) * ${from - firstHour} + 1px)`;
  button.style.height = `calc(var(--hour) * ${to - from} - 3px)`;
  return button;
}

function draw() {
  const { rooms, name } = facility();
  // Bookings made through the API can be at any hour, so make room for those too.
  const first = Math.min(OPEN, ...day.bookings.map((b) => Math.floor(hourOf(b.startLocal))));
  const last = Math.max(CLOSE, ...day.bookings.map((b) => Math.ceil(hourOf(b.endLocal))));
  const hours = Array.from({ length: last - first }, (_, i) => first + i);

  const title = new Date(`${day.date}T00:00:00Z`).toLocaleDateString("en-US", {
    dateStyle: "full",
    timeZone: "UTC",
  });
  $("day-title").textContent = `${name}, ${title}`;
  $("zone").textContent = `Times are local to the facility (${day.timeZone}).`;

  const labels = hours.map((h) => element("div", { className: "hour", textContent: clock(h) }));
  const columns = rooms.map((room) => {
    const slots = hours.map((h) =>
      h >= OPEN && h < CLOSE
        ? slotButton(room, h)
        : element("button", { className: "slot", disabled: true }),
    );
    const booked = day.bookings.filter((b) => b.roomId === room.id);
    const blocks = booked.map((b) => bookingButton(b, first));
    return element("div", { className: "room" }, ...slots, ...blocks);
  });
  $("calendar").style.setProperty("--rooms", rooms.length);
  $("calendar").replaceChildren(
    element("div", { className: "room-name" }),
    ...rooms.map((r) => element("div", { className: "room-name", textContent: r.name })),
    element("div", {}, ...labels),
    ...columns,
  );
}

let latestLoad = 0;
async function refresh() {
  const load_ = ++latestLoad;
  const next = await load(`/facilities/${$("facility").value}/schedule?date=${$("date").value}`);
  if (load_ !== latestLoad) return; // a newer choice is already loading
  day = next;
  draw();
}

// --- Actions

function report(status, text) {
  const good = status < 300;
  $("no-activity").hidden = true;
  $("activity").prepend(
    element(
      "li",
      {},
      element("b", { className: good ? "good" : "bad", textContent: status || "!" }),
      element("span", { textContent: text }),
    ),
  );
  while ($("activity").children.length > 8) $("activity").lastChild.remove();
}

/** Runs one action at a time, and shows a failure instead of hiding it. */
async function run(action) {
  if (busy) return;
  busy = true;
  for (const id of ["facility", "date", "moderator", "race", "repeat"]) $(id).disabled = true;
  try {
    await action();
  } catch (e) {
    report(0, `Something went wrong: ${e.message}`);
  } finally {
    busy = false;
    for (const id of ["facility", "date", "moderator", "race", "repeat"]) $(id).disabled = false;
  }
}

async function book(slot) {
  const { status, body } = await postBooking(slot);
  if (status === 201) newest = body.id;
  await refresh();
  const place = `${roomName(slot.roomId)}, ${clock(slot.hour)}`;
  if (status === 201) return report(status, `Booked ${place}.`);
  if (status !== 409) return report(status, body.message ?? body.error);
  // The API says only that the slot is taken. The refreshed calendar shows by whom.
  const roomTaken = day.bookings.some((b) => b.roomId === slot.roomId && overlaps(b, slot));
  report(
    status,
    roomTaken
      ? `${place}: this slot is already taken.`
      : `${moderatorName(slot.moderatorId)} is already booked at ${clock(slot.hour)}, in another room.`,
  );
}

/** The first slot of the day when both the room and the chosen moderator are free. */
async function findFreeSlot() {
  await refresh();
  const zone = encodeURIComponent(day.timeZone);
  const path = `/moderators/${$("moderator").value}/schedule?date=${day.date}&tz=${zone}`;
  const { bookings: moderatorBookings } = await load(path);
  for (let hour = OPEN; hour < CLOSE; hour++) {
    for (const room of facility().rooms) {
      const slot = slotAt(room.id, hour);
      const roomBookings = day.bookings.filter((b) => b.roomId === room.id);
      const taken = [...roomBookings, ...moderatorBookings].some((b) => overlaps(b, slot));
      if (!taken && !isPast(slot)) return slot;
    }
  }
  throw new Error("no free slot on this day. Pick another day.");
}

function tally(...counts) {
  const items = counts.map(([className, count, label]) =>
    element("div", { className }, element("strong", { textContent: count }), label),
  );
  return element("div", { className: "tally" }, ...items);
}

async function race() {
  $("result").replaceChildren("Sending 500 requests…");
  try {
    const slot = await findFreeSlot();
    const answers = await Promise.all(
      Array.from({ length: 500 }, (_, i) =>
        postBooking({ ...slot, moderatorId: moderators[i % moderators.length].id }),
      ),
    );
    const booked = answers.filter((a) => a.status === 201);
    const refused = answers.filter((a) => a.status === 409).length;
    const other = answers.length - booked.length - refused;
    newest = booked[0]?.body.id;
    await refresh();
    const counts = [
      ["good", booked.length, "booked"],
      ["bad", refused, "refused"],
    ];
    if (other) counts.push(["bad", other, "failed"]);
    const place = `${roomName(slot.roomId)}, ${clock(slot.hour)}`;
    $("result").replaceChildren(tally(...counts), element("p", { textContent: place }));
  } catch (e) {
    $("result").replaceChildren();
    throw e;
  }
}

async function repeat() {
  $("result").replaceChildren("Sending the same request 5 times…");
  try {
    const slot = await findFreeSlot();
    const key = newKey();
    const answers = await Promise.all(Array.from({ length: 5 }, () => postBooking(slot, key)));
    const accepted = answers.filter((a) => a.status === 201);
    const ids = [...new Set(accepted.map((a) => a.body.id))];
    newest = ids[0];
    await refresh();
    $("result").replaceChildren(
      tally(["", answers.length, "requests"], ["good", ids.length, "booking made"]),
      element("p", {
        textContent: `${accepted.length} of 5 answers were booking ${ids.join(", ")}.`,
      }),
    );
  } catch (e) {
    $("result").replaceChildren();
    throw e;
  }
}

function openDetails(booking) {
  if (busy) return;
  selected = booking;
  const time = `${clock(hourOf(booking.startLocal))} to ${clock(hourOf(booking.endLocal))}`;
  $("details-title").textContent = `${roomName(booking.roomId)}, ${time}`;
  $("details-text").textContent =
    `Booking ${booking.id}, with ${moderatorName(booking.moderatorId)}.`;
  $("details").showModal();
}

async function cancelSelected() {
  const { status, body } = await call(`/bookings/${selected.id}/cancel`, { method: "POST" });
  await refresh();
  const place = `${roomName(selected.roomId)}, ${clock(hourOf(selected.startLocal))}`;
  report(status, status === 200 ? `Canceled ${place}. The slot is free again.` : body.error);
}

function bookSelectedAgain() {
  const { roomId, start, end, startLocal } = selected;
  const moderatorId = Number($("moderator").value);
  return book({ roomId, start, end, moderatorId, hour: hourOf(startLocal) });
}

// --- Start

const options = (items) =>
  items.map(({ id, name }) => element("option", { value: id, textContent: name }));

async function start() {
  [facilities, moderators] = await Promise.all([load("/facilities"), load("/moderators")]);
  $("facility").append(...options(facilities));
  $("moderator").append(...options(moderators));
  // Tomorrow, so that every slot is still free to book.
  const zone = facility().timeZone;
  const tomorrow = Date.now() + 24 * HOUR;
  $("date").value = new Date(tomorrow + zoneOffset(tomorrow, zone)).toISOString().slice(0, 10);
  await refresh();
}

const show = () => $("date").value && refresh().catch((e) => report(0, e.message));
$("facility").onchange = show;
$("date").onchange = show;
$("race").onclick = () => run(race);
$("repeat").onclick = () => run(repeat);
$("close").onclick = () => $("details").close();
$("cancel").onclick = () => {
  $("details").close();
  void run(cancelSelected);
};
$("again").onclick = () => {
  $("details").close();
  void run(bookSelectedAgain);
};
// Shows bookings made elsewhere, such as in the terminal demo.
window.addEventListener("focus", () => !busy && day.date && show());

start().catch((e) => {
  $("day-title").textContent = "The calendar could not be loaded";
  report(0, e.message);
});
