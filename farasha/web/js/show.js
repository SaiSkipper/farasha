// The show itself: takes camera pictures and hands in, decides who is visible, draws the result.

import { texture } from "./gl.js";
import { openness } from "./gesture.js";
import { Flight } from "./flight.js";
import { Flock } from "./flock.js";
import { Room } from "./room.js";

const LEAVE = 1.5; // seconds for the change to cross the body
const RETURN = 1.7;
const LEAD = 0.75; // head start of the returning butterflies before the body appears

// The change starts a little before the hand and ends a little past the farthest point.
const wave = (k) => -0.17 + 1.36 * k;
const reachedAt = (d) => (d + 0.17) / 1.36;

export class Show extends EventTarget {
  constructor(canvas) {
    super();
    this.canvas = canvas;
    const gl = canvas.getContext("webgl2", { alpha: true, antialias: true, premultipliedAlpha: true, powerPreference: "high-performance", preserveDrawingBuffer: false });
    if (!gl) throw new Error("no-webgl");
    this.gl = gl;
    this.room = new Room(gl);
    this.flock = new Flock(gl);
    this.flight = new Flight();
    this.blank = texture(gl);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    this.kinds = [0, 1, 2, 3, 4, 5];
    this.count = 340;
    this.live = false;
    this.phase = "here"; // here, leaving, gone, returning
    this.clock = 0;
    this.time = 0;
    this.origin = { x: 0.5, y: 0.5 };
    this.reach = 1;
    this.center = null;
    this.perches = [];
    this.flash = 0;
    this.maxHeight = 1080;
    this.slow = 0;
    this.fit(16 / 9);
  }

  fit(aspect, height = this.maxHeight) {
    const h = height;
    const w = 2 * Math.round((h * aspect) / 2); // video files need an even width
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.flight.resize(w, h);
  }

  /** One camera picture with its person mask. Call from the model's callback. */
  take(image, mask, w, h, options) {
    if (!this.live || this.aspect !== w / h) {
      this.aspect = w / h;
      this.fit(this.aspect);
    }
    this.live = true;
    this.room.take(image, mask, w, h, options);
  }

  /** Where the hands are now; coordinates as shown on screen. */
  hands(hands, t) {
    const { width: w, height: h } = this.canvas;
    const seen = [];
    for (const hand of hands) {
      const open = openness(hand, this.aspect ?? 16 / 9);
      const x = hand[8].x * w;
      const y = hand[8].y * h;
      let p = this.perches.find((q) => !seen.includes(q) && Math.hypot(q.x - x, q.y - y) < 0.2 * h);
      if (!p) p = { x, y, still: t, ready: false };
      const moved = Math.hypot(p.x - x, p.y - y);
      if (moved > 0.035 * h || open.tap < 0.4 || open.fist < 0.45) {
        p.still = t;
        if (moved > 0.07 * h || open.fist < 0.45) p.ready = false;
      }
      p.x += (x - p.x) * 0.6;
      p.y += (y - p.y) * 0.6;
      if (t - p.still > 0.45) p.ready = true;
      seen.push(p);
    }
    this.perches = seen;
  }

  get hidden() {
    return this.phase === "leaving" || this.phase === "gone";
  }

  /** A first beat was seen: a small sign at the hand that it counted. */
  hint(at) {
    const { width: w, height: h } = this.canvas;
    this.flock.puff(at.x * w, at.y * h, 26, h * 0.035, { lift: h * 0.05 });
  }

