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
let newest; // id of the booking to animate
let clash; // the refused request to mark in red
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

const facilityId = () => Number(document.querySelector('[name="facility"]:checked').value);
const facility = () => facilities.find((f) => f.id === facilityId());
const city = (timeZone) => timeZone.split("/")[1].replaceAll("_", " ");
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
    textContent: "+ Book",
    disabled: isPast(slot),
    onclick: () => run(() => book(slotAt(room.id, hour))),
  });
  button.setAttribute("aria-label", `Book ${room.name} at ${clock(hour)}`);
  if (clash?.roomId === room.id && overlaps(clash, slot)) {
    button.classList.add("refused");
    button.textContent = "Refused";
  }
  return button;
}

function bookingButton(booking, firstHour) {
  const from = hourOf(booking.startLocal);
  const to = hourOf(booking.endLocal);
  const button = element(
    "button",
    { type: "button", className: "booking", onclick: () => openDetails(booking) },
    element("span", { className: "badge", textContent: booking.moderatorId, ariaHidden: "true" }),
    element(
      "span",
      { className: "who-text" },
      element("span", { textContent: moderatorName(booking.moderatorId) }),
      element("span", { textContent: `${clock(from)} to ${clock(to)}` }),
    ),
  );
  // Steps of 137.5 degrees keep neighboring moderators far apart in color.
  button.style.setProperty("--hue", (195 + (booking.moderatorId - 1) * 137.5) % 360);
  if (booking.id === newest) button.classList.add("new");
  const inTheWay = booking.roomId === clash?.roomId || booking.moderatorId === clash?.moderatorId;
  if (inTheWay && overlaps(booking, clash)) button.classList.add("clash");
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
  $("zone").textContent = `All times are ${city(day.timeZone)} time (${day.timeZone}).`;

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
  const next = await load(`/facilities/${facilityId()}/schedule?date=${$("date").value}`);
  if (load_ !== latestLoad) return; // a newer choice is already loading
  day = next;
  draw();
}

// --- Actions

/** Explains the last answer in the side column. The picture is optional. */
function explain(kind, verdict, explanation, ...picture) {
  $("result").className = `card ${kind}`;
  $("verdict").textContent = verdict;
  $("picture").replaceChildren(...picture);
  $("explanation").textContent = explanation;
}

const tick = (step) => document.querySelector(`[data-step="${step}"]`).classList.add("done");

function report(status, text) {
  $("no-activity").hidden = true;
  $("activity").prepend(
    element(
      "li",
      {},
      element("b", {
        className: status >= 200 && status < 300 ? "good" : "bad",
        textContent: status || "!",
      }),
      element("span", { textContent: text }),
    ),
  );
  while ($("activity").children.length > 6) $("activity").lastChild.remove();
}

function fail(message) {
  explain("no", "Something went wrong", message);
  report(0, message);
}

const CONTROLS = ["facilities", "previous", "date", "next", "moderator", "race", "repeat", "reset"];
function setBusy(value) {
  busy = value;
  for (const id of CONTROLS) $(id).disabled = value;
}

/** Runs one action at a time, and shows a failure instead of hiding it. */
async function run(action) {
  if (busy) return;
  setBusy(true);
  newest = clash = undefined;
  try {
    await action();
  } catch (e) {
    fail(e.message);
  } finally {
    setBusy(false);
  }
}

