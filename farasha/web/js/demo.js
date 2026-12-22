// A drawn person in a drawn room, for trying the app without a camera. It hands out the same three
// things the camera path does: a picture, a person mask and hand points.

const W = 1280;
const H = 720;
const make = () => Object.assign(document.createElement("canvas"), { width: W, height: H });
const mix = (a, b, k) => a + (b - a) * k;
const ease = (k) => ((k = Math.min(1, Math.max(0, k))), k * k * (3 - 2 * k));

function drawRoom(c) {
  const wall = c.createLinearGradient(0, 0, W, H);
  wall.addColorStop(0, "#d8d2c4");
  wall.addColorStop(1, "#b3ab9b");
  c.fillStyle = wall;
  c.fillRect(0, 0, W, H);
  // window with evening light
  c.fillStyle = "#f3efe6";
  c.fillRect(86, 70, 300, 350);
  const sky = c.createLinearGradient(0, 84, 0, 406);
  sky.addColorStop(0, "#6f9fc4");
  sky.addColorStop(0.65, "#f0c79a");
  sky.addColorStop(1, "#e79a70");
  c.fillStyle = sky;
  c.fillRect(100, 84, 272, 322);
  c.fillStyle = "#5b6f63";
  c.beginPath();
  c.moveTo(100, 406);
  c.lineTo(100, 340);
  c.quadraticCurveTo(170, 300, 235, 345);
  c.quadraticCurveTo(300, 310, 372, 352);
  c.lineTo(372, 406);
  c.fill();
  c.fillStyle = "#f3efe6";
  c.fillRect(230, 84, 12, 322);
  c.fillRect(100, 238, 272, 10);
  c.fillStyle = "#e6dfd0";
  c.fillRect(70, 416, 332, 16);
  // light on the wall
  c.save();
  c.globalAlpha = 0.16;
  c.fillStyle = "#ffd9a0";
  c.beginPath();
  c.moveTo(520, 120);
  c.lineTo(760, 160);
  c.lineTo(800, 520);
  c.lineTo(560, 480);
  c.fill();
  c.restore();
  // shelf and books
  c.fillStyle = "#7b5b3e";
  c.fillRect(890, 210, 310, 14);
  let x = 905;
  for (const [w, h, col] of [[24, 92, "#31556b"], [18, 80, "#a8452f"], [30, 98, "#c9a23a"], [20, 84, "#42604a"], [26, 90, "#6b3b57"], [16, 74, "#d9cdb8"]]) {
    c.fillStyle = col;
    c.fillRect(x, 210 - h, w, h);
    c.fillStyle = "#ffffff30";
    c.fillRect(x + 4, 210 - h + 12, w - 8, 4);
    x += w + 3;
  }
  c.fillStyle = "#c9683e";
  c.fillRect(1118, 168, 46, 42);
  c.strokeStyle = "#456b4c";
  c.lineWidth = 7;
  c.lineCap = "round";
  for (const [dx, dy] of [[-34, -50], [-14, -74], [10, -80], [32, -56], [46, -26]]) {
    c.beginPath();
    c.moveTo(1141, 168);
    c.quadraticCurveTo(1141 + dx * 0.3, 168 + dy * 0.8, 1141 + dx, 168 + dy);
    c.stroke();
  }
  // sideboard
  c.fillStyle = "#6e4f37";
  c.fillRect(0, 600, W, 120);
  c.fillStyle = "#7d5b41";
  c.fillRect(0, 600, W, 12);
  c.fillStyle = "#2f4a57";
  c.beginPath();
  c.ellipse(1050, 560, 44, 48, 0, 0, 7);
  c.fill();
  c.fillStyle = "#f4dfae";
  c.beginPath();
  c.moveTo(1000, 520);
  c.lineTo(1100, 520);
  c.lineTo(1076, 430);
  c.lineTo(1024, 430);
  c.fill();
}

