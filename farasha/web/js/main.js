// The page: screens, buttons, settings, and the loop that feeds the show.

import { Demo } from "./demo.js";
import { Feed } from "./feed.js";
import { KINDS, Move } from "./gesture.js";
import { Recorder, save } from "./recorder.js";
import { Show } from "./show.js";
import { Sound } from "./sound.js";
import { TEXT } from "./text.js";
import { Vision } from "./vision.js";
import { NAMES, SIZE, drawWings } from "./wings.js";

const $ = (id) => document.getElementById(id);
const AMOUNTS = { few: 180, some: 340, many: 560 };

// ---------- settings that last ----------
const VERSION = 2; // 2: the peace sign became the move
const defaults = { language: "ar", moves: ["peace"], output: true, species: NAMES, amount: "some", sound: true, friends: false, mirror: true, camera: "" };
const settings = (() => {
  try {
    const saved = JSON.parse(localStorage.getItem("farasha") ?? "{}");
    if (saved.version !== VERSION) delete saved.moves;
    const s = { ...defaults, ...saved, version: VERSION };
    s.moves = KINDS.filter((k) => s.moves.includes(k));
    s.species = NAMES.filter((k) => s.species.includes(k));
    if (!s.moves.length) s.moves = defaults.moves;
    if (!s.species.length) s.species = NAMES;
    if (!AMOUNTS[s.amount]) s.amount = defaults.amount;
    if (!TEXT[s.language]) s.language = defaults.language;
    return s;
  } catch {
    return { ...defaults, version: VERSION };
  }
})();
const keep = () => {
  try {
    localStorage.setItem("farasha", JSON.stringify(settings));
  } catch {
    // Private windows may refuse; the settings then last until the window closes.
  }
};
let words = TEXT[settings.language];

// ---------- the parts ----------
let show;
try {
  show = new Show($("stage"));
} catch (e) {
  console.error(e);
}
const sound = new Sound();
const move = new Move(settings.moves);
const feed = show && new Feed(show.gl);
const recorder = show && new Recorder($("stage"), sound);
const vision = new Vision();
const modelsReady = vision.load().then(() => null, (e) => (console.error(e), e));

let source = null; // what feeds the show: {kind: "camera" | "demo", stop()}
let scan = null; // {empty: seconds the room has been empty}
let problem = null;
const now = () => performance.now() / 1000;

// ---------- the opening drawer ----------
function pinSpecimens() {
  if (!show || source) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  show.fit(innerWidth / innerHeight, Math.min(1440, Math.round(innerHeight * dpr)));
  show.flight.clear();
  const k = show.canvas.height / innerHeight;
  for (const cell of document.querySelectorAll(".cell")) {
    const r = cell.getBoundingClientRect();
    const size = Math.min(r.width * 0.36, r.height * 0.4, 150);
    const b = show.flight.pin((r.left + r.width / 2) * k, (r.top + r.height * 0.45) * k, size * k, NAMES.indexOf(cell.dataset.kind));
    b.phase = Math.random() * 6;
  }
}

function speak() {
  words = TEXT[settings.language];
  document.documentElement.lang = settings.language;
  document.documentElement.dir = settings.language === "ar" ? "rtl" : "ltr";
  document.title = words.name;
  for (const el of document.querySelectorAll("[data-t]")) el.textContent = words[el.dataset.t];
  for (const el of document.querySelectorAll("[data-language]")) el.textContent = words.language;
  for (const el of document.querySelectorAll(".cell")) el.firstElementChild.textContent = words.species[el.dataset.kind];
  for (const el of document.querySelectorAll("[data-word]")) el.textContent = words[el.dataset.word] ?? words.species[el.dataset.word];
  if (problem) $("problem").textContent = words.errors[problem];
  updateButtons();
  sayOutput();
  if (scan) sayScan();
  else if (source) guide();
  pinSpecimens();
}

function fail(code) {
  problem = words.errors[code] ? code : "other";
  $("problem").textContent = words.errors[problem];
  $("problem").hidden = false;
}

// ---------- short notes over the picture ----------
let noteTimer;
function note(text, seconds = 7) {
  $("note").textContent = text;
  $("note").hidden = false;
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => ($("note").hidden = true), seconds * 1000);
}

function guide() {
  if (show.phase === "gone" || show.phase === "leaving") return note(words.howGone, 8);
  const ways = settings.moves.map((m) => words.howHere[m]).join(words.or);
  note(`${ways[0].toUpperCase()}${ways.slice(1)}.${sending() ? ` ${words.pick}` : ""}`, 12);
}

