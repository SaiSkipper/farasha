// How the light in the room differs right now from when the empty room was learned, on a small grid.
// Cameras change their exposure when someone steps in, and people throw soft shadows, so one number
// for the whole picture is not enough: the hidden person would show as a paler or darker shape.
// Where the person stands there is nothing to compare, and the light is guessed from around them.
// Pure numbers, no graphics, so the tests can drive it.

const LIMIT = 1.45; // a cell further than this from the general light is a moved object, not light

/** Fills cells of weight 0 from their neighbours: average to coarser grids, then come back up. */
export function spread(values, weights, w, h) {
  if (w <= 1 && h <= 1) return;
  const cw = (w + 1) >> 1;
  const ch = (h + 1) >> 1;
  const v = new Float32Array(cw * ch * 3);
  const k = new Float32Array(cw * ch);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const j = (y >> 1) * cw + (x >> 1);
      k[j] += weights[i];
      for (let c = 0; c < 3; c++) v[j * 3 + c] += values[i * 3 + c] * weights[i];
    }
  for (let j = 0; j < k.length; j++) {
    if (k[j] > 0) for (let c = 0; c < 3; c++) v[j * 3 + c] /= k[j];
    k[j] = Math.min(1, k[j]);
  }
  spread(v, k, cw, ch);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const keep = weights[i];
      if (keep >= 1) continue;
      // Read the coarse grid between its cells, so that no blocks show.
      const fx = Math.min(cw - 1, Math.max(0, (x - 0.5) / 2));
      const fy = Math.min(ch - 1, Math.max(0, (y - 0.5) / 2));
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const x1 = Math.min(cw - 1, x0 + 1);
      const y1 = Math.min(ch - 1, y0 + 1);
      const ax = fx - x0;
      const ay = fy - y0;
      for (let c = 0; c < 3; c++) {
        const top = v[(y0 * cw + x0) * 3 + c] * (1 - ax) + v[(y0 * cw + x1) * 3 + c] * ax;
        const low = v[(y1 * cw + x0) * 3 + c] * (1 - ax) + v[(y1 * cw + x1) * 3 + c] * ax;
        values[i * 3 + c] = values[i * 3 + c] * keep + (top * (1 - ay) + low * ay) * (1 - keep);
      }
    }
}

const middle = (list) => list.sort((a, b) => a - b)[list.length >> 1];

/**
 * @param frame,plate RGBA bytes on the grid; frame alpha = person, plate alpha = how well known
 * @param out Float32Array(w * h * 4), the light per cell; changed in place, a little each call
 * @returns {general: [r, g, b], changed: share of empty cells that don't fit the plate at all}
 */
export function measureLight(frame, plate, w, h, out, speed = 0.4) {
  const n = w * h;
  const values = new Float32Array(n * 3);
  const weights = new Float32Array(n);
  const ratios = [[], [], []];
  const usable = [];
  for (let i = 0; i < n; i++) {
    if (frame[i * 4 + 3] > 10 || plate[i * 4 + 3] < 250) continue;
    usable.push(i);
    for (let c = 0; c < 3; c++) {
      const a = frame[i * 4 + c];
      const b = plate[i * 4 + c];
      if (a > 20 && a < 245 && b > 20 && b < 245) ratios[c].push(a / b);
    }
  }
  if (usable.length < 40) return null;
  const general = ratios.map((r) => (r.length > 20 ? Math.min(2.2, Math.max(0.4, middle(r))) : 1));
  let odd = 0;
  for (const i of usable) {
    let off = 0;
    let brightest = 0;
    let fits = true;
    for (let c = 0; c < 3; c++) {
      const a = frame[i * 4 + c];
      const b = plate[i * 4 + c];
      // The added 6 keeps very dark cells, which are mostly noise, near the general light.
      const r = (a + 6 * general[c]) / (b + 6);
      values[i * 3 + c] = r;
      if (r > general[c] * LIMIT || r < general[c] / LIMIT) fits = false;
      off = Math.max(off, Math.abs(a - b * general[c]));
      brightest = Math.max(brightest, b);
    }
    if (off > 34) odd++;
    if (fits) weights[i] = Math.min(1, 0.15 + brightest / 90);
  }
  spread(values, weights, w, h);
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) out[i * 4 + c] += ((values[i * 3 + c] || general[c]) - out[i * 4 + c]) * speed;
    out[i * 4 + 3] = 1;
  }
  return { general, changed: odd / usable.length };
}

/**
 * Whether what the model takes for a person looks exactly as it did `before`: people always move a
 * little, posters and flower pots don't. A grainy camera changes everywhere all the time, so the
 * measure is how much the rest of the picture changes.
 */
export function isStill(frame, before) {
  const covered = [];
  const rest = [];
  for (let i = 0; i < frame.length; i += 4) {
    let off = 0;
    for (let c = 0; c < 3; c++) off = Math.max(off, Math.abs(frame[i + c] - before[i + c]));
    (frame[i + 3] > 110 || before[i + 3] > 110 ? covered : rest).push(off);
  }
  if (!covered.length || rest.length < 200) return false;
  rest.sort((a, b) => a - b);
  // Not more than a grainy camera's worth: when the whole picture moves, nothing can be said.
  const usual = Math.min(16, Math.max(5, rest[Math.floor(rest.length * 0.97)] * 1.3));
  return covered.filter((off) => off > usual).length <= covered.length * 0.06;
}