// A hand as 21 points: palm at the origin, fingers up, one unit = the palm's length.
// `sign` 0..1 turns the open hand into a peace sign.
function handPoints(sign) {
  const p = [[0, 0.55]];
  const thumb = [[-0.32, 0.3], [-0.56, 0.02], [-0.66, -0.24], [-0.72, -0.5]];
  const folded = [[-0.32, 0.3], [-0.42, 0.02], [-0.2, -0.12], [0.04, -0.14]];
  for (let i = 0; i < 4; i++) p.push([mix(thumb[i][0], folded[i][0], sign), mix(thumb[i][1], folded[i][1], sign)]);
  const base = [[-0.28, -0.42], [-0.06, -0.48], [0.14, -0.43], [0.31, -0.32]];
  const length = [0.92, 1.0, 0.9, 0.7];
  const lean = [-0.16, -0.03, 0.1, 0.26];
  for (let f = 0; f < 4; f++) {
    const angle = lean[f] + [-0.14, 0.2, 0, 0][f] * sign;
    const open = [0, 0.45, 0.75, 1].map((k) => [base[f][0] + Math.sin(angle) * length[f] * k, base[f][1] - Math.cos(angle) * length[f] * k]);
    const bent = [0, -0.24, -0.06, 0.2].map((down) => [base[f][0] * 0.96, base[f][1] + down]);
    const fold = f > 1 ? sign : 0;
    for (let i = 0; i < 4; i++) p.push([mix(open[i][0], bent[i][0], fold), mix(open[i][1], bent[i][1], fold)]);
  }
  return p;
}

const BONES = [[0, 1, 2, 3, 4], [0, 5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16], [0, 17, 18, 19, 20]];

export class Demo {
  constructor() {
    this.width = W;
    this.height = H;
    this.room = make();
    drawRoom(this.room.getContext("2d"));
    this.image = make();
    this.mask = make();
    this.person = make();
    this.t = 0;
    this.moves = [6.4, 13.2, 19.6]; // when the figure shows the sign, in a loop of 20 s
  }

