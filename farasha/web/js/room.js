// Everything about the picture behind the butterflies: who is standing where, what the room looks
// like without them, and the blend between the two.
//
//   frame   the camera picture, mirrored
//   mask    how sure the model is that a pixel is a person, r = now, g = wide and lingering
//   plate   the empty room as learned so far; alpha = how well each pixel is known
//   light   how much brighter or darker each part is now than when the plate was learned
//   whole   the plate with its unknown parts guessed from what surrounds them

import { FULL, Pair, Reader, Target, program, texture, use } from "./gl.js";
import { measureLight } from "./light.js";

export const GRID = { w: 64, h: 36 };

const COPY = `
in vec2 uv; out vec4 o; uniform sampler2D src; uniform float mirror;
void main() { o = vec4(texture(src, vec2(mirror > .5 ? 1. - uv.x : uv.x, uv.y)).rgb, 1); }`;

const MASK = `
in vec2 uv; out vec4 o; uniform sampler2D src; uniform float mirror;
void main() { vec4 m = texture(src, vec2(mirror > .5 ? 1. - uv.x : uv.x, uv.y)); o = vec4(m.r * m.a, 0, 0, 1); }`;

// The mask spread outward, one direction at a time. Hides soft edges, hair and contact shadows.
const SPREAD = `
in vec2 uv; out vec4 o; uniform sampler2D src; uniform vec2 dir;
void main() {
  float m = 0.;
  for (int i = -10; i <= 10; i++) {
    float k = float(i) / 10.;
    m = max(m, texture(src, uv + dir * k).r * (1. - .75 * k * k));
  }
  o = vec4(m, 0, 0, 1);
}`;
const LINGER = `
in vec2 uv; out vec4 o; uniform sampler2D now, wide, last; uniform float keep;
void main() {
  float w = smoothstep(.06, .5, texture(wide, uv).r);
  o = vec4(texture(now, uv).r, max(w, texture(last, uv).g * keep), 0, 1);
}`;

// What the model misses: a dark sleeve, or a cup in the hand. Once the empty room is known, whatever
// differs from it close to a person belongs to them.
const NOTICE = `
in vec2 uv; out vec4 o; uniform sampler2D now, around, frame, plate, light; uniform vec2 px; uniform float noise;
void main() {
  float m = texture(now, uv).r;
  float near = smoothstep(.05, .35, texture(around, uv).r) * smoothstep(.95, 1., texture(plate, uv).a);
  if (near > 0.) {
    vec3 a = vec3(0), b = vec3(0);
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 at = uv + vec2(x, y) * px * 3.;
      a += texture(frame, at).rgb; b += texture(plate, at).rgb;
    }
    vec3 d = abs(a - b * texture(light, uv).rgb) / 9.;
    float off = max(d.r, max(d.g, d.b));
    m = max(m, near * smoothstep(.055 + noise, .13 + noise, off));
  }
  o = vec4(m, 0, 0, 1);
}`;

const LEARN = `
in vec2 uv; out vec4 o; uniform sampler2D frame, mask, last, light, around; uniform float rate, settled, follow, open;
void main() {
  vec4 was = texture(last, uv);
  vec3 now = texture(frame, uv).rgb / texture(light, uv).rgb;
  // During the scan the room is empty, whatever the model thinks it sees in a flower pot.
  float empty = max(open, 1. - smoothstep(.01, .06, texture(mask, uv).g));
  if (was.a < .02) { o = empty > .9 ? vec4(now, .25) : vec4(0); return; }
  // Once a pixel is known it stays as it is: following small differences would slowly copy the
  // light of the moment into it, everywhere but behind the person. Only a clear and lasting
  // change, such as a moved cup, is taken in, slowly and away from people, since it may be an arm
  // that the model missed.
  float far = smoothstep(.12, .2, length(now - was.rgb));
  far *= 1. - smoothstep(.02, .2, texture(around, uv).r);
  float k = empty * mix(rate, .012 * far * follow, max(settled, step(.99, was.a)) * (1. - open));
  o = vec4(mix(was.rgb, now, k), min(1., was.a + empty * .04));
}`;

