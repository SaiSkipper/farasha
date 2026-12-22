// Small WebGL2 helpers. Every picture in here has its first row at the top, like a photo.

export function program(gl, vert, frag) {
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vert], [gl.FRAGMENT_SHADER, frag]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, "#version 300 es\nprecision highp float;\nprecision highp sampler2DArray;\n" + src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s));
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(p));
  const u = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) ?? 0;
  for (let i = 0; i < n; i++) {
    const { name, type } = gl.getActiveUniform(p, i);
    u[name] = { at: gl.getUniformLocation(p, name), type };
  }
  return { p, u };
}

/** Sets uniforms by name; textures take the next free unit. */
export function use(gl, prog, values) {
  gl.useProgram(prog.p);
  let unit = 0;
  for (const [name, v] of Object.entries(values)) {
    const u = prog.u[name];
    if (!u) continue; // the compiler dropped it
    if (u.type === gl.SAMPLER_2D || u.type === gl.SAMPLER_2D_ARRAY) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(u.type === gl.SAMPLER_2D ? gl.TEXTURE_2D : gl.TEXTURE_2D_ARRAY, v.tex ?? v);
      gl.uniform1i(u.at, unit++);
    } else if (u.type === gl.INT || u.type === gl.BOOL) gl.uniform1i(u.at, v);
    else if (typeof v === "number") gl.uniform1f(u.at, v);
    else gl[`uniform${v.length}fv`](u.at, v);
  }
}

export function texture(gl, { filter = gl.LINEAR } = {}) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return tex;
}

/** A picture that can be drawn into. */
export class Target {
  constructor(gl, w, h, { half = false, filter } = {}) {
    Object.assign(this, { gl, w, h, tex: texture(gl, { filter }) });
    gl.texImage2D(gl.TEXTURE_2D, 0, half ? gl.RGBA16F : gl.RGBA8, w, h, 0, gl.RGBA, half ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null);
    this.fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tex, 0);
  }
  bind() {
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, this.fbo);
    this.gl.viewport(0, 0, this.w, this.h);
  }
  free() {
    this.gl.deleteTexture(this.tex);
    this.gl.deleteFramebuffer(this.fbo);
  }
}

/** Two targets that swap, for steps that read their own last result. */
export class Pair {
  constructor(...args) {
    this.a = new Target(...args);
    this.b = new Target(...args);
  }
  get tex() {
    return this.a.tex;
  }
  /** Draws into the spare one, then makes it the current one. */
  step(draw) {
    this.b.bind();
    draw(this.a);
    [this.a, this.b] = [this.b, this.a];
  }
  free() {
    this.a.free();
    this.b.free();
  }
}

/** Reads small pictures back without making the graphics card wait. */
export class Reader {
  constructor(gl, w, h) {
    Object.assign(this, { gl, w, h, data: new Uint8Array(w * h * 4), fence: null, fresh: false });
    this.buffer = gl.createBuffer();
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.buffer);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, w * h * 4, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  }
  /** Asks for a copy of `target`, unless one is already on its way. */
  request(target) {
    const { gl } = this;
    if (this.fence) return;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.buffer);
    gl.readPixels(0, 0, this.w, this.h, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    this.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
  }
  /** True once, when a new copy has landed in `data`. */
  poll() {
    const { gl } = this;
    if (!this.fence) return false;
    const s = gl.clientWaitSync(this.fence, 0, 0);
    if (s === gl.TIMEOUT_EXPIRED) return false;
    gl.deleteSync(this.fence);
    this.fence = null;
    if (s === gl.WAIT_FAILED) return false;
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.buffer);
    gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this.data);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    return true;
  }
}

export const FULL = `
out vec2 uv;
void main() {
  uv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(uv * 2.0 - 1.0, 0, 1);
}`;