async function book(slot) {
  const { status, body } = await postBooking(slot);
  if (status === 201) newest = body.id;
  if (status === 409) clash = slot;
  await refresh();
  const room = roomName(slot.roomId);
  const moderator = moderatorName(slot.moderatorId);
  const time = clock(slot.hour);
  if (status === 201) {
    tick("book");
    explain("yes", "✓ Booked", `${moderator} now has ${room} at ${time}. Nobody else can take it.`);
    return report(status, `Booked ${room}, ${time}.`);
  }
  if (status !== 409) throw new Error(body.message ?? body.error);
  // The API says only that the slot is taken. The refreshed calendar shows by whom.
  if (day.bookings.some((b) => b.roomId === slot.roomId && overlaps(b, slot))) {
    tick("again");
    explain("no", "✕ Refused", `${room} is already booked at ${time}. The first booking is safe.`);
    return report(status, `${room}, ${time}: this slot is already taken.`);
  }
  tick("moderator");
  explain(
    "no",
    "✕ Refused",
    `${room} is free, but ${moderator} is in another room at ${time}. ` +
      "One person cannot run two sessions at once.",
  );
  report(status, `${moderator} is already booked at ${time}, in another room.`);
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

/** One dot for each request. Each is colored when its own answer arrives. */
function dotsFor(count, className = "dots") {
  const dots = Array.from({ length: count }, () => element("i"));
  return { dots, grid: element("div", { className, ariaHidden: "true" }, ...dots) };
}

async function race() {
  explain("", "", "Finding a free slot…");
  const slot = await findFreeSlot();
  const place = `${roomName(slot.roomId)} at ${clock(slot.hour)}`;
  const { dots, grid } = dotsFor(500);
  const counts = { booked: 0, refused: 0, failed: 0 };
  const picture = () => {
    const items = [
      ["good", counts.booked, "booked"],
      ["bad", counts.refused, "refused"],
    ];
    if (counts.failed) items.push(["bad", counts.failed, "failed"]);
    $("picture").replaceChildren(tally(...items), grid);
  };
  explain("", "", `500 requests are asking for ${place}…`);
  picture();

  await Promise.all(
    dots.map(async (dot, i) => {
      const moderatorId = moderators[i % moderators.length].id;
      const { status, body } = await postBooking({ ...slot, moderatorId });
      const outcome = { 201: "booked", 409: "refused" }[status] ?? "failed";
      if (status === 201) newest = body.id;
      counts[outcome]++;
      dot.className = outcome;
      picture();
    }),
  );
  await refresh();
  tick("race");
  const summary = `${counts.booked} booked, ${counts.refused} refused`;
  $("result").className = `card ${counts.booked === 1 && !counts.failed ? "yes" : "no"}`;
  $("explanation").textContent =
    `500 requests asked for ${place}. Each dot is one request, and the green one got the room. ` +
    "A browser sends about 6 at a time.";
  report(counts.failed ? 0 : 201, `500 requests for ${place}: ${summary}.`);
}

async function repeat() {
  explain("", "", "Finding a free slot…");
  const slot = await findFreeSlot();
  const place = `${roomName(slot.roomId)} at ${clock(slot.hour)}`;
  const key = newKey();
  const answers = await Promise.all(Array.from({ length: 5 }, () => postBooking(slot, key)));
  const accepted = answers.filter((a) => a.status === 201);
  const ids = [...new Set(accepted.map((a) => a.body.id))];
  newest = ids[0];
  await refresh();
  tick("repeat");
  const right = accepted.length === 5 && ids.length === 1;
  explain(
    right ? "yes" : "no",
    "",
    `${accepted.length} of 5 answers were booking ${ids.join(", ")}, for ${place}. ` +
      "If an app loses its connection and tries again, it cannot book twice.",
    tally(["", answers.length, "requests"], ["good", ids.length, "booking made"]),
  );
  report(accepted[0]?.status ?? 0, `Same request 5 times: ${ids.length} booking made.`);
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
  if (status !== 200) throw new Error(body.message ?? body.error);
  const room = roomName(selected.roomId);
  const time = clock(hourOf(selected.startLocal));
  tick("cancel");
  explain("yes", "✓ Canceled", `${room} at ${time} is free again, and anyone can book it.`);
  report(status, `Canceled ${room}, ${time}. The slot is free again.`);
}

function bookSelectedAgain() {
  const { roomId, start, end, startLocal } = selected;
  const moderatorId = Number($("moderator").value);
  return book({ roomId, start, end, moderatorId, hour: hourOf(startLocal) });
}

// --- Start

const options = (items) =>
  items.map(({ id, name }) => element("option", { value: id, textContent: name }));

function facilityCard({ id, name, timeZone }, index) {
  const input = element("input", {
    type: "radio",
    name: "facility",
    value: id,
    checked: index === 0,
    onchange: show,
  });
  const now = element("span", { className: "now" });
  now.dataset.zone = timeZone;
  return element(
    "label",
    { className: "facility", title: name },
    input,
    element("span", { className: "city", textContent: city(timeZone) }),
    now,
    element("span", { className: "name", textContent: name }),
  );
}

function updateClocks() {
  for (const node of document.querySelectorAll(".now")) {
    node.textContent = new Date().toLocaleTimeString("en-US", {
      timeZone: node.dataset.zone,
      hour: "numeric",
      minute: "2-digit",
    });
  }
}

async function start() {
  [facilities, moderators] = await Promise.all([load("/facilities"), load("/moderators")]);
  $("facilities").append(...facilities.map(facilityCard));
  $("moderator").append(...options(moderators));
  updateClocks();
  setInterval(updateClocks, 5_000);
  $("reset").hidden = !(await load("/features")).reset;
  await showFirstDay();
}

/** Tomorrow at the first facility, so that every slot is still free to book. */
async function showFirstDay() {
  document.querySelector('[name="facility"]').checked = true;
  $("moderator").selectedIndex = 0;
  const tomorrow = Date.now() + 24 * HOUR;
  const local = tomorrow + zoneOffset(tomorrow, facility().timeZone);
  $("date").value = new Date(local).toISOString().slice(0, 10);
  await refresh();
}

async function reset() {
  const { status, body } = await call("/reset", { method: "POST" });
  if (status !== 200) throw new Error(body.message ?? body.error);
  await showFirstDay();
  for (const step of document.querySelectorAll("#steps .done")) step.classList.remove("done");
  $("activity").replaceChildren();
  $("no-activity").hidden = false;
  explain("", "", "Every booking is cleared. Click an empty slot to book it.");
}

function show() {
  newest = clash = undefined;
  if ($("date").value) refresh().catch((e) => fail(e.message));
}
function moveDay(days) {
  const date = Date.parse(`${$("date").value || day.date}T00:00:00Z`) + days * 24 * HOUR;
  $("date").value = new Date(date).toISOString().slice(0, 10);
  show();
}
$("previous").onclick = () => moveDay(-1);
$("next").onclick = () => moveDay(1);
$("date").onchange = show;
$("race").onclick = () => run(race);
$("repeat").onclick = () => run(repeat);
$("reset").onclick = () => $("confirm").showModal();
$("keep").onclick = () => $("confirm").close();
$("confirm-reset").onclick = () => {
  $("confirm").close();
  void run(reset);
};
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
  fail(e.message);
});