  #draw(c, t, x, sign, raise) {
    const sway = Math.sin(t * 1.1) * 5;
    c.clearRect(0, 0, W, H);
    c.save();
    c.translate(x + sway, 0);
    c.lineCap = "round";
    c.lineJoin = "round";
    // body
    const knit = c.createLinearGradient(-170, 0, 190, 0);
    knit.addColorStop(0, "#1f4d63");
    knit.addColorStop(0.5, "#2f6f87");
    knit.addColorStop(1, "#1b4356");
    c.fillStyle = knit;
    c.beginPath();
    c.moveTo(-190, 730);
    c.bezierCurveTo(-190, 500, -150, 432, -62, 404);
    c.lineTo(62, 404);
    c.bezierCurveTo(150, 432, 190, 500, 190, 730);
    c.fill();
    c.strokeStyle = "#ffffff14";
    c.lineWidth = 3;
    for (let y = 450; y < 730; y += 18) {
      c.beginPath();
      c.moveTo(-176, y + 14);
      c.quadraticCurveTo(0, y + 34, 176, y + 14);
      c.stroke();
    }
    // neck, head
    c.fillStyle = "#c98f6b";
    c.fillRect(-38, 340, 76, 76);
    c.fillStyle = "#e6ddc9";
    c.beginPath();
    c.ellipse(0, 408, 66, 20, 0, 0, 7);
    c.fill();
    c.fillStyle = "#d9a07b";
    c.beginPath();
    c.ellipse(0, 262, 82, 104, 0, 0, 7);
    c.fill();
    c.fillStyle = "#cf9470";
    for (const s of [-1, 1]) {
      c.beginPath();
      c.ellipse(s * 83, 270, 13, 22, 0, 0, 7);
      c.fill();
    }
    c.fillStyle = "#2a1d18";
    c.beginPath();
    c.moveTo(-88, 262);
    c.bezierCurveTo(-106, 130, -40, 122, 10, 128);
    c.bezierCurveTo(84, 124, 104, 180, 88, 262);
    c.bezierCurveTo(80, 214, 50, 196, 14, 204);
    c.bezierCurveTo(-30, 212, -66, 206, -88, 262);
    c.fill();
    const blink = Math.sin(t * 0.9) > 0.985 ? 0.1 : 1;
    c.fillStyle = "#2a1d18";
    for (const s of [-1, 1]) {
      c.beginPath();
      c.ellipse(s * 31, 264, 7, 9 * blink, 0, 0, 7);
      c.fill();
      c.lineWidth = 6;
      c.strokeStyle = "#2a1d18";
      c.beginPath();
      c.moveTo(s * 44, 238);
      c.quadraticCurveTo(s * 32, 230, s * 18, 236);
      c.stroke();
    }
    c.strokeStyle = "#b67a58";
    c.lineWidth = 5;
    c.beginPath();
    c.moveTo(2, 272);
    c.quadraticCurveTo(12, 296, -2, 298);
    c.stroke();
    c.strokeStyle = "#8d4a3a";
    c.beginPath();
    c.moveTo(-24, 322);
    c.quadraticCurveTo(0, 338, 26, 320);
    c.stroke();
    // the raised arm
    const hx = mix(210, 252, raise);
    const hy = mix(760, 330, raise) + Math.sin(t * 1.7) * 4;
    c.strokeStyle = "#1b4356";
    c.lineWidth = 86;
    c.beginPath();
    c.moveTo(136, 500);
    c.quadraticCurveTo(262, mix(640, 660, raise), hx + 14, hy + 110);
    c.stroke();
    c.strokeStyle = "#275f75";
    c.lineWidth = 68;
    c.stroke();
    const size = 74;
    const pts = handPoints(sign).map(([px, py]) => [hx + px * size, hy + py * size]);
    c.strokeStyle = "#cf9470";
    c.fillStyle = "#d9a07b";
    c.lineWidth = 46;
    c.beginPath();
    c.moveTo(hx + 8, hy + 86);
    c.lineTo(hx, hy + 40);
    c.stroke();
    c.beginPath();
    for (const i of [0, 1, 5, 9, 13, 17]) c.lineTo(...pts[i]);
    c.closePath();
    c.lineWidth = 26;
    c.strokeStyle = "#d9a07b";
    c.fill();
    c.stroke();
    for (const bone of BONES.slice().reverse()) {
      for (const [w, col] of [[25, "#bf8461"], [21, "#d9a07b"]]) {
        c.lineWidth = w;
        c.strokeStyle = col;
        c.beginPath();
        for (const i of bone.slice(bone[0] === 0 ? 1 : 0)) c.lineTo(...pts[i]);
        c.stroke();
      }
    }
    c.restore();
    return pts.map(([px, py]) => ({ x: (px + x + sway) / W, y: py / H, z: 0 }));
  }

  /** Moves the scene on and returns {image, mask, hands}. */
  next(dt) {
    this.t += dt;
    const t = this.t;
    const enter = ease((t - 2.4) / 1.6);
    const x = mix(W + 420, 610, enter);
    const loop = t < 26 ? t : 6 + ((t - 6) % 20);
    let sign = 0;
    for (const m of this.moves) sign = Math.max(sign, Math.min(1, (loop - m) / 0.2, (m + 1.3 - loop) / 0.2));
    const raise = ease((t - 4.2) / 0.9);
    const pc = this.person.getContext("2d");
    const hand = this.#draw(pc, t, x, ease(sign), raise);
    const c = this.image.getContext("2d");
    c.drawImage(this.room, 0, 0);
    c.drawImage(this.person, 0, 0);
    const m = this.mask.getContext("2d");
    m.globalCompositeOperation = "source-over";
    m.clearRect(0, 0, W, H);
    m.drawImage(this.person, 0, 0);
    m.globalCompositeOperation = "source-in";
    m.fillStyle = "#fff";
    m.fillRect(0, 0, W, H);
    return { image: this.image, mask: this.mask, hands: enter > 0.98 && raise > 0.6 ? [hand] : [] };
  }
}
