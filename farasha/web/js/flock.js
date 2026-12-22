// Draws the butterflies: each one is two bending wings and a body, lit from the upper left, with
// a soft shadow behind it. All of them go to the graphics card in one call.

import { program, use } from "./gl.js";
import { BODY_LAYER, NAMES, SIZE, SPECIES, drawWings } from "./wings.js";

const STRIPS = 6; // pieces along a wing, so that it can bend
const FLOATS = 16;
const MAX = 900;

const VERT = `
layout(location=0) in vec3 corner;   // along the wing 0..1, head to tail 0..1, which part
layout(location=1) in vec4 at;       // x, y, z, size
layout(location=2) in vec4 pose;     // heading, pitch, roll, flap
layout(location=3) in vec4 birth;    // u, v of the piece of the person, how much of it shows, alpha
layout(location=4) in vec4 more;     // species, bend, heading at birth, unused
uniform vec2 view; uniform float shadow;
out vec3 atlas; out vec2 snapUv; out float light, piece, alpha, under, facing; flat out float species;
void main() {
  float side = corner.z < .5 ? 1. : -1.;
  bool isBody = corner.z > 1.5;
  float s = corner.x, q = corner.y;
  vec3 p, n;
  if (isBody) {
    p = vec3((s - .5) * 1.0, .5 - q, .03); n = vec3(0, 0, 1);
  } else {
    // Walk out along the wing; every strip is turned a little further than the last.
    float a = pose.w, x = 0., z = 0., stepLen = s / 5.;
    for (int i = 0; i < 5; i++) { float th = a + more.y * (float(i) + .5) * stepLen; x += cos(th) * stepLen; z += sin(th) * stepLen; }
    float th = a + more.y * s;
    p = vec3(side * x, .5 - q, z); n = vec3(-side * sin(th), 0, cos(th));
  }
  float cp = cos(pose.y), sp = sin(pose.y), cr = cos(pose.z), sr = sin(pose.z), ch = cos(pose.x), sh = sin(pose.x);
  mat3 roll = mat3(cr, 0, -sr, 0, 1, 0, sr, 0, cr);
  mat3 pitch = mat3(1, 0, 0, 0, cp, sp, 0, -sp, cp);
  // Columns: right, forward and up of the butterfly on a screen whose y points down.
  mat3 head = mat3(-sh, ch, 0, ch, sh, 0, 0, 0, 1);
  mat3 m = head * pitch * roll;
  vec3 r = m * p; n = m * n;
  float size = at.w * (1. + max(at.z, -.45) * .9);
  vec2 xy = at.xy + r.xy * size * (1. + r.z * .12);
  if (shadow > .5) xy += vec2(.35, .5) * at.w * (1.1 + max(at.z, 0.) * 1.6) * (1. - birth.z);
  gl_Position = vec4(xy.x / view.x * 2. - 1., 1. - xy.y / view.y * 2., 0, 1);

  // Where this corner was on the person when the butterfly still lay flat.
  float c0 = cos(more.z), s0 = sin(more.z);
  vec2 flatP = isBody ? vec2(s - .5, .5 - q) : vec2(side * s, .5 - q);
  snapUv = birth.xy + (vec2(-s0, c0) * flatP.x + vec2(c0, s0) * flatP.y) * at.w / view;

  atlas = vec3(s, q, isBody ? ${BODY_LAYER}. : more.x);
  under = isBody ? 0. : step(n.z, 0.);
  if (n.z < 0.) n = -n;
  facing = n.z;
  light = .52 + .56 * max(0., dot(n, normalize(vec3(-.45, -.6, .72))));
  piece = birth.z; alpha = birth.w; species = isBody ? -1. : more.x;
}`;

const FRAG = `
in vec3 atlas; in vec2 snapUv; in float light, piece, alpha, under, facing; flat in float species;
out vec4 o;
uniform sampler2DArray wings; uniform sampler2D snap; uniform float shadow; uniform float sheen[${NAMES.length}];
void main() {
  if (shadow > .5) { float a = textureLod(wings, atlas, 4.2).a * .2 * alpha * (1. - piece); o = vec4(0, 0, 0, a); return; }
  vec4 t = texture(wings, atlas);
  if (t.a < .01) discard;
  vec3 c = t.rgb / t.a;
  float shine = species < 0. ? 0. : sheen[int(species + .5)];
  // Seen from below, wings are paler and browner; scales with a sheen change with the angle.
  c = mix(c, mix(c, vec3(.55, .45, .34), .45) * .92, under);
  c += shine * (1. - under) * pow(facing, 3.) * smoothstep(.12, .6, max(c.r, max(c.g, c.b))) * c * .38;
  c *= light;
  c = mix(c, texture(snap, snapUv).rgb, piece);
  o = vec4(c, 1) * t.a * alpha;
}`;

const DUST_VERT = `
layout(location=0) in vec4 at; layout(location=1) in vec4 color; uniform vec2 view; out vec4 tint;
void main() { gl_Position = vec4(at.x / view.x * 2. - 1., 1. - at.y / view.y * 2., 0, 1); gl_PointSize = at.z; tint = color; }`;
const DUST_FRAG = `
in vec4 tint; out vec4 o;
void main() { float d = length(gl_PointCoord - .5) * 2.; float a = (exp(-d * d * 5.) + .8 * exp(-d * d * 60.)) * smoothstep(1., .7, d); o = vec4(tint.rgb * a * tint.a, 0); }`;

