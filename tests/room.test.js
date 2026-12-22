import assert from "node:assert/strict";
import { test } from "node:test";
import { Flight } from "../farasha/web/js/flight.js";
import { isStill, measureLight, spread } from "../farasha/web/js/light.js";

const W = 64;
const H = 36;
const N = W * H;

/** A room of two tones; `person(x, y)` says where someone stands, `light(x, y)` how bright it is now. */
function scene({ person = () => false, light = () => 1, moved = () => false }) {
  const frame = new Uint8Array(N * 4);
  const plate = new Uint8Array(N * 4);
  for (let i = 0; i < N; i++) {
    const [x, y] = [i % W, Math.floor(i / W)];
    const base = y > 24 ? 60 : 140;
    const here = person(x, y);
    for (let c = 0; c < 3; c++) {
      plate[i * 4 + c] = base;
      frame[i * 4 + c] = here ? 15 : Math.min(255, (moved(x, y) ? 230 - base : base) * light(x, y));
    }
    plate[i * 4 + 3] = 255;
    frame[i * 4 + 3] = here ? 255 : 0;
  }
  return { frame, plate };
}
const measure = (s, start = new Float32Array(N * 4).fill(1)) => ({ out: start, ...measureLight(s.frame, s.plate, W, H, start, 1) });
const body = (x, y) => Math.hypot(x - 32, y - 14) < 7 || (y > 18 && Math.abs(x - 32) < 14);

test("light behind the person is guessed from around them", () => {
  const { out, general } = measure(scene({ person: body, light: () => 0.8 }));
  assert.ok(Math.abs(general[0] - 0.8) < 0.02);
  for (let i = 0; i < N; i++) assert.ok(Math.abs(out[i * 4] - 0.8) < 0.04, `cell ${i}: ${out[i * 4]}`);
});

test("a soft shadow on one side stays on that side", () => {
  const { out } = measure(scene({ person: body, light: (x) => 0.75 + (0.25 * x) / W }));
  const at = (x, y) => out[(y * W + x) * 4];
  assert.ok(Math.abs(at(4, 10) - 0.765) < 0.03);
  assert.ok(Math.abs(at(60, 10) - 0.985) < 0.03);
  assert.ok(Math.abs(at(32, 14) - 0.875) < 0.05);
});

test("a moved object is reported and does not count as light", () => {
  const { out, changed } = measure(scene({ moved: (x, y) => x > 50 && y < 10 }));
  assert.ok(changed > 0.02 && changed < 0.1);
  for (let i = 0; i < N; i++) assert.ok(Math.abs(out[i * 4] - 1) < 0.05);
});

test("nothing is measured when the person fills the picture", () => {
  const s = scene({ person: () => true });
  assert.equal(measureLight(s.frame, s.plate, W, H, new Float32Array(N * 4).fill(1)), null);
});

test("spread leaves known cells alone and invents no new colours", () => {
  const values = new Float32Array(N * 3);
  const weights = new Float32Array(N);
  for (const [i, v] of [[5, 0.5], [900, 0.9], [2000, 0.7]]) {
    values.fill(v, i * 3, i * 3 + 3);
    weights[i] = 1;
  }
  spread(values, weights, W, H);
  assert.ok(Math.abs(values[15] - 0.5) < 1e-6);
  for (const v of values) assert.ok(v >= 0.499 && v <= 0.901, String(v));
});

test("a poster is still, a person is not, also in a grainy picture", () => {
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
  const grain = (s, amount) => s.frame.map((v, i) => (i % 4 === 3 ? v : Math.max(0, Math.min(255, v + rnd() * amount))));
  // The head has a face: moving by a fraction of a cell changes the cells at its edges.
  const at = (dx) => scene({ person: (x, y) => Math.hypot(x - 32 - dx, y - 14) < 7 });
  for (const amount of [0, 4, 14]) {
    assert.ok(isStill(grain(at(0), amount), grain(at(0), amount)), `poster at ${amount}`);
    assert.ok(!isStill(grain(at(0.6), amount), grain(at(0), amount)), `person at ${amount}`);
  }
});

// ---------- the butterflies ----------
const cells = Array.from({ length: 400 }, (_, i) => ({ x: 0.4 + 0.2 * ((i % 20) / 20), y: 0.3 + 0.6 * (Math.floor(i / 20) / 20) }));
const seeded = (seed = 3) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const fly = (f, seconds, options, from = 0) => {
  for (let i = 0; i < seconds * 60; i++) f.step(1 / 60, from + i / 60, options);
};
const vanish = () => {
  const f = new Flight({ random: seeded() });
  f.resize(1920, 1080);
  f.burst(cells, { count: 300, kinds: [1, 4], origin: { x: 0.5, y: 0.5 }, delay: () => 0 });
  return f;
};

test("the swarm starts on the person, uses the chosen species and leaves", () => {
  const f = vanish();
  assert.equal(f.all.length, 300);
  for (const b of f.all) {
    assert.ok(b.x > 0.38 * 1920 && b.x < 0.62 * 1920 && b.y > 0.27 * 1080 && b.y < 0.93 * 1080);
    assert.ok(b.kind === 1 || b.kind === 4);
  }
  fly(f, 12, { center: { x: 960, y: 500 } });
  assert.ok(f.all.length >= 3 && f.all.length < 40, `${f.all.length} left`);
});

test("a few stay for as long as the person is hidden, and go when told to", () => {
  const f = vanish();
  fly(f, 90, { center: { x: 960, y: 500 } });
  assert.ok(f.all.length >= 3);
  for (const b of f.all) assert.ok(Number.isFinite(b.x + b.y + b.size) && b.x > -400 && b.x < 2320 && b.y > -400 && b.y < 1480);
  f.scatter();
  fly(f, 12, {}, 90);
  assert.equal(f.all.length, 0);
});

test("one butterfly lands on a still finger and leaves when it moves away", () => {
  const f = vanish();
  const finger = { x: 1300, y: 400 };
  fly(f, 7, { center: { x: 960, y: 500 }, perches: [finger] });
  const guest = f.all.filter((b) => b.perch === finger);
  assert.equal(guest.length, 1);
  assert.ok(Math.hypot(guest[0].x - finger.x, guest[0].y - finger.y) < 40);
  f.step(1 / 60, 7, { center: { x: 960, y: 500 }, perches: [] });
  assert.equal(guest[0].perch, null);
});

test("the returning swarm lands on the person and is gone after", () => {
  const f = vanish();
  fly(f, 3, { center: { x: 960, y: 500 } });
  f.gather(cells, { count: 320, kinds: [0], arrive: () => 1 });
  fly(f, 1.1, {}, 3);
  assert.equal(f.all.filter((b) => b.mode === "home").length, 320);
  for (const b of f.all.filter((b) => b.mode === "home")) assert.ok(Math.hypot(b.x - b.tx, b.y - b.ty) < 1);
  fly(f, 8, {}, 4);
  assert.equal(f.all.length, 0);
});
