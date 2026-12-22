import assert from "node:assert/strict";
import { test } from "node:test";
import { KINDS, Move, TIMING, isPeace } from "../farasha/web/js/gesture.js";

const FPS = 30;
const ASPECT = 16 / 9;

/**
 * A right hand seen from the front. pinch, fist and peace go from 0 (open) to 1.
 * `folded` says how far each finger is folded, from the first to the little one.
 */
function hand({ x = 0.5, y = 0.5, size = 0.12, pinch = 0, fist = 0, peace = 0, folded = [0, 0, peace, peace], spread = 0.22 * peace, turn = 0 } = {}) {
  const at = (u, v) => ({ u, v });
  const p = [at(0, 0), at(-0.35, 0.25), at(-0.6, 0.5), at(-0.85, 0.75), at(-1.05, 0.95)];
  const roots = [at(-0.32, 0.95), at(0, 1), at(0.25, 0.93), at(0.48, 0.8)];
  const lengths = [0.85, 0.95, 0.85, 0.65];
  roots.forEach((r, i) => {
    for (let k = 0; k < 4; k++) {
      const open = at(r.u * (1 + 0.1 * k), r.v + (lengths[i] * k) / 3);
      const closed = at(r.u * 0.9, r.v - 0.16 * k);
      const fold = Math.max(fist, folded[i]);
      const lean = (i === 0 ? -1 : i === 1 ? 1 : 0) * spread * k * 0.3;
      p.push(at(open.u + lean + (closed.u - open.u) * fold, open.v + (closed.v - open.v) * fold));
    }
  });
  const close = Math.max(pinch, fist);
  const meet = fist > pinch ? at(-0.1, 0.65) : at(-0.5, 1.35);
  if (pinch) p[8] = at(p[8].u + (meet.u - p[8].u) * pinch, p[8].v + (meet.v - p[8].v) * pinch);
  p[4] = at(p[4].u + (meet.u - p[4].u) * close * 0.92, p[4].v + (meet.v - p[4].v) * close * 0.92);
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  return p.map(({ u, v }) => ({ x: x + ((u * c - v * s) * size) / ASPECT, y: y - (u * s + v * c) * size, z: 0 }));
}

/** 1 around each of the given moments, 0 elsewhere. */
const beats = (t, at, width = 0.09) => Math.max(0, ...at.map((b) => Math.min(1, Math.max(0, 1.6 - Math.abs(t - b) / width))));

function run(seconds, draw, { kinds = KINDS, fps = FPS, noise = 0 } = {}) {
  let seed = 7;
  const jitter = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * noise;
  const move = new Move(kinds);
  const seen = [];
  for (let i = 0; i < seconds * fps; i++) {
    const t = i / fps;
    const hands = draw(t).map((h) => h.map((p) => ({ x: p.x + jitter(), y: p.y + jitter(), z: 0 })));
    const e = move.update(hands, t, ASPECT);
    if (e) seen.push({ ...e, t });
  }
  return { seen, done: seen.filter((e) => e.done) };
}

test("two quick taps are the move", () => {
  const { seen, done } = run(3, (t) => [hand({ pinch: beats(t, [1, 1.45]) })]);
  assert.deepEqual(seen.map((e) => [e.done, e.kind]), [[false, "tap"], [true, "tap"]]);
  assert.ok(done[0].t > 1.4 && done[0].t < 1.8);
  assert.ok(Math.abs(done[0].at.x - 0.5) < 0.05);
});

test("closing the hand twice is the move, and is not mistaken for taps", () => {
  const { done } = run(3, (t) => [hand({ fist: beats(t, [1, 1.5], 0.12) })]);
  assert.deepEqual(done.map((e) => e.kind), ["fist"]);
  assert.equal(run(3, (t) => [hand({ fist: beats(t, [1, 1.5], 0.12) })], { kinds: ["tap"] }).done.length, 0);
});

test("clapping twice is the move, also when the closed hands are seen as one", () => {
  const draw = (merge) => (t) => {
    const k = beats(t, [1, 1.5]);
    const a = hand({ x: 0.5 - 0.16 * (1 - k) - 0.012 });
    return merge && k > 0.8 ? [a] : [a, hand({ x: 0.5 + 0.16 * (1 - k) + 0.012 })];
  };
  assert.deepEqual(run(3, draw(false)).done.map((e) => e.kind), ["clap"]);
  assert.deepEqual(run(3, draw(true)).done.map((e) => e.kind), ["clap"]);
});

test("one of two hands leaving the picture is not a clap", () => {
  const draw = (t) => (Math.sin(t * 9) > 0.3 ? [hand({ x: 0.4 })] : [hand({ x: 0.4 }), hand({ x: 0.62 })]);
  assert.equal(run(6, draw).seen.length, 0);
});

test("one beat, or two slow ones, do nothing", () => {
  assert.equal(run(3, (t) => [hand({ pinch: beats(t, [1]) })]).done.length, 0);
  assert.equal(run(5, (t) => [hand({ pinch: beats(t, [1, 1 + TIMING.maxGap + 0.4]) })]).done.length, 0);
});

