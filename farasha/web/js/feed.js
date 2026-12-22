// Sends what the stage shows to the app's own server on this computer, which passes it on to the
// virtual camera. The colours are converted on the graphics card, in the order cameras use (NV12).

import { FULL, Reader, Target, program, use } from "./gl.js";

const W = 1280; // the same numbers as in camera.py
const H = 720;
const FPS = 30;
const EARLY = 0.012; // a hidden window is drawn 30 times a second, never quite on time: don't skip a turn for that

const PACK = `
uniform sampler2D picture;
uniform vec2 fit; // how much of the output the picture fills, across and down
uniform float flip;
out vec4 bytes;
vec3 at(vec2 p) { // p in output pixels, from the top left
  vec2 q = (p / vec2(${W}.0, ${H}.0) - 0.5) / fit + 0.5;
  if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0) return vec3(0);
  return textureLod(picture, vec2(mix(q.x, 1.0 - q.x, flip), 1.0 - q.y), 0.0).rgb;
}
float light(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float y(vec2 p) { return (16.0 + 219.0 * light(at(p))) / 255.0; }
vec2 uv(vec2 p) {
  vec3 c = at(p);
  return (128.0 + 224.0 * vec2((c.b - light(c)) / 1.8556, (c.r - light(c)) / 1.5748)) / 255.0;
}
void main() {
  vec2 cell = floor(gl_FragCoord.xy);
  float x = cell.x * 4.0;
  if (cell.y < ${H}.0) {
    float row = cell.y + 0.5;
    bytes = vec4(y(vec2(x + 0.5, row)), y(vec2(x + 1.5, row)), y(vec2(x + 2.5, row)), y(vec2(x + 3.5, row)));
  } else {
    float row = (cell.y - ${H}.0) * 2.0 + 1.0;
    bytes = vec4(uv(vec2(x + 1.0, row)), uv(vec2(x + 3.0, row)));
  }
}`;

export class Feed extends EventTarget {
  constructor(gl) {
    super();
    this.gl = gl;
    this.state = "unsupported"; // unsupported, missing, ready, on, busy
    this.pack = program(gl, FULL, PACK);
    this.due = 0;
    this.sent = 0;
    this.pause = 0;
  }

  #become(state) {
    if (state === this.state) return;
    this.state = state;
    this.dispatchEvent(new Event("state"));
  }

  /** Asks the server whether this computer has a virtual camera. */
  async check() {
    if (this.state === "on") return;
    const answer = await fetch("camera").then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (this.state !== "on") this.#become(answer?.state ?? "unsupported");
  }

  get possible() {
    return this.state === "ready" || this.state === "on" || this.state === "busy";
  }

  /** Call right after drawing. Sends the picture when it is time for one; `flip` undoes the mirror. */
  push(t, flip) {
    if (!this.possible) return;
    if (!this.socket) {
      if (t > this.pause) this.#connect(t);
      return;
    }
    this.reader ??= new Reader(this.gl, W / 4, H * 1.5);
    // The next picture is fetched from the graphics card while the last one is still on its way.
    this.waiting ||= this.reader.poll();
    if (this.waiting && this.open) {
      this.waiting = this.open = false;
      this.socket.send(this.reader.data);
    }
    if (this.waiting || this.reader.fence || t < this.due - EARLY) return;
    // Keep to the rhythm, but don't hurry after a pause.
    this.due = this.due + 1 / FPS > t ? this.due + 1 / FPS : t + 1 / FPS;
    this.#copy(flip);
  }

  #connect(t) {
    const address = new URL("pictures", location.href);
    address.protocol = "ws:";
    const socket = (this.socket = new WebSocket(address));
    socket.binaryType = "arraybuffer";
    this.pause = t + 1; // if it fails, try again after a second
    this.open = this.waiting = false; // open: ready for a picture
    socket.onopen = () => (this.open = true);
    socket.onmessage = ({ data }) => {
      if (this.socket !== socket) return;
      if (new Uint8Array(data)[0]) {
        this.sent++;
        this.#become("on");
        this.open = true;
      } else {
        this.#become("busy");
        setTimeout(() => (this.open = true), 1000);
      }
    };
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      if (this.state === "on") this.#become("ready");
      this.check();
    };
  }

  #copy(flip) {
    const { gl } = this;
    const { width: w, height: h } = gl.canvas;
    if (this.full?.w !== w || this.full?.h !== h) {
      this.full?.free();
      this.full = new Target(gl, w, h);
    }
    this.packed ??= new Target(gl, W / 4, H * 1.5);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.full.fbo);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    const wide = w / h / (W / H);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
    this.packed.bind();
    use(gl, this.pack, { picture: this.full, fit: [Math.min(1, wide), Math.min(1, 1 / wide)], flip: flip ? 1 : 0 });
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.reader.request(this.packed);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** The picture has ended: other programs show an empty camera again. */
  stop() {
    this.socket?.close();
    this.socket = null;
    if (this.state === "on") this.#become("ready");
  }
}