// Unknown parts: average the known pixels at coarser and coarser sizes, then come back up.
const PULL = `
in vec2 uv; out vec4 o; uniform sampler2D src; uniform vec2 px; uniform float first;
void main() {
  // Colours stay multiplied by how well they are known. Otherwise the black of an unknown pixel
  // leaks in wherever the GPU reads between two pixels.
  vec4 s = vec4(0);
  if (first > .5) {
    ivec2 at = ivec2(gl_FragCoord.xy) * 2, most = textureSize(src, 0) - 1;
    for (int y = -1; y <= 2; y++) for (int x = -1; x <= 2; x++) {
      vec4 t = texelFetch(src, clamp(at + ivec2(x, y), ivec2(0), most), 0);
      s += vec4(t.rgb * t.a, t.a);
    }
  } else {
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) s += texture(src, uv + vec2(x, y) * px);
  }
  o = s.a > .001 ? s / max(3., s.a) : vec4(0);
}`;
const PUSH = `
in vec2 uv; out vec4 o; uniform sampler2D fine, coarse; uniform vec2 px;
void main() {
  vec4 f = texture(fine, uv); vec3 c = vec3(0); float n = 0.;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { c += texture(coarse, uv + vec2(x, y) * px).rgb; n++; }
  o = vec4(c / n * (1. - f.a) + f.rgb, 1);
}`;
const WHOLE = `
in vec2 uv; out vec4 o; uniform sampler2D plate, filled;
void main() {
  vec4 p = texelFetch(plate, ivec2(gl_FragCoord.xy), 0);
  o = vec4(mix(texture(filled, uv).rgb, p.rgb, smoothstep(.1, .5, p.a)), 1);
}`;

// Small versions for the parts of the app that run in JavaScript.
const SMALL = `
in vec2 uv; out vec4 o; uniform sampler2D src, side, light; uniform vec2 cell; uniform float which;
void main() {
  vec4 s = vec4(0); float m = 0.;
  for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) {
    vec2 at = uv + (vec2(x, y) / 4. - .375) * cell;
    s += which > 1.5 ? vec4(abs(texture(src, at).rgb - texture(side, at).rgb * texture(light, at).rgb) * 4., 1) : texture(src, at);
    m += texture(side, at).r;
  }
  o = vec4(s.rgb / 16., which > .5 ? s.a / 16. : m / 16.);
}`;

const SHOW = `
in vec2 uv; out vec4 o;
uniform sampler2D frame, mask, whole, light;
uniform vec2 origin, res; uniform float noise, pick, aspect, reach, wave, back, time, hidden, flash;
float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
void main() {
  vec2 at = vec2(uv.x, uv.y);
  vec4 m = texture(mask, at);
  vec3 cam = texture(frame, at).rgb;
  vec3 room = texture(whole, at).rgb * texture(light, at).rgb;
  // The learned room is an average and has no sensor noise, which would show as a smooth shape.
  // Add as much as the camera has, a new pattern for every camera picture.
  vec2 g = at * res;
  vec3 fine = vec3(n(g * .9 + pick), n(g * .9 + pick + 41.), n(g * .9 + pick + 83.)) - .5;
  float coarse = n(g * .28 + pick * 1.7) - .5;
  room += (mix(vec3(fine.g), fine, .5) * 4.2 + coarse * 2.4) * noise;
  float a = m.g;
  float d = length((at - origin) * vec2(aspect, 1)) / reach;
  d += (n(at * vec2(aspect, 1) * 26.) - .5) * .16 + (n(at * vec2(aspect, 1) * 9.) - .5) * .12;
  float gone = back > .5 ? 1. - smoothstep(-.035, .035, wave - d) : smoothstep(-.035, .035, wave - d);
  gone = mix(gone, 1., step(1.5, hidden)) * step(.5, hidden);
  vec3 c = mix(cam, room, a * gone);
  // The edge of the change glows like dust on a wing.
  float rim = exp(-pow((wave - d) / .05, 2.)) * step(.5, hidden) * step(hidden, 1.5);
  float grain = pow(n(at * vec2(aspect, 1) * 150. + time * 3.), 3.);
  c += smoothstep(.25, .8, m.r) * rim * (vec3(1., .82, .5) * .2 + grain * vec3(.95, .78, .5));
  c += flash * vec3(1., .95, .85);
  o = vec4(c, 1);
}`;
const SHOW_VERT = `
out vec2 uv;
void main() { uv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(uv.x * 2. - 1., 1. - uv.y * 2., 0, 1); }`;

export class Room {
  constructor(gl) {
    this.gl = gl;
    this.half = !!(gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float"));
    const p = (f, v = FULL) => program(gl, v, f);
    this.prog = {
      copy: p(COPY), mask: p(MASK), spread: p(SPREAD), notice: p(NOTICE), linger: p(LINGER), learn: p(LEARN),
      pull: p(PULL), push: p(PUSH), whole: p(WHOLE), small: p(SMALL), show: p(SHOW, SHOW_VERT),
    };
    this.input = texture(gl);
    this.maskInput = texture(gl);
    this.size = null;
    // Three small pictures in one, read back together: the frame, the plate, and how they differ.
    this.small = new Target(gl, GRID.w, GRID.h * 3);
    this.reader = new Reader(gl, GRID.w, GRID.h * 3);
    this.lightTex = texture(gl);
    this.light = new Float32Array(GRID.w * GRID.h * 4);
    this.forget();
  }

  /** Throws away what is known about the empty room. */
  forget() {
    this.light.fill(1);
    this.#sendLight();
    this.known = 0; // share of the room seen empty at least once
    this.person = 0; // share of the picture covered by people
    this.noise = 0.006; // how much the camera flickers, 0..1
    this.changed = 0; // share of the empty part that no longer looks like the plate
    this.settled = false;
    this.furniture = null; // cells the model takes for a person although nobody is there
    this.stillSince = null;
    this.before = null;
    this.wipe = true;
  }

  #sendLight() {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.lightTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, GRID.w, GRID.h, 0, gl.RGBA, gl.FLOAT, this.light);
  }