function updateButtons() {
  $("vanish").textContent = show?.hidden ? words.appear : words.vanish;
  $("record").classList.toggle("on", !!recorder?.active);
  if (!recorder?.active) $("record").lastElementChild.textContent = words.record;
  $("record").setAttribute("aria-label", recorder?.active ? words.stop : words.record);
}

// ---------- vanish and return ----------
let warned = 0;
let later = null; // a move made while the last change was still going on
function act(at) {
  if (!source || scan) return;
  if (show.toggle(at)) {
    if (show.hidden) sound.leave();
    else sound.back();
  } else if (show.phase === "leaving" || show.phase === "returning") {
    if (at) later = { at, t: now() };
  } else if (show.phase === "here" && now() - warned > 3) {
    warned = now();
    note(words.nobody, 3);
  }
  updateButtons();
}

function seeHands(hands, t) {
  show.hands(hands, t);
  if (scan) return;
  const event = move.update(hands, t, show.aspect);
  if (!event) return;
  if (event.done) return act(event.at);
  show.hint(event.at);
  sound.beat();
}

// ---------- learning the empty room ----------
function startScan() {
  scan = { empty: 0, last: now() };
  document.body.classList.add("scanning");
  $("scan").hidden = false;
  sayScan();
}

function sayScan() {
  const going = scan.empty > 0.15;
  $("scan-title").textContent = going ? words.scanning : words.scanTitle;
  $("scan-text").textContent = going ? "" : words.scanText;
}

function watchRoom() {
  const { room } = show;
  const t = now();
  if (scan) {
    const dt = Math.min(0.2, t - scan.last);
    scan.last = t;
    const before = scan.empty > 0.15;
    if (room.person < 0.004 || room.still > (room.person < 0.02 ? 1 : 5)) scan.empty += dt;
    // A grainy camera makes the model see a person in a flower pot now and then: only wait a little.
    else scan.empty = room.person < 0.02 ? Math.max(0, scan.empty - dt) : 0;
    const need = 1.8;
    $("ring").style.strokeDasharray = `${Math.min(1, scan.empty / need)} 2`;
    if (before !== scan.empty > 0.15) sayScan();
    if (scan.empty > need && room.known > 0.98) {
      endScan();
      room.settle();
      sound.ready();
      note(words.back, 6);
      setTimeout(() => source && !scan && show.phase === "here" && guide(), 5000);
    }
    return;
  }
  // The camera was nudged, or the lights changed: notice it, and learn again once the room is empty.
  if (room.settled && room.changed > 0.35 && show.phase === "here") {
    watchRoom.odd = (watchRoom.odd ?? 0) + 1;
    if (watchRoom.odd > 60) {
      watchRoom.odd = 0;
      room.forget();
      note(words.moved, 7);
    }
  } else watchRoom.odd = 0;
  if (!room.settled && (room.person < 0.004 || (room.person < 0.02 && room.still > 1))) {
    watchRoom.empty ??= t;
    if (t - watchRoom.empty > 1.8 && room.known > 0.98) room.settle();
  } else watchRoom.empty = null;
}

/** Nobody has been in the picture for a moment, and the room is still to be learned. */
const roomIsEmpty = () => (scan ? scan.empty > 0.15 : watchRoom.empty != null && now() - watchRoom.empty > 0.4);

function endScan() {
  scan = null;
  $("scan").hidden = true;
  document.body.classList.remove("scanning");
}

// ---------- sources ----------
function enter(next) {
  source?.stop();
  source = next;
  problem = null;
  $("problem").hidden = true;
  show.reset();
  move.reset();
  later = null;
  stayAwake();
  startClock();
  document.body.dataset.screen = "live";
  document.body.dataset.source = next.kind;
  updateButtons();
}

/** Lets friends in a call hear the sounds, through the virtual microphone. */
async function shareSound() {
  $("friends-problem").hidden = true;
  const found = await sound.share(settings.friends).catch((e) => (console.error(e), e.name));
  if (found === true) return;
  $("friends").checked = false; // the wish stays: the next start tries again
  $("friends-problem").textContent = found === "NotAllowedError" ? words.friendsBlocked : words.friendsMissing;
  $("friends-problem").hidden = false;
}

