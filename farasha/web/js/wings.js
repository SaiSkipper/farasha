// Draws the butterflies' wings. Each picture is one side of a butterfly: the hinge is the left
// edge, the head is up. The renderer mirrors it for the other side.

export const SIZE = 512;

export const SPECIES = {
  azure: { inner: "#0a2f8c", mid: "#1f7bf2", outer: "#8fdcff", edge: "#070b1a", border: 0.15, vein: 0.35, dots: "#f3f8ff", sheen: 1 },
  ember: { inner: "#b83a06", mid: "#f27a13", outer: "#ffb648", edge: "#150a07", border: 0.13, vein: 1, dots: "#fff6e6", sheen: 0 },
  sulphur: { inner: "#ffe98f", mid: "#ffd335", outer: "#ffc21a", edge: "#191406", border: 0.1, vein: 0.45, dots: "#8fc6ff", stripes: true, tail: true, sheen: 0 },
  chalk: { inner: "#ffffff", mid: "#fbfcf6", outer: "#eef2e6", edge: "#4f5a63", border: 0.035, vein: 0.16, tip: true, spots: true, sheen: 0.15 },
  orchid: { inner: "#4a1467", mid: "#c23fa4", outer: "#ff9fc9", edge: "#22092c", border: 0.12, vein: 0.4, dots: "#ffe9c9", eye: true, sheen: 0.55 },
  jade: { inner: "#083a33", mid: "#1fb98a", outer: "#a7f5c4", edge: "#04130f", border: 0.17, vein: 0.95, dots: "#c9ffe0", sheen: 0.5 },
};
export const NAMES = Object.keys(SPECIES);
export const BODY_LAYER = NAMES.length;

const FORE = (c) => {
  c.beginPath();
  c.moveTo(0, 0.4);
  c.bezierCurveTo(0.18, 0.27, 0.52, 0.07, 0.86, 0.055);
  c.bezierCurveTo(0.97, 0.05, 0.985, 0.12, 0.95, 0.2);
  c.bezierCurveTo(0.9, 0.31, 0.87, 0.4, 0.8, 0.515);
  c.bezierCurveTo(0.74, 0.585, 0.6, 0.56, 0.44, 0.535);
  c.bezierCurveTo(0.25, 0.51, 0.1, 0.5, 0, 0.47);
  c.closePath();
};
const HIND = (tail) => (c) => {
  c.beginPath();
  c.moveTo(0, 0.44);
  c.bezierCurveTo(0.2, 0.43, 0.5, 0.45, 0.68, 0.53);
  c.bezierCurveTo(0.8, 0.6, 0.78, 0.72, 0.68, 0.8);
  if (tail) {
    c.bezierCurveTo(0.62, 0.84, 0.6, 0.86, 0.61, 0.92);
    c.bezierCurveTo(0.62, 0.985, 0.55, 0.995, 0.54, 0.93);
    c.bezierCurveTo(0.53, 0.88, 0.5, 0.87, 0.44, 0.875);
  } else c.bezierCurveTo(0.6, 0.87, 0.52, 0.89, 0.44, 0.885);
  c.bezierCurveTo(0.28, 0.89, 0.12, 0.78, 0, 0.6);
  c.closePath();
};
// Where the veins of each wing end, going round the outer edge.
const FORE_ENDS = [[0.9, 0.06], [0.96, 0.17], [0.91, 0.28], [0.88, 0.38], [0.82, 0.48], [0.66, 0.565]];
const HIND_ENDS = [[0.72, 0.55], [0.77, 0.65], [0.7, 0.79], [0.56, 0.88], [0.4, 0.885], [0.2, 0.8]];

let seed = 7;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