  /** Vanish, or come back. Returns false if nobody is there to vanish. */
  toggle(at = null) {
    if (this.phase === "leaving" || this.phase === "returning") return false;
    const cells = this.room.silhouette();
    const { width: w, height: h } = this.canvas;
    const back = this.phase === "gone";
    if (cells.length < 14 && !back) return false;
    if (!cells.length) {
      // Hidden, and no longer in the picture: just let the butterflies go.
      this.flight.scatter();
      this.#enter("here");
      return true;
    }
    const middle = this.#middle(cells);
    this.origin = at ?? { x: middle.x, y: back ? 1 : 0.35 };
    const far = (c) => Math.hypot((c.x - this.origin.x) * this.aspect, c.y - this.origin.y);
    this.reach = Math.max(0.25, ...cells.map(far)) * 1.04;
    const when = (x, y, length) => reachedAt(far({ x, y }) / this.reach) * length;
    if (back) {
      this.flight.gather(cells, { count: Math.round(this.count * 1.1), kinds: this.kinds, arrive: (x, y) => LEAD + when(x, y, RETURN) });
      this.#enter("returning");
      this.clock = -LEAD;
    } else {
      this.room.keepSnapshot();
      this.flight.burst(cells, { count: this.count, kinds: this.kinds, origin: this.origin, delay: (x, y) => when(x, y, LEAVE) });
      for (let i = 0; i < 90; i++) {
        const c = cells[(Math.random() * cells.length) | 0];
        this.flock.puff(c.x * w, c.y * h, 3, h * 0.02, { wait: when(c.x, c.y, LEAVE), lift: h * 0.08 });
      }
      this.#enter("leaving");
    }
    return true;
  }

  #enter(phase) {
    this.phase = phase;
    this.clock = 0;
    this.dispatchEvent(new CustomEvent("phase", { detail: phase }));
  }

  #middle(cells) {
    const m = cells.reduce((s, c) => ({ x: s.x + c.x, y: s.y + c.y }), { x: 0, y: 0 });
    return { x: m.x / cells.length, y: m.y / cells.length };
  }

  /** Forget the room and everyone in it. Butterflies still on screen fly off. */
  reset() {
    this.room.forget();
    this.flight.scatter();
    this.live = false;
    this.center = null;
    this.perches = [];
    this.phase = "here";
    this.clock = 0;
  }

  /** Draws one screen picture. */
  render(dt) {
    dt = Math.min(dt, 0.05);
    this.time += dt;
    this.clock += dt;
    const { room, flight, flock, canvas } = this;
    const { width: w, height: h } = canvas;
    const { gl } = this;
    if (this.phase === "leaving" && this.clock > LEAVE) this.#enter("gone");
    if (this.phase === "returning" && this.clock > RETURN + 0.1) this.#enter("here");

    if (this.live) {
      room.poll();
      const cells = room.silhouette();
      if (cells.length > 14) {
        const m = this.#middle(cells);
        const goal = { x: m.x * w, y: (m.y - 0.08) * h };
        this.center = this.center ? { x: this.center.x + (goal.x - this.center.x) * 0.06, y: this.center.y + (goal.y - this.center.y) * 0.06 } : goal;
      }
    }
    const perches = this.phase === "gone" && this.clock > 0.8 ? this.perches.filter((p) => p.ready) : [];
    flight.step(dt, this.time, { center: this.hidden ? this.center : null, perches });
    flock.stepDust(dt);

    if (this.live) {
      this.flash = Math.max(0, this.flash - dt * 3);
      const back = this.phase === "returning";
      const length = back ? RETURN : LEAVE;
      const hidden = { here: 0, leaving: 1, gone: 2, returning: 1 }[this.phase];
      room.show(w, h, { origin: this.origin, reach: this.reach, wave: wave(this.clock / length), back, hidden, time: this.time, flash: this.flash * 0.8 });
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    const snap = !this.live ? this.blank : this.phase === "returning" ? room.frame : room.snap;
    flock.draw(flight.all, w, h, snap);
  }

  /** Drops to a smaller picture on machines that can't keep up. */
  watchSpeed(dt) {
    this.slow = this.slow * 0.97 + (dt > 0.026 ? 0.03 : 0);
    if (this.slow > 0.7 && this.maxHeight > 720) {
      this.maxHeight = 720;
      this.slow = 0;
      this.fit(this.aspect ?? 16 / 9);
    }
  }
}
