// All sounds are made on the spot, except the user's own vanish.mp3, which plays in place of the bells.

const SCALE = [523.25, 587.33, 698.46, 783.99, 932.33, 1046.5, 1174.66, 1396.91, 1567.98];

// SteelSeries Sonar passes what is played into this device on to programs, together with the voice.
const VIRTUAL = /^SteelSeries Sonar - Microphone/;

export class Sound {
  constructor() {
    this.on = true;
  }

  start() {
    if (this.ctx) return this.ctx.resume();
    const ctx = (this.ctx = new AudioContext());
    this.out = ctx.createGain();
    this.out.gain.value = this.on ? 0.8 : 0;
    this.out.connect(ctx.destination);
    this.shared = ctx.createGain(); // the sounds of vanishing and coming back, which friends may hear too
    this.shared.connect(this.out);
    // A short echo gives the bells a room to ring in.
    const echo = ctx.createDelay(1);
    echo.delayTime.value = 0.23;
    const again = ctx.createGain();
    again.gain.value = 0.36;
    const soft = ctx.createBiquadFilter();
    soft.type = "lowpass";
    soft.frequency.value = 2600;
    echo.connect(soft).connect(again).connect(echo);
    again.connect(this.out);
    this.send = echo;
    const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.noise = noise;
    this.#load();
  }

  async #load() {
    try {
      const answer = await fetch("vanish.mp3");
      if (answer.status === 200) this.own = await this.ctx.decodeAudioData(await answer.arrayBuffer());
    } catch (e) {
      console.warn("vanish.mp3 cannot be played", e);
    }
  }

  set(on) {
    this.on = on;
    if (!this.ctx) return;
    this.out.gain.setTargetAtTime(on ? 0.8 : 0, this.ctx.currentTime, 0.03);
    this.friends?.level.gain.setTargetAtTime(on ? 0.4 : 0, this.ctx.currentTime, 0.03);
  }

  /**
   * Plays the shared sounds into a virtual microphone as well, where Windows mixes them with the voice.
   * Browsers name the devices only to a page that may use the microphone, so that is asked first; the
   * microphone is let go at once and nothing is taken from it. Returns whether such a device was found.
   */
  async share(on) {
    this.sharing = on;
    if (!on) {
      this.friends?.player.pause();
      this.friends?.level.disconnect();
      this.friends = null;
      return true;
    }
    this.start();
    if (this.friends) return true;
    const device = async () => (await navigator.mediaDevices.enumerateDevices()).find((d) => d.kind === "audiooutput" && VIRTUAL.test(d.label));
    let found = await device();
    if (!found) {
      (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop());
      found = await device();
    }
    if (!found) return false;
    if (!this.sharing || this.friends) return true; // changed while the browser was asking
    const level = this.ctx.createGain();
    level.gain.value = this.on ? 0.4 : 0;
    const way = this.ctx.createMediaStreamDestination();
    this.shared.connect(level).connect(way);
    const player = new Audio();
    this.friends = { level, player };
    try {
      await player.setSinkId(found.deviceId);
      player.srcObject = way.stream;
      await player.play();
    } catch (e) {
      if (!this.sharing) return true;
      this.share(false);
      throw e;
    }
    return true;
  }

  /** The sound as a stream, for recordings. */
  stream() {
    if (!this.ctx) return null;
    this.tap ??= this.ctx.createMediaStreamDestination();
    this.out.connect(this.tap);
    return this.tap.stream;
  }

  #bell(freq, wait, volume = 0.12, length = 1.6, to = this.shared) {
    const { ctx } = this;
    const t = ctx.currentTime + wait;
    for (const [k, v, l] of [[1, 1, 1], [2.76, 0.32, 0.45], [5.4, 0.12, 0.2]]) {
      const o = ctx.createOscillator();
      o.frequency.value = freq * k;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(volume * v, t + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, t + length * l);
      o.connect(g);
      g.connect(to);
      g.connect(this.send);
      o.start(t);
      o.stop(t + length * l + 0.05);
    }
  }

  /** Many small wings: noise that beats at a wing's pace, several of them slightly apart. */
  #wings(length, volume, rising) {
    const { ctx } = this;
    const t = ctx.currentTime;
    for (let i = 0; i < 7; i++) {
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      src.loop = true;
      const band = ctx.createBiquadFilter();
      band.type = "bandpass";
      band.frequency.value = 420 + i * 260 + Math.random() * 120;
      band.Q.value = 1.1;
      const beat = ctx.createGain();
      beat.gain.value = 0.5;
      const lfo = ctx.createOscillator();
      lfo.frequency.setValueAtTime(11 + Math.random() * 8, t);
      lfo.frequency.linearRampToValueAtTime(8 + Math.random() * 5, t + length);
      const depth = ctx.createGain();
      depth.gain.value = 0.5;
      lfo.connect(depth).connect(beat.gain);
      const swell = ctx.createGain();
      const wait = i * 0.05;
      swell.gain.setValueAtTime(0, t);
      swell.gain.linearRampToValueAtTime(volume / 7, t + wait + (rising ? length * 0.7 : length * 0.22));
      swell.gain.linearRampToValueAtTime(0, t + length);
      const pan = ctx.createStereoPanner();
      pan.pan.setValueAtTime((i / 6) * 0.8 - 0.4, t);
      pan.pan.linearRampToValueAtTime((i / 6) * 2 - 1, t + length);
      src.connect(band).connect(beat).connect(swell).connect(pan).connect(this.shared);
      for (const n of [src, lfo]) {
        n.start(t, n === src ? Math.random() : undefined);
        n.stop(t + length + 0.1);
      }
    }
  }

  #playOwn() {
    const src = this.ctx.createBufferSource();
    src.buffer = this.own;
    const g = this.ctx.createGain();
    g.gain.value = 0.8;
    src.connect(g).connect(this.shared);
    src.start();
  }

  beat() {
    if (this.ctx) this.#bell(SCALE[5], 0, 0.07, 0.5, this.out);
  }
  leave() {
    if (!this.ctx) return;
    this.#wings(4.2, this.own ? 0.6 : 1.5, false);
    if (this.own) return this.#playOwn();
    [0, 2, 3, 5, 7, 8].forEach((n, i) => this.#bell(SCALE[n], i * 0.12, 0.1, 2));
  }
  back() {
    if (!this.ctx) return;
    this.#wings(2.5, this.own ? 0.5 : 1.3, true);
    if (this.own) return this.#playOwn();
    [8, 7, 5, 3, 2, 0].forEach((n, i) => this.#bell(SCALE[n], 0.7 + i * 0.22, 0.09, 1.8));
  }
  ready() {
    if (!this.ctx) return;
    [0, 3, 5].forEach((n, i) => this.#bell(SCALE[n], i * 0.16, 0.16, 2.2, this.out));
  }
}