test("holding something is not the move", () => {
  assert.equal(run(6, (t) => [hand({ pinch: (t > 1 && t < 2.5) || (t > 2.8 && t < 4.5) ? 1 : 0 })]).done.length, 0);
});

test("waving, reaching and turning the hand do nothing", () => {
  assert.equal(run(6, (t) => [hand({ x: 0.5 + 0.2 * Math.sin(t * 7), turn: 0.5 * Math.sin(t * 7) })], { noise: 0.004 }).seen.length, 0);
  assert.equal(run(6, (t) => [hand({ size: 0.1 + 0.05 * Math.sin(t * 5), y: 0.6 + 0.2 * Math.cos(t * 3) })], { noise: 0.004 }).seen.length, 0);
});

test("a hand that comes into view already closed does not count until it opens", () => {
  assert.equal(run(3, (t) => (t < 1 ? [] : [hand({ fist: t < 1.3 ? 1 : 0 })])).seen.length, 0);
});

test("works far away, near, tilted, shaky and at half the pictures per second", () => {
  const draw = (o) => (t) => [hand({ ...o, pinch: beats(t, [1, 1.45], 0.11) })];
  for (const o of [{ size: 0.05 }, { size: 0.3 }, { turn: 0.7 }, { turn: -0.7 }]) assert.equal(run(3, draw(o)).done.length, 1, JSON.stringify(o));
  assert.equal(run(3, draw({}), { noise: 0.006 }).done.length, 1);
  assert.equal(run(3, draw({}), { fps: 15 }).done.length, 1);
});

test("the end of one move is not the start of the next", () => {
  assert.equal(run(4, (t) => [hand({ pinch: beats(t, [1, 1.4, 1.8, 2.2]) })]).done.length, 1);
  assert.equal(run(7, (t) => [hand({ pinch: beats(t, [1, 1.4, 4, 4.4]) })]).done.length, 2);
});

test("one tap with each hand is not a double move", () => {
  const draw = (t) => [hand({ x: 0.25, pinch: beats(t, [1]) }), hand({ x: 0.75, pinch: beats(t, [1.45]) })];
  assert.equal(run(3, draw).done.length, 0);
});

const shown = (t, times) => (times.some(([a, b]) => t >= a && t < b) ? 1 : 0);

test("a peace sign held for a moment is the move", () => {
  const { seen } = run(4, (t) => [hand({ peace: shown(t, [[1, 2]]) })]);
  assert.deepEqual(seen.map((e) => [e.done, e.kind]), [[true, "peace"]]);
  assert.ok(seen[0].t >= 1 + TIMING.hold && seen[0].t < 1.4, `${seen[0].t}`);
  assert.ok(Math.abs(seen[0].at.x - 0.5) < 0.05 && seen[0].at.y < 0.35);
});

test("one long peace sign is one move, the next one is the way back", () => {
  assert.equal(run(9, (t) => [hand({ peace: shown(t, [[1, 9]]) })]).done.length, 1);
  assert.equal(run(9, (t) => [hand({ peace: shown(t, [[1, 3], [5, 6]]) })]).done.length, 2);
  // Pictures in which the hand is blurred or not found do not start a new one.
  assert.equal(run(9, (t) => (Math.floor(t * 10) % 9 === 0 ? [] : [hand({ peace: shown(t, [[1, 8]]) })])).done.length, 1);
});

test("a peace sign that only flashes by does nothing", () => {
  assert.equal(run(4, (t) => [hand({ peace: shown(t, [[1, 1.2], [2, 2.2]]) })]).seen.length, 0);
});

test("a peace sign works near, far, tilted, shaky, slow and with either hand", () => {
  const draw = (o) => (t) => [hand({ ...o, peace: shown(t, [[1, 2]]) })];
  for (const o of [{ size: 0.05 }, { size: 0.28 }, { turn: 0.8 }, { turn: -0.8 }, { turn: Math.PI / 2 }]) assert.equal(run(4, draw(o)).done.length, 1, JSON.stringify(o));
  assert.equal(run(4, draw({}), { noise: 0.006 }).done.length, 1);
  assert.equal(run(4, draw({}), { fps: 10 }).done.length, 1);
  assert.equal(run(4, (t) => draw({})(t).map((h) => h.map((p) => ({ ...p, x: 1 - p.x })))).done.length, 1);
});

test("other hands are not a peace sign", () => {
  const others = {
    open: {}, fist: { fist: 1 }, pinch: { pinch: 1 }, pointing: { folded: [0, 1, 1, 1] }, three: { folded: [0, 0, 0, 1], spread: 0.2 },
    horns: { folded: [0, 1, 1, 0] }, "two fingers together": { folded: [0, 0, 1, 1], spread: -0.12 },
  };
  for (const [name, o] of Object.entries(others)) assert.equal(isPeace(hand(o), ASPECT), false, name);
  assert.equal(isPeace(hand({ peace: 1 }), ASPECT), true);
});

test("only the chosen moves count", () => {
  const peace = (t) => [hand({ peace: shown(t, [[1, 2]]) })];
  assert.equal(run(4, peace, { kinds: ["tap", "fist", "clap"] }).done.length, 0);
  assert.equal(run(3, (t) => [hand({ pinch: beats(t, [1, 1.45]) })], { kinds: ["peace"] }).seen.length, 0);
});
