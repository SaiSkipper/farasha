// Photos and clips of the show, saved as ordinary downloads. The buttons on screen are not in them.

const TYPES = ["video/mp4;codecs=avc1.640028,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm"];

const stamp = () => {
  const d = new Date();
  const two = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}.${two(d.getMinutes())}.${two(d.getSeconds())}`;
};

export function save(blob, extension) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `Farasha ${stamp()}.${extension}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

export class Recorder {
  constructor(canvas, sound) {
    Object.assign(this, { canvas, sound, active: null });
  }

  static get possible() {
    return typeof MediaRecorder !== "undefined" && TYPES.some((t) => MediaRecorder.isTypeSupported(t));
  }

  start() {
    const type = TYPES.find((t) => MediaRecorder.isTypeSupported(t));
    const stream = this.canvas.captureStream(60);
    for (const track of this.sound.stream()?.getAudioTracks() ?? []) stream.addTrack(track);
    const parts = [];
    const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 14_000_000 });
    rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
    this.done = new Promise((ok) => {
      rec.onstop = () => {
        stream.getVideoTracks().forEach((t) => t.stop());
        const blob = new Blob(parts, { type: type.split(";")[0] });
        if (blob.size) save(blob, type.startsWith("video/mp4") ? "mp4" : "webm");
        ok(blob);
      };
    });
    rec.start(1000);
    this.active = { rec, since: performance.now() };
  }

  async stop() {
    this.active?.rec.stop();
    this.active = null;
    return this.done;
  }
}