async function openCamera() {
  if (!show) return fail("no-webgl");
  sound.start();
  if (settings.friends) shareSound();
  const button = $("open");
  button.disabled = true;
  button.textContent = words.loading;
  let stream;
  try {
    if (await modelsReady) return fail("models");
    if (source?.kind === "camera") {
      // Changing cameras: let go of the old one first. Both use the same video element and models.
      if (recorder.active) await toggleRecord();
      source.stop();
      await vision.idle();
    }
    if (!navigator.mediaDevices) throw new DOMException("", "NotFoundError");
    const want = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } };
    if (settings.camera) want.deviceId = { ideal: settings.camera };
    stream = await navigator.mediaDevices.getUserMedia({ video: want, audio: false });
    if (isOwn(stream.getVideoTracks()[0])) {
      // That is the camera this app sends to. Take a real one.
      stream.getTracks().forEach((t) => t.stop());
      const real = (await cameras())[0];
      if (!real) throw new DOMException("", "NotFoundError");
      stream = await navigator.mediaDevices.getUserMedia({ video: { ...want, deviceId: { exact: real.deviceId } }, audio: false });
    }
    const video = $("video");
    video.srcObject = stream;
    // A camera with a closed cover, or one that another program holds, may open and never send anything.
    const tooLong = new Promise((_, no) => setTimeout(() => no(new DOMException("", "silent")), 9000));
    await Promise.race([video.play(), tooLong]);
  } catch (e) {
    console.error(e);
    stream?.getTracks().forEach((t) => t.stop());
    if (source?.kind === "camera") goHome();
    return fail(e.name);
  } finally {
    button.disabled = false;
    button.textContent = words.open;
  }
  let alive = true;
  const video = $("video");
  const track = stream.getVideoTracks()[0];
  const stop = () => {
    alive = false;
    stream.getTracks().forEach((t) => t.stop());
    if (video.srcObject === stream) video.srcObject = null; // it may already show the next camera
  };
  track.onended = () => {
    if (!alive) return;
    goHome();
    fail("other");
  };
  enter({ kind: "camera", stop });
  startScan();
  setTimeout(() => {
    if (!alive || show.live) return;
    goHome();
    fail("silent");
  }, 9000);
  listCameras(track.getSettings().deviceId);

  vision.onPerson = (r) => {
    if (!alive) return;
    show.take(r.image, r.segmentationMask, video.videoWidth, video.videoHeight, { mirror: settings.mirror, scanning: roomIsEmpty() });
    watchRoom();
  };
  let last = -1;
  while (alive) {
    await nextPicture(video);
    if (!alive || video.currentTime === last || video.videoWidth < 16) continue;
    last = video.currentTime;
    try {
      const t = now();
      const hands = await vision.look(video);
      if (!alive) break;
      seeHands(hands.map((h) => h.map((p) => ({ x: settings.mirror ? 1 - p.x : p.x, y: p.y, z: p.z }))), t);
      stats.vision = stats.vision * 0.95 + (now() - t) * 50;
    } catch (e) {
      console.error(e);
      goHome();
      fail("models");
    }
  }
}

/** Keeps the screen on while the show runs: nobody touches the mouse. */
let awake = null;
async function stayAwake() {
  if (awake && !awake.released) return;
  awake = await navigator.wakeLock?.request("screen").catch(() => null);
  if (!source) awake?.release();
}
document.addEventListener("visibilitychange", () => source && !document.hidden && stayAwake());

/** Waits for the next camera picture. A hidden window is not told about them, so there the clock asks. */
let asking = null;
function nextPicture(video) {
  return new Promise((ok) => {
    const id = video.requestVideoFrameCallback?.(ok) ?? requestAnimationFrame(ok);
    asking = { since: performance.now(), ok: () => (video.cancelVideoFrameCallback?.(id), ok()) };
  });
}

let clock = null;
function startClock() {
  if (clock) return;
  clock = new Worker(new URL("./clock.js", import.meta.url));
  clock.onmessage = () => {
    const t = performance.now();
    if (asking && t - asking.since > (document.hidden ? 0 : 100)) {
      asking.ok();
      asking = null;
    }
    if (document.hidden || t - before > 100) draw(t);
  };
}

function openDemo() {
  if (!show) return fail("no-webgl");
  sound.start();
  if (settings.friends) shareSound();
  const demo = new Demo();
  enter({ kind: "demo", stop: () => {}, demo });
}

function goHome() {
  source?.stop();
  source = null;
  awake?.release();
  clock?.terminate();
  clock = null;
  feed?.stop();
  if (scan) endScan();
  if (recorder?.active) toggleRecord();
  toggleSettings(false);
  document.body.dataset.screen = "drawer";
  show.reset();
  pinSpecimens();
}