function wing(c, make, path, root, cell, ends, s, hind) {
  c.save();
  path(c);
  c.clip();

  const g = c.createRadialGradient(0, 0.46, 0.02, 0, 0.46, hind ? 0.85 : 1.02);
  g.addColorStop(0, s.inner);
  g.addColorStop(0.45, s.mid);
  g.addColorStop(1, s.outer);
  c.fillStyle = g;
  c.fillRect(0, 0, 1, 1);

  // Soft strokes between the veins, the way the scales lie.
  c.lineCap = "round";
  for (let i = 0; i < 240; i++) {
    const e = ends[(rand() * ends.length) | 0];
    const k = 0.25 + rand() * 0.75;
    const x = root[0] + (e[0] - root[0]) * k + (rand() - 0.5) * 0.12;
    const y = root[1] + (e[1] - root[1]) * k + (rand() - 0.5) * 0.12;
    c.globalAlpha = 0.05 + rand() * 0.07;
    c.strokeStyle = rand() < 0.5 ? s.outer : s.inner;
    c.lineWidth = 0.004 + rand() * 0.008;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + (e[0] - root[0]) * 0.09, y + (e[1] - root[1]) * 0.09);
    c.stroke();
  }
  c.globalAlpha = 1;

  if (s.stripes && !hind) {
    c.strokeStyle = s.edge;
    for (const [x, w, l] of [[0.2, 0.03, 0.26], [0.36, 0.035, 0.24], [0.52, 0.034, 0.2], [0.68, 0.03, 0.17]]) {
      c.lineWidth = w;
      c.beginPath();
      c.moveTo(x, 0);
      c.quadraticCurveTo(x + 0.03, 0.25, x - 0.02, 0.13 + l + (0.68 - x) * 0.25);
      c.stroke();
    }
  }

  // Veins: from the root to a cell, and from the cell out to the edge.
  c.strokeStyle = s.edge;
  c.globalAlpha = s.vein;
  c.lineWidth = 0.007 + 0.008 * s.vein;
  for (const [i, e] of ends.entries()) {
    const from = cell[i % cell.length];
    c.beginPath();
    c.moveTo(root[0], root[1]);
    c.lineTo(from[0], from[1]);
    c.quadraticCurveTo((from[0] + e[0]) / 2, (from[1] + e[1]) / 2 - (hind ? -0.015 : 0.02), e[0], e[1]);
    c.stroke();
  }
  c.beginPath();
  c.moveTo(...cell[0]);
  for (const p of cell.slice(1)) c.lineTo(...p);
  c.stroke();
  c.globalAlpha = 1;

  // The dark border grows inward from the outer edge and fades out toward the body, so it is
  // painted on its own sheet first.
  const sheet = make();
  const b = sheet.getContext("2d");
  b.scale(SIZE, SIZE);
  b.lineJoin = "round";
  b.strokeStyle = s.edge;
  for (let i = 0; i < 9; i++) {
    b.globalAlpha = i === 8 ? 1 : 0.16;
    b.lineWidth = s.border * (i === 8 ? 1 : 2.1 - i * 0.13);
    path(b);
    b.stroke();
  }
  b.globalAlpha = 1;
  b.globalCompositeOperation = "destination-in";
  const fade = b.createLinearGradient(hind ? 0.18 : 0.12, hind ? 0.55 : 0.46, hind ? 0.5 : 0.66, hind ? 0.74 : 0.3);
  fade.addColorStop(0, "#0000");
  fade.addColorStop(1, "#000f");
  b.fillStyle = fade;
  b.fillRect(0, 0, 1, 1);
  c.drawImage(sheet, 0, 0, 1, 1);
  c.strokeStyle = s.edge;
  c.lineWidth = 0.022;
  path(c);
  c.stroke();

  if (s.tip && !hind) {
    const t = c.createRadialGradient(0.95, 0.08, 0.02, 0.95, 0.08, 0.3);
    t.addColorStop(0, s.edge);
    t.addColorStop(0.6, s.edge + "b0");
    t.addColorStop(1, s.edge + "00");
    c.fillStyle = t;
    c.fillRect(0, 0, 1, 1);
  }
  if (s.spots) {
    c.fillStyle = s.edge;
    c.beginPath();
    if (hind) c.ellipse(0.5, 0.56, 0.022, 0.018, 0, 0, 7);
    else c.ellipse(0.58, 0.33, 0.034, 0.03, 0, 0, 7);
    c.fill();
  }

  if (s.dots) {
    c.fillStyle = s.dots;
    for (let i = 0; i < ends.length - 1; i++) {
      for (const [k, r] of [[0.945, 0.0125], [0.885, 0.0085]]) {
        for (const f of [0.3, 0.7]) {
          const x = ends[i][0] + (ends[i + 1][0] - ends[i][0]) * f;
          const y = ends[i][1] + (ends[i + 1][1] - ends[i][1]) * f;
          if (x < 0.42) continue;
          const cx = hind ? 0.3 : 0.25;
          const cy = hind ? 0.62 : 0.36;
          c.globalAlpha = 0.92;
          c.beginPath();
          c.arc(cx + (x - cx) * k, cy + (y - cy) * k, r * (0.8 + rand() * 0.5), 0, 7);
          c.fill();
        }
      }
    }
    c.globalAlpha = 1;
  }

  const eye = (x, y, r, a, b, d) => {
    for (const [k, col] of [[1.35, s.edge], [1, a], [0.72, b], [0.42, d], [0.16, "#ffffff"]]) {
      c.fillStyle = col;
      c.beginPath();
      c.arc(x - (k < 0.2 ? r * 0.18 : 0), y - (k < 0.2 ? r * 0.18 : 0), r * k, 0, 7);
      c.fill();
    }
  };
  if (s.eye && hind) eye(0.52, 0.69, 0.062, "#ffd98a", "#3a63d8", "#160720");
  if (s.eye && !hind) eye(0.66, 0.28, 0.045, "#ffd98a", "#ff6fa8", "#160720");
  if (s.tail && hind) {
    c.fillStyle = "#2f6fe0";
    for (const [x, y] of [[0.64, 0.7], [0.57, 0.78], [0.47, 0.82]]) {
      c.beginPath();
      c.ellipse(x, y, 0.032, 0.02, 2.3, 0, 7);
      c.fill();
    }
    c.fillStyle = "#e2431e";
    c.beginPath();
    c.ellipse(0.37, 0.835, 0.034, 0.022, 0.2, 0, 7);
    c.fill();
  }

  // The root of the wing is dusted with the body's dark hair.
  const h = c.createRadialGradient(0, 0.5, 0, 0, 0.5, 0.24);
  h.addColorStop(0, s.edge + "cc");
  h.addColorStop(1, s.edge + "00");
  c.fillStyle = h;
  c.fillRect(0, 0, 0.4, 1);
  c.restore();
}

