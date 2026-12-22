// How the butterflies move. Positions are in pixels of the picture, y down, z toward the viewer.
// No drawing in here.

const TAU = Math.PI * 2;
const lerp = (a, b, k) => a + (b - a) * k;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ease = (k) => k * k * (3 - 2 * k);

function turn(from, to, k) {
  const d = ((to - from + Math.PI) % TAU + TAU) % TAU - Math.PI;
  return from + d * k;
}

/** Smooth wandering wind: two values that change slowly over space and time. */
export function wind(x, y, t, seed) {
  return [
    Math.sin(x * 0.0061 + t * 1.3 + seed) + Math.sin(y * 0.0093 - t * 0.9 + seed * 2.3),
    Math.sin(y * 0.0067 + t * 1.1 + seed * 1.7) + Math.sin(x * 0.0087 + t * 0.7 - seed),
  ];
}

export class Flight {
  constructor({ random = Math.random } = {}) {
    this.random = random;
    this.all = [];
    this.w = 1280;
    this.h = 720;
  }

  resize(w, h) {
    const kx = w / this.w;
    const ky = h / this.h;
    for (const b of this.all) {
      b.x *= kx;
      b.y *= ky;
      b.size *= ky;
    }
    Object.assign(this, { w, h });
  }

  range(a, b) {
    return a + (b - a) * this.random();
  }