export class Flock {
  constructor(gl) {
    this.gl = gl;
    this.prog = program(gl, VERT, FRAG);
    this.dustProg = program(gl, DUST_VERT, DUST_FRAG);
    this.sheen = new Float32Array(NAMES.map((n) => SPECIES[n].sheen));
    this.data = new Float32Array(MAX * FLOATS);
    this.dust = [];
    this.dustData = new Float32Array(1200 * 8);

    this.wings = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.wings);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, Math.log2(SIZE) + 1, gl.RGBA8, SIZE, SIZE, BODY_LAYER + 1);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    drawWings().forEach((pic, i) => gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, SIZE, SIZE, 1, gl.RGBA, gl.UNSIGNED_BYTE, pic));
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, k, gl.CLAMP_TO_EDGE);
    const aniso = gl.getExtension("EXT_texture_filter_anisotropic");
    if (aniso) gl.texParameterf(gl.TEXTURE_2D_ARRAY, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);

    // The shape shared by all: right wing, left wing, body.
    const v = [];
    const quad = (a, b, part) => v.push(a, 0, part, b, 0, part, a, 1, part, a, 1, part, b, 0, part, b, 1, part);
    for (const part of [0, 1]) for (let i = 0; i < STRIPS; i++) quad(i / STRIPS, (i + 1) / STRIPS, part);
    quad(0, 1, 2);
    this.corners = v.length / 3;
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    this.buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW);
    for (let i = 0; i < 4; i++) {
      gl.enableVertexAttribArray(i + 1);
      gl.vertexAttribPointer(i + 1, 4, gl.FLOAT, false, FLOATS * 4, i * 16);
      gl.vertexAttribDivisor(i + 1, 1);
    }
    this.dustVao = gl.createVertexArray();
    gl.bindVertexArray(this.dustVao);
    this.dustBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.dustBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.dustData.byteLength, gl.DYNAMIC_DRAW);
    for (let i = 0; i < 2; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 32, i * 16);
    }
    gl.bindVertexArray(null);
  }

  /** Glowing dust: `n` specks around a point, in pixels. */
  puff(x, y, n, spread, { wait = 0, color = [1, 0.82, 0.5], lift = 40 } = {}) {
    for (let i = 0; i < n && this.dust.length < 1200; i++) {
      const a = Math.random() * 7;
      const r = Math.sqrt(Math.random()) * spread;
      this.dust.push({
        x: x + Math.cos(a) * r, y: y + Math.sin(a) * r, vx: Math.cos(a) * spread * (0.6 + Math.random() * 1.6), vy: Math.sin(a) * spread * (0.6 + Math.random()) - lift * Math.random(),
        life: 0.5 + Math.random() * 1.1, age: -wait - Math.random() * 0.1, size: 4 + Math.random() * 12, color,
      });
    }
  }

  stepDust(dt, scale = 1) {
    for (const d of this.dust) {
      d.age += dt;
      if (d.age < 0) continue;
      d.x += d.vx * dt * scale;
      d.y += d.vy * dt * scale;
      d.vx *= 1 - dt * 1.8;
      d.vy += (18 - d.vy * 1.8) * dt;
    }
    this.dust = this.dust.filter((d) => d.age < d.life);
  }

  /** `snap` is the picture the pieces of the person are cut from. */
  draw(butterflies, w, h, snap, { shadows = true } = {}) {
    const { gl, data } = this;
    const list = butterflies.filter((b) => b.wait <= 0).sort((a, b) => a.z - b.z).slice(0, MAX);
    let i = 0;
    for (const b of list) {
      data.set([b.x, b.y, b.z, b.size, b.heading, b.pitch, b.roll, b.flap, b.u, b.v, b.piece, b.alpha, b.kind, b.bend, b.turn, 0], i);
      i += FLOATS;
    }
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (list.length) {
      gl.bindVertexArray(this.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, i);
      for (const shadow of shadows ? [1, 0] : [0]) {
        use(gl, this.prog, { view: [w, h], shadow, wings: this.wings, snap });
        gl.uniform1fv(this.prog.u["sheen[0]"].at, this.sheen);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, this.corners, list.length);
      }
    }
    let n = 0;
    for (const d of this.dust) {
      if (d.age < 0) continue;
      const k = d.age / d.life;
      this.dustData.set([d.x, d.y, (d.size * h) / 720, 0, ...d.color, Math.min(1, k * 8) * (1 - k) * (0.7 + 0.3 * Math.sin(d.age * 30 + d.x))], n * 8);
      n++;
    }
    if (n) {
      gl.bindVertexArray(this.dustVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.dustBuffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.dustData, 0, n * 8);
      use(gl, this.dustProg, { view: [w, h] });
      gl.drawArrays(gl.POINTS, 0, n);
    }
    gl.bindVertexArray(null);
  }
}