// ---------- drawing ----------
const stats = { vision: 0, frame: 16 };
let before = performance.now();
let demoClock = 0;
function frame(t) {
  requestAnimationFrame(frame);
  const dt = draw(t);
  if (source && !document.hidden && !recorder.active) show.watchSpeed(dt); // a clip can't change size half-way
}

function draw(t) {
  const dt = Math.max(0, (t - before) / 1000);
  before = t;
  stats.frame = stats.frame * 0.95 + dt * 50;
  if (source?.demo) {
    demoClock += dt;
    if (demoClock > 1 / 31) {
      const { image, mask, hands } = source.demo.next(Math.min(demoClock, 0.1));
      demoClock = 0;
      show.take(image, mask, image.width, image.height, { mirror: false });
      watchRoom();
      seeHands(hands, source.demo.t);
    }
  }
  show.render(dt);
  if (sending() && show.live) feed.push(t / 1000, source.kind === "camera" && settings.mirror);
  if (wantPhoto) {
    // Right after drawing, while the picture is still there to copy.
    wantPhoto = false;
    $("stage").toBlob((blob) => {
      if (!blob) return;
      save(blob, "png");
      note(words.saved, 3);
    });
    show.flash = 1;
  }
  if (recorder.active) {
    const s = Math.floor((performance.now() - recorder.active.since) / 1000);
    const label = `${words.stop} ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    const el = $("record").lastElementChild;
    if (el.textContent !== label) el.textContent = label;
  }
  return dt;
}
let wantPhoto = false;

async function toggleRecord() {
  if (!source && !recorder.active) return;
  if (recorder.active) {
    const done = recorder.stop();
    updateButtons();
    await done;
    note(words.saved, 4);
  } else recorder.start();
  updateButtons();
}

// ---------- being a camera for other programs ----------
const sending = () => !!source && settings.output && !!feed?.possible;

const isOwn = (device) => /^OBS Virtual Camera/i.test(device?.label ?? "");
const cameras = async () => (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput" && !isOwn(d));

function sayOutput() {
  const state = feed?.state ?? "unsupported";
  $("output-part").hidden = state === "unsupported";
  $("output-text").textContent = state === "missing" ? words.outputMissing : state === "busy" ? words.outputBusy : words.outputText;
  $("output").disabled = state === "missing";
  $("output").checked = settings.output && state !== "missing";
}

// ---------- settings ----------
async function listCameras(current) {
  const all = await cameras();
  $("camera").replaceChildren(...all.map((d, i) => new Option(d.label || `${words.camera} ${i + 1}`, d.deviceId, false, d.deviceId === current)));
}

function toggleSettings(open = $("settings").hidden) {
  $("settings").hidden = !open;
  $("settings-open").setAttribute("aria-expanded", open);
  if (open) {
    $("settings-close").focus();
    feed?.check();
  }
}

function choice(name, type, value, checked, change) {
  const label = document.createElement("label");
  const input = Object.assign(document.createElement("input"), { type, name, value, checked });
  const text = document.createElement("span");
  text.dataset.word = value;
  input.addEventListener("change", () => change(input));
  label.append(input, text);
  return label;
}

function buildSettings() {
  /** Ticking boxes, of which at least one must stay ticked. */
  const several = (key, all, after) => (input) => {
    const next = all.filter((k) => (k === input.value ? input.checked : settings[key].includes(k)));
    if (!next.length) {
      input.checked = true;
      return;
    }
    settings[key] = next;
    keep();
    after();
  };
  const useSpecies = () => show && (show.kinds = settings.species.map((n) => NAMES.indexOf(n)));
  $("moves").append(...KINDS.map((k) => choice("move", "checkbox", k, settings.moves.includes(k), several("moves", KINDS, () => move.setKinds(settings.moves)))));
  const pictures = drawWings();
  NAMES.forEach((name, i) => {
    const label = choice("species", "checkbox", name, settings.species.includes(name), several("species", NAMES, useSpecies));
    const pic = Object.assign(document.createElement("canvas"), { width: 124, height: 124 });
    const c = pic.getContext("2d");
    c.scale(124 / SIZE, 124 / SIZE);
    c.translate(SIZE / 2, 0);
    for (const s of [1, -1]) {
      c.save();
      c.scale(s, 1);
      c.drawImage(pictures[i], 0, 0, SIZE / 2, SIZE);
      c.restore();
    }
    c.drawImage(pictures.at(-1), -SIZE / 2, 0);
    label.prepend(pic);
    $("species").append(label);
  });
  $("amount").append(...Object.keys(AMOUNTS).map((k) => choice("amount", "radio", k, settings.amount === k, () => {
    settings.amount = k;
    show.count = AMOUNTS[k];
    keep();
  })));
  useSpecies();
  if (show) show.count = AMOUNTS[settings.amount];
  sound.set(settings.sound);
  $("sound").checked = settings.sound;
  $("sound").addEventListener("change", (e) => {
    settings.sound = e.target.checked;
    sound.set(settings.sound);
    keep();
  });
  $("friends").checked = settings.friends;
  $("friends").addEventListener("change", (e) => {
    settings.friends = e.target.checked;
    keep();
    shareSound();
  });
  $("mirror").checked = settings.mirror;
  $("mirror").addEventListener("change", (e) => {
    settings.mirror = e.target.checked;
    keep();
    if (source?.kind === "camera") rescan();
  });
  $("output").addEventListener("change", (e) => {
    settings.output = e.target.checked;
    keep();
    if (!settings.output) feed.stop();
  });
  $("camera").addEventListener("change", (e) => {
    settings.camera = e.target.value;
    keep();
    toggleSettings(false);
    openCamera();
  });
}

function rescan() {
  toggleSettings(false);
  show.reset();
  move.reset();
  updateButtons();
  if (source?.kind === "camera") startScan();
  else openDemo();
}

// ---------- buttons and keys ----------
$("open").addEventListener("click", openCamera);
$("demo").addEventListener("click", openDemo);
$("skip").addEventListener("click", () => {
  endScan();
  guide();
});
$("vanish").addEventListener("click", () => act(null));
$("record").addEventListener("click", toggleRecord);
$("photo").addEventListener("click", () => (wantPhoto = true));
// After a click the focus stays on the button; the space bar would press it again, and the bar
// would never fade. Keyboard users keep their focus (their clicks have no detail).
$("bar").addEventListener("click", (e) => e.detail && document.activeElement?.blur());
$("settings-open").addEventListener("click", () => toggleSettings());
$("settings-close").addEventListener("click", () => toggleSettings(false));
$("rescan").addEventListener("click", rescan);
$("home").addEventListener("click", goHome);
if (!Recorder.possible) $("record").hidden = true;
for (const el of document.querySelectorAll("[data-language]"))
  el.addEventListener("click", () => {
    settings.language = settings.language === "ar" ? "en" : "ar";
    keep();
    speak();
  });
addEventListener("keydown", (e) => {
  if (!source || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.code === "Escape") toggleSettings(false);
  if (e.target.closest?.("button, input, select")) return;
  if (e.code === "Space") act(null);
  else if (e.code === "KeyR") toggleRecord();
  else if (e.code === "KeyP") wantPhoto = true;
  else return;
  e.preventDefault();
});

// The buttons fade while nobody touches the mouse, so that the picture is all there is to see.
let idleTimer;
function wake() {
  document.body.classList.remove("idle");
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (source && !scan && $("settings").hidden && !$("bar").contains(document.activeElement)) document.body.classList.add("idle");
  }, 3500);
}
for (const e of ["pointermove", "pointerdown", "keydown"]) addEventListener(e, wake);
addEventListener("resize", pinSpecimens);

// ---------- go ----------
buildSettings();
speak();
document.fonts.ready.then(pinSpecimens);
if (show) {
  show.addEventListener("phase", (e) => {
    updateButtons();
    if (e.detail === "gone") guide();
    else $("note").hidden = true;
    if (later && (e.detail === "gone" || e.detail === "here")) {
      const { at, t } = later;
      later = null;
      if (now() - t < 3) queueMicrotask(() => act(at));
    }
  });
  // The graphics card was reset (a driver update, waking from sleep): start afresh.
  $("stage").addEventListener("webglcontextlost", (e) => e.preventDefault());
  $("stage").addEventListener("webglcontextrestored", () => location.reload());
  feed.addEventListener("state", sayOutput);
  feed.check();
  addEventListener("focus", () => feed.check()); // the virtual camera may have been installed meanwhile
  requestAnimationFrame(frame);
} else fail("no-webgl");
addEventListener("beforeunload", (e) => recorder?.active && e.preventDefault()); // don't lose a clip
if (new URLSearchParams(location.search).has("demo")) openDemo();
wake();

// Tell the app that started this window when it closes. A plain web server ignores these.
const ping = () => fetch("ping", { method: "POST" }).catch(() => {});
ping();
setInterval(ping, 3000);
addEventListener("pagehide", () => navigator.sendBeacon("bye"));

globalThis.farasha = { show, feed, stats, move, settings, recorder, act, get source() { return source; }, get scan() { return scan; } };