  #new(props) {
    const b = {
      x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, size: 24, heading: -Math.PI / 2, pitch: 0, roll: 0, flap: 0, bend: 0,
      beat: this.range(8, 13), phase: this.range(0, TAU), glide: this.range(0, 9), seed: this.range(0, 100), kind: 0,
      wait: 0, age: 0, piece: 0, u: 0, v: 0, turn: 0, alpha: 1, mode: "free", stay: false, ...props,
    };
    this.all.push(b);
    return b;
  }

  /**
   * The person comes apart. `cells` are the parts of the silhouette (0..1), `delay(x, y)` says
   * when the change reaches a point, `kinds` which species may appear.
   */
  burst(cells, { count, kinds, origin, delay, lingerers = 12 }) {
    const { w, h } = this;
    if (!cells.length) return;
    const cell = (w * h) / (64 * 36);
    // Pieces a little larger than their share of the body, so that they overlap.
    const size = clamp(Math.sqrt((cells.length * cell) / count) * 0.92, h * 0.014, h * 0.075);
    for (let i = 0; i < count; i++) {
      // Walk through the silhouette evenly instead of picking at random: no bald patches.
      const c = cells[Math.floor(((i + this.random()) / count) * cells.length)];
      const x = (c.x + this.range(-0.5, 0.5) / 64) * w;
      const y = (c.y + this.range(-0.5, 0.5) / 36) * h;
      const dx = x - origin.x * w;
      const dy = y - origin.y * h;
      const d = Math.hypot(dx, dy) || 1;
      const speed = this.range(0.22, 0.62) * h;
      const heading = this.range(0, TAU);
      this.#new({
        x, y, u: x / w, v: y / h, turn: heading, heading,
        size: size * this.range(0.72, 1.35), kind: kinds[Math.floor(this.random() * kinds.length)],
        wait: Math.max(0, delay(x / w, y / h) + this.range(-0.05, 0.05)), piece: 1, mode: "leave",
        vx: (dx / d) * speed * 0.6 + this.range(-0.16, 0.16) * h, vy: (dy / d) * speed * 0.35 - this.range(0.1, 0.42) * h,
        vz: this.random() < 0.16 ? this.range(0.25, 0.7) : this.range(-0.12, 0.12),
        stay: i % Math.max(1, Math.floor(count / lingerers)) === 0,
        away: this.range(-Math.PI * 1.02, 0.02 * Math.PI),
      });
    }
  }

  /** The butterflies come back and lay themselves down as the person. */
  gather(cells, { count, kinds, arrive }) {
    const { w, h } = this;
    if (!cells.length) return;
    const cell = (w * h) / (64 * 36);
    const size = clamp(Math.sqrt((cells.length * cell) / count) * 0.92, h * 0.014, h * 0.075);
    const near = this.all.filter((b) => b.mode !== "home" && b.x > 0 && b.x < w && b.y > 0 && b.y < h);
    for (let i = 0; i < count; i++) {
      const c = cells[Math.floor(((i + this.random()) / count) * cells.length)];
      const x = (c.x + this.range(-0.5, 0.5) / 64) * w;
      const y = (c.y + this.range(-0.5, 0.5) / 36) * h;
      let b = near.pop();
      if (!b) {
        const side = this.range(-Math.PI * 1.15, 0.15 * Math.PI);
        b = this.#new({
          x: w / 2 + Math.cos(side) * w * this.range(0.56, 0.75), y: h * 0.55 + Math.sin(side) * h * this.range(0.66, 0.95),
          kind: kinds[Math.floor(this.random() * kinds.length)], size: size * this.range(0.72, 1.35), z: this.range(0, 0.4),
        });
      }
      const at = Math.max(0.35, arrive(x / w, y / h) + this.range(-0.06, 0.06));
      const swing = this.range(-0.5, 0.5);
      Object.assign(b, {
        mode: "home", wait: 0, age: 0, stay: false, perch: null, at, tx: x, ty: y, x0: b.x, y0: b.y, z0: b.z, u: x / w, v: y / h,
        cx: lerp(b.x, x, 0.45) + (y - b.y) * swing, cy: lerp(b.y, y, 0.45) - (x - b.x) * swing, size1: size * this.range(0.85, 1.35), size0: b.size,
        turn: this.range(0, TAU), alpha: 1, piece: 0,
      });
    }
    // The others simply leave, also those waiting outside the picture.
    for (const b of this.all) {
      if (b.mode === "home") continue;
      b.stay = false;
      b.perch = null;
      b.mode = "leave";
    }
  }

  /** A resting butterfly, for the opening screen. */
  pin(x, y, size, kind, heading = -Math.PI / 2) {
    return this.#new({ x, y, size, kind, heading, mode: "pinned", beat: this.range(0.12, 0.22) });
  }

  /** Everything still on screen takes off. */
  scatter() {
    for (const b of this.all) {
      if (b.mode === "home") continue;
      Object.assign(b, {
        mode: "leave", stay: false, perch: null, wait: b.mode === "pinned" ? this.range(0, 0.55) : 0, beat: this.range(8, 12),
        vx: this.range(-0.35, 0.35) * this.h, vy: -this.range(0.1, 0.4) * this.h, vz: this.range(0.05, 0.5), away: this.range(-Math.PI, 0), age: 0,
      });
    }
  }

  clear() {
    this.all = [];
  }

  /**
   * @param center  where the hidden person is, in pixels, or null
   * @param perches spots a butterfly may land on, in pixels: still fingertips
   */
  step(dt, t, { center = null, perches = [] } = {}) {
    const { w, h } = this;
    this.#assignPerches(perches);
    for (const b of this.all) {
      b.age += dt;
      if (b.wait > 0) {
        b.wait -= dt;
        b.flap = 0;
        b.bend = 0;
        if (b.wait > 0) continue;
        b.age = 0;
      }
      if (b.mode === "pinned") {
        b.phase += dt * TAU * b.beat;
        b.flap = 0.16 + 0.2 * (0.5 + 0.5 * Math.sin(b.phase)) ** 2;
        continue;
      }
      if (b.mode === "home") {
        this.#comeHome(b, dt, t);
        continue;
      }
      this.#fly(b, dt, t, center);
    }
    const m = 0.16 * h;
    this.all = this.all.filter((b) => {
      if (b.mode === "home") return b.age < b.at + 0.16;
      if (b.mode === "pinned" || b.wait > 0) return true;
      const out = b.x < -m || b.x > w + m || b.y < -m * 1.3 || b.y > h + m * 1.3 || b.z > 2.6;
      return b.stay || (!out && b.age < 40);
    });
  }

  #assignPerches(perches) {
    for (const b of this.all) if (b.perch && !perches.includes(b.perch)) {
      b.perch = null;
      b.vy = -0.35 * this.h;
      b.vx = this.range(-0.3, 0.3) * this.h;
    }
    for (const p of perches) {
      if (this.all.some((b) => b.perch === p)) continue;
      let best = null;
      for (const b of this.all) {
        if (!b.stay || b.perch || b.wait > 0 || b.age < 1.4 || b.mode !== "leave") continue;
        const d = Math.hypot(b.x - p.x, b.y - p.y);
        if (!best || d < best.d) best = { b, d };
      }
      if (best) best.b.perch = p;
    }
  }

  #fly(b, dt, t, center) {
    const { h } = this;
    const first = clamp(b.age / 0.28);
    b.piece = b.piece > 0 ? 1 - ease(clamp((b.age - 0.12) / 0.6)) : 0;

    let ax = 0;
    let ay = 0;
    let rest = 0;
    const [wx, wy] = wind(b.x, b.y, t, b.seed);
    if (b.perch) {
      const dx = b.perch.x - b.x;
      const dy = b.perch.y - b.size * 0.25 - b.y;
      const d = Math.hypot(dx, dy);
      const want = Math.min(0.75 * h, d * 3.4);
      ax = ((dx / (d || 1)) * want - b.vx) * 7 + wx * h * 0.35 * clamp(d / (0.12 * h));
      ay = ((dy / (d || 1)) * want - b.vy) * 7 + wy * h * 0.35 * clamp(d / (0.12 * h));
      rest = 1 - clamp((d - 0.012 * h) / (0.05 * h));
      b.z = lerp(b.z, 0.2, 1 - Math.exp(-dt * 3));
      b.vz *= 0.9;
    } else if (b.stay && center) {
      // Circle around the place where the person is standing.
      const r = (0.26 + 0.16 * Math.sin(b.seed)) * h;
      const a = t * (0.55 + 0.25 * Math.sin(b.seed * 3)) * (b.seed % 2 < 1 ? 1 : -1) + b.seed;
      const tx = center.x + Math.cos(a) * r * 1.15;
      const ty = center.y - 0.06 * h + Math.sin(a * 1.3) * r * 0.8;
      ax = (tx - b.x) * 2.2 - b.vx * 1.5 + wx * h * 0.5;
      ay = (ty - b.y) * 2.2 - b.vy * 1.5 + wy * h * 0.5;
      b.vz += (0.25 + 0.35 * Math.sin(t * 0.6 + b.seed) - b.z) * dt * 2 - b.vz * dt * 2;
    } else {
      const push = clamp((b.age - 0.5) / 1.5) * 0.85 * h;
      ax = Math.cos(b.away ?? -1.5) * push + wx * h * 0.55 - b.vx * 1.15;
      ay = Math.sin(b.away ?? -1.5) * push * 0.8 - 0.12 * h + wy * h * 0.5 - b.vy * 1.15;
      b.vz -= b.vz * dt * 0.5;
    }
    b.vx += ax * dt;
    b.vy += ay * dt;
    // Each wing beat lifts the body a little: the bobbing that makes it read as a butterfly.
    const bob = Math.cos(b.phase) * h * 0.075 * (1 - rest);
    b.x += b.vx * dt * first;
    b.y += (b.vy * first + bob) * dt;
    b.z = clamp(b.z + b.vz * dt * first, -0.45, 2.7);

    const speed = Math.hypot(b.vx, b.vy);
    const along = rest > 0.5 ? -Math.PI / 2 + Math.sin(b.seed) * 0.5 : Math.atan2(b.vy, b.vx);
    b.heading = turn(b.heading, along + Math.sin(t * 2.1 + b.seed) * 0.25 * (1 - rest), 1 - Math.exp(-dt * (rest > 0.5 ? 4 : 5 * first)));
    b.pitch = lerp(b.pitch, rest > 0.5 ? 0.35 : 0.25 + 0.55 * Math.sin(t * 1.1 + b.seed * 5), 1 - Math.exp(-dt * 3 * first));
    b.roll = lerp(b.roll, (1 - rest) * 0.75 * Math.sin(t * 1.7 + b.seed * 3), 1 - Math.exp(-dt * 3 * first));

    // Fast beats with short glides; at rest the wings open and close slowly.
    const gliding = Math.sin(t * 1.4 + b.glide) > 0.72 && b.age > 1.2 && speed > 0.1 * h;
    const beat = lerp(gliding ? 1.2 : b.beat, 0.35, rest);
    b.phase += dt * TAU * beat;
    const wide = lerp(gliding ? 0.18 : 0.85, 0.62, rest) * first;
    const target = lerp(gliding ? 0.28 : 0.42, 0.68, rest) * first + Math.sin(b.phase) * wide;
    b.flap = lerp(b.flap, target, 1 - Math.exp(-dt * 40));
    b.bend = -Math.cos(b.phase) * 0.45 * (1 - rest) * first;
  }

  #comeHome(b, dt, t) {
    const k = clamp(b.age / b.at);
    const e = ease(k) * 0.35 + k * k * 0.65;
    const q = 1 - e;
    const [wx, wy] = wind(b.x0, b.y0, t * 1.5, b.seed);
    const sway = q * Math.min(1, k * 4) * this.h * 0.05;
    const x = q * q * b.x0 + 2 * q * e * b.cx + e * e * b.tx + wx * sway;
    const y = q * q * b.y0 + 2 * q * e * b.cy + e * e * b.ty + wy * sway;
    const lay = ease(clamp((k - 0.78) / 0.22)); // the last stretch: flatten into a piece of the body
    if (k < 1) b.heading = turn(b.heading, Math.atan2(y - b.y, x - b.x), 1 - Math.exp(-dt * 9 * (1 - lay)));
    b.x = x;
    b.y = y;
    b.z = b.z0 * q;
    b.size = lerp(b.size0, b.size1, e);
    b.turn = b.heading;
    b.phase += dt * TAU * b.beat;
    b.flap = (0.4 + Math.sin(b.phase) * 0.85) * (1 - lay);
    b.bend = -Math.cos(b.phase) * 0.45 * (1 - lay);
    b.pitch = 0.5 * Math.sin(b.seed * 5 + t) * (1 - lay);
    b.roll = 0.6 * Math.sin(b.seed * 3 + t * 1.6) * (1 - lay);
    b.piece = lay;
    b.alpha = 1 - clamp((b.age - b.at) / 0.16);
  }
}