  #resize(w, h) {
    if (this.size?.w === w && this.size?.h === h) return;
    const { gl, half } = this;
    for (const t of [this.frame, this.snap, this.whole, this.mask, this.plate, this.now, this.raw, this.far1, this.far2, this.m1, this.m2, ...(this.levels ?? []), ...(this.ups ?? [])]) t?.free();
    this.size = { w, h };
    this.frame = new Target(gl, w, h);
    this.snap = new Target(gl, w, h); // the picture at the moment of vanishing
    this.plate = new Pair(gl, w, h, { half });
    this.whole = new Target(gl, w, h);
    const mw = Math.round(w / 4);
    const mh = Math.round(h / 4);
    this.raw = new Target(gl, mw, mh);
    this.now = new Target(gl, mw, mh);
    this.far1 = new Target(gl, mw >> 1, mh >> 1);
    this.far2 = new Target(gl, mw >> 1, mh >> 1);
    this.m1 = new Target(gl, mw, mh);
    this.m2 = new Target(gl, mw, mh);
    this.mask = new Pair(gl, mw, mh);
    this.levels = [];
    this.ups = [];
    for (let lw = w >> 1, lh = h >> 1; lw >= 3 && lh >= 3; lw >>= 1, lh >>= 1) {
      this.levels.push(new Target(gl, lw, lh, { half }));
      this.ups.push(new Target(gl, lw, lh, { half }));
    }
    this.forget();
  }

  #draw(prog, values, target) {
    target?.bind();
    use(this.gl, prog, values);
    this.gl.drawArrays(this.gl.TRIANGLES, 0, 3);
  }

  #upload(tex, source) {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
  }

  /** Takes a camera picture and its person mask. `scanning`: the room is empty now, learn all of it. */
  take(image, maskImage, w, h, { mirror = true, scanning = false } = {}) {
    const { gl, prog } = this;
    this.#resize(w, h);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
    this.#upload(this.input, image);
    this.#upload(this.maskInput, maskImage);
    const mir = mirror ? 1 : 0;
    this.#draw(prog.copy, { src: this.input, mirror: mir }, this.frame);
    this.#draw(prog.mask, { src: this.maskInput, mirror: mir }, this.raw);
    const reach = 0.17;
    this.#draw(prog.spread, { src: this.raw, dir: [(reach * h) / w, 0] }, this.far1);
    this.#draw(prog.spread, { src: this.far1, dir: [0, reach] }, this.far2);
    this.#draw(prog.notice, {
      now: this.raw, around: this.far2, frame: this.frame, plate: this.plate, light: this.lightTex, px: [1 / w, 1 / h],
      noise: this.noise * 1.5,
    }, this.now);
    const r = 0.05;
    this.pick = (this.pick ?? 0) + 17.3;
    this.#draw(prog.spread, { src: this.now, dir: [(r * h) / w, 0] }, this.m1);
    this.#draw(prog.spread, { src: this.m1, dir: [0, r] }, this.m2);
    this.mask.step((last) => this.#draw(prog.linger, { now: this.now, wide: this.m2, last, keep: this.wipe ? 0 : 0.86 }));
    if (this.wipe) {
      for (const t of [this.plate.a, this.plate.b]) {
        t.bind();
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
      }
      this.wipe = false;
    }
    this.plate.step((last) => this.#draw(prog.learn, { frame: this.frame, mask: this.mask, last, light: this.lightTex, around: this.far2, rate: 0.12, settled: this.settled ? 1 : 0, follow: this.settled && this.person > 0.004 ? 0 : 1, open: scanning ? 1 : 0 }));
    this.#fill();
    this.#measure();
  }

  #fill() {
    const { prog, levels, ups } = this;
    let src = this.plate.a;
    for (const l of levels) {
      this.#draw(prog.pull, { src, px: [1 / src.w, 1 / src.h], first: src === this.plate.a ? 1 : 0 }, l);
      src = l;
    }
    // The coarsest size has nothing under it; what it doesn't know stays dark, but at 3 pixels high
    // that only happens when a person fills the picture.
    let coarse = levels.at(-1);
    for (let i = levels.length - 1; i >= 0; i--) {
      this.#draw(prog.push, { fine: levels[i], coarse, px: [0.7 / coarse.w, 0.7 / coarse.h] }, ups[i]);
      coarse = ups[i];
    }
    this.#draw(prog.whole, { plate: this.plate, filled: ups[0] }, this.whole);
  }

  #measure() {
    const { gl, prog, reader, small } = this;
    if (reader.fence) return;
    const cell = [1 / GRID.w, 1 / GRID.h];
    small.bind();
    gl.viewport(0, 0, GRID.w, GRID.h);
    this.#draw(prog.small, { src: this.frame, side: this.mask, cell, which: 0 });
    gl.viewport(0, GRID.h, GRID.w, GRID.h);
    this.#draw(prog.small, { src: this.plate, side: this.mask, cell, which: 1 });
    gl.viewport(0, GRID.h * 2, GRID.w, GRID.h);
    this.#draw(prog.small, { src: this.frame, side: this.plate, light: this.lightTex, cell, which: 2 });
    reader.request(small);
  }

  /** Picks up the small copies when they are ready and works out light and coverage from them. */
  poll() {
    if (!this.reader.poll()) return;
    const { data } = this.reader;
    const half = data.length / 3;
    let person = 0;
    let known = 0;
    for (let i = 3; i < half; i += 4) {
      if (data[i] > 110 && !this.furniture?.[i >> 2]) person++;
      if (data[half + i] > 120) known++;
    }
    const cells = GRID.w * GRID.h;
    this.person = person / cells;
    this.known = known / cells;
    this.#watchStill(data.subarray(0, half));
    const found = measureLight(data.subarray(0, half), data.subarray(half, half * 2), GRID.w, GRID.h, this.light);
    this.changed = found?.changed ?? 0;
    if (!found) return;
    this.#sendLight();
    const flicker = [];
    for (let i = 0; i < half; i += 4) if (data[i + 3] <= 10 && data[half + i + 3] >= 250) flicker.push(data[half * 2 + i + 1]);
    flicker.sort((a, b) => a - b);
    // The middle cell, so that a moving curtain or a changed corner doesn't count.
    this.noise += (Math.min(0.06, flicker[flicker.length >> 1] / 255 / 4) - this.noise) * 0.2;
  }

  /** How long, in seconds, whoever is in the picture has not moved at all. People always do. */
  get still() {
    return this.stillSince === null ? 0 : (performance.now() - this.stillSince) / 1000;
  }

  #watchStill(frame) {
    const { before } = this;
    let covered = 0;
    let moved = 0;
    for (let i = 0; before && i < frame.length; i += 4) {
      const a = frame[i + 3] > 110;
      if (!a && before[i + 3] <= 110) continue;
      covered++;
      const off = Math.max(Math.abs(frame[i] - before[i]), Math.abs(frame[i + 1] - before[i + 1]), Math.abs(frame[i + 2] - before[i + 2]));
      if (off > 5) moved++;
    }
    if (covered && moved <= covered * 0.04) return;
    this.before = frame.slice();
    this.stillSince = performance.now();
  }

  /** The scan is over: what still looks like a person is a poster or a flower pot. */
  settle() {
    this.settled = true;
    const d = this.reader.data;
    this.furniture = Uint8Array.from({ length: GRID.w * GRID.h }, (_, i) => (d[i * 4 + 3] > 40 ? 1 : 0));
  }

  /** Cells of the small grid covered by a person: [{x, y}], 0..1. */
  silhouette(level = 128) {
    const cells = [];
    const d = this.reader.data;
    for (let y = 0; y < GRID.h; y++)
      for (let x = 0; x < GRID.w; x++) if (d[(y * GRID.w + x) * 4 + 3] > level && !this.furniture?.[y * GRID.w + x]) cells.push({ x: (x + 0.5) / GRID.w, y: (y + 0.5) / GRID.h });
    return cells;
  }

  keepSnapshot() {
    this.#draw(this.prog.copy, { src: this.frame, mirror: 0 }, this.snap);
  }

  /** Draws the blended picture to the screen. */
  show(w, h, { origin, reach, wave, back, hidden, time, flash = 0 }) {
    const { gl } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
    this.#draw(this.prog.show, {
      frame: this.frame, mask: this.mask, whole: this.whole, light: this.lightTex,
      origin: [origin.x, origin.y], res: [this.size.w, this.size.h], noise: this.noise, pick: (this.pick ?? 0) % 997, aspect: this.size.w / this.size.h, reach, wave, back: back ? 1 : 0, hidden, time: time % 61, flash,
    });
  }
}
