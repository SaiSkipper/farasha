import assert from "node:assert/strict";
import { test } from "node:test";
import { DoubleMove, KINDS, TIMING } from "../farasha/web/js/gesture.js";

const FPS = 30;
const ASPECT = 16 / 9;

/** A right hand seen from the front. pinch and fist go from 0 (open) to 1 (closed). */
function hand({ x = 0.5, y = 0.5, size = 0.12, pinch = 0, fist = 0, turn = 0 } = {}) {
  const at = (u, v) => ({ u, v });
  const p = [at(0, 0), at(-0.35, 0.25), at(-0.6, 0.5), at(-0.85, 0.75), at(-1.05, 0.95)];
  const roots = [at(-0.32, 0.95), at(0, 1), at(0.25, 0.93), at(0.48, 0.8)];
  const lengths = [0.85, 0.95, 0.85, 0.65];
  roots.forEach((r, i) => {
    for (let k = 0; k < 4; k++) {
      const open = at(r.u * (1 + 0.1 * k), r.v + (lengths[i] * k) / 3);
      const closed = at(r.u * 0.9, r.v - 0.16 * k);
      p.push(at(open.u + (closed.u - open.u) * fist, open.v + (closed.v - open.v) * fist));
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
  const move = new DoubleMove(kinds);
  const seen = [];
  for (let i = 0; i < seconds * fps; i++) {
    const t = i / fps;
    const hands = draw(t).map((h) => h.map((p) => ({ x: p.x + jitter(), y: p.y + jitter(), z: 0 })));
    const e = move.update(hands, t, ASPECT);
    if (e) seen.push({ ...e, t });
  }
  return { seen, done: seen.filter((e) => e.count === 2) };
}

test("two quick taps are the move", () => {
  const { seen, done } = run(3, (t) => [hand({ pinch: beats(t, [1, 1.45]) })]);
  assert.deepEqual(seen.map((e) => [e.count, e.kind]), [[1, "tap"], [2, "tap"]]);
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