function body(c) {
  c.strokeStyle = "#1a1411";
  c.lineWidth = 0.008;
  c.lineCap = "round";
  for (const s of [-1, 1]) {
    c.beginPath();
    c.moveTo(0.5 + s * 0.015, 0.3);
    c.quadraticCurveTo(0.5 + s * 0.05, 0.16, 0.5 + s * 0.17, 0.05);
    c.stroke();
    c.fillStyle = "#1a1411";
    c.beginPath();
    c.arc(0.5 + s * 0.172, 0.047, 0.014, 0, 7);
    c.fill();
  }
  const part = (y, rx, ry, light) => {
    const g = c.createLinearGradient(0.5 - rx, 0, 0.5 + rx, 0);
    g.addColorStop(0, "#120d0b");
    g.addColorStop(0.42, light);
    g.addColorStop(1, "#0d0908");
    c.fillStyle = g;
    c.beginPath();
    c.ellipse(0.5, y, rx, ry, 0, 0, 7);
    c.fill();
  };
  part(0.66, 0.03, 0.18, "#5b4a3f");
  part(0.44, 0.045, 0.1, "#7a6555");
  part(0.32, 0.034, 0.036, "#5b4a3f");
  c.strokeStyle = "#0d090866";
  c.lineWidth = 0.006;
  for (let y = 0.57; y < 0.82; y += 0.035) {
    c.beginPath();
    const half = 0.028 * Math.sqrt(1 - ((y - 0.66) / 0.18) ** 2);
    c.moveTo(0.5 - half, y);
    c.quadraticCurveTo(0.5, y + 0.01, 0.5 + half, y);
    c.stroke();
  }
  c.strokeStyle = "#a08a7655";
  for (let i = 0; i < 60; i++) {
    const a = rand() * 7;
    c.beginPath();
    c.moveTo(0.5 + Math.cos(a) * 0.02, 0.44 + Math.sin(a) * 0.06);
    c.lineTo(0.5 + Math.cos(a) * 0.05, 0.44 + Math.sin(a) * 0.105);
    c.stroke();
  }
}

/** One canvas per species, in the order of NAMES, and the body last. */
export function drawWings(make = () => Object.assign(document.createElement("canvas"), { width: SIZE, height: SIZE })) {
  seed = 7;
  const pictures = NAMES.map((name) => {
    const s = SPECIES[name];
    const canvas = make();
    const c = canvas.getContext("2d");
    c.scale(SIZE, SIZE);
    c.lineJoin = "round";
    wing(c, make, HIND(s.tail), [0, 0.5], [[0.3, 0.55], [0.36, 0.63], [0.36, 0.63], [0.3, 0.7], [0.26, 0.7], [0.12, 0.62]], HIND_ENDS, s, true);
    wing(c, make, FORE, [0, 0.43], [[0.46, 0.22], [0.5, 0.27], [0.5, 0.31], [0.48, 0.36], [0.42, 0.4], [0.2, 0.45]], FORE_ENDS, s, false);
    return canvas;
  });
  const b = make();
  const c = b.getContext("2d");
  c.scale(SIZE, SIZE);
  body(c);
  return [...pictures, b];
}
