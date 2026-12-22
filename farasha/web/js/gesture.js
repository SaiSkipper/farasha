// Reads hand landmarks and answers one question: did someone just make the move, twice?
// Pure logic, no camera and no page, so the tests can drive it with made-up hands.

// A "beat" is one quick close-and-open of the hand. Three kinds count:
//   tap   the thumb touches the first or middle finger (a pinch, or a finger snap)
//   fist  the open hand closes
//   clap  two hands meet
export const KINDS = ["tap", "fist", "clap"];

// In palm lengths. Quick moves blur, and the model then sees them as a little less closed than they
// were, so CLOSE is generous; DROP asks for a real change from how open this hand was just before.
const CLOSE = { tap: 0.46, fist: 0.55, clap: 1.05 };
const OPEN = { tap: 0.6, fist: 0.75, clap: 1.7 };
const DROP = 0.6;

export const TIMING = {
  minGap: 0.12, // two beats closer than this are one shaky beat
  maxGap: 1.1, // slower than this and the second beat starts a new pair
  maxHold: 0.6, // a hand that stays closed is holding something, not making the move
  rest: 1.3, // after the move, ignore hands for this long
  lost: 0.35, // forget a hand that has been out of sight for this long
};

const dist = (a, b, aspect) => Math.hypot((a.x - b.x) * aspect, a.y - b.y, ((a.z ?? 0) - (b.z ?? 0)) * aspect);

/** Size of a palm in frame heights: the ruler every other distance is measured with. */
export function palmSize(hand, aspect) {
  return Math.max(dist(hand[0], hand[9], aspect), dist(hand[5], hand[17], aspect) * 1.2, 1e-4);
}

export function palmCenter(hand) {
  const at = (k) => (hand[0][k] + hand[5][k] + hand[17][k]) / 3;
  return { x: at("x"), y: at("y"), z: 0 };
}

/** How open the hand is for each one-handed kind: small means closed. */
export function openness(hand, aspect) {
  const size = palmSize(hand, aspect);
  const tap = Math.min(dist(hand[4], hand[8], aspect), dist(hand[4], hand[12], aspect)) / size;
  // Fingertips against the middle of the palm; the thumb is left out because it closes last.
  const palm = palmCenter(hand);
  const fist = [8, 12, 16, 20].reduce((sum, i) => sum + dist({ ...hand[i], z: 0 }, palm, aspect), 0) / 4 / size;
  return { tap, fist };
}

class Beat {
  constructor(kind) {
    this.kind = kind;
    this.reset();
  }
  reset() {
    this.closedAt = null;
    this.armed = false; // has to be seen open before a close counts
    this.peak = 0; // how open it was before closing
  }
  /** Returns true at the moment a close-and-open finishes. */
  update(value, t) {
    if (value > OPEN[this.kind]) {
      const beat = this.closedAt !== null && t - this.closedAt <= TIMING.maxHold;
      this.closedAt = null;
      this.armed = true;
      this.peak = beat ? value : Math.max(value, this.peak * 0.97);
      return beat;
    }
    if (value < Math.min(CLOSE[this.kind], this.peak * DROP) && this.armed && this.closedAt === null) this.closedAt = t;
    if (this.closedAt !== null && t - this.closedAt > TIMING.maxHold) {
      this.closedAt = null;
      this.armed = false;
    }
    return false;
  }
}

export class DoubleMove {
  /** `kinds`: which moves count. */
  constructor(kinds = KINDS) {
    this.kinds = new Set(kinds);
    this.reset();
  }

  reset() {
    this.tracks = []; // one per visible hand
    this.clap = new Beat("clap");
    this.clapSeen = { first: null, at: { x: 0.5, y: 0.5 }, near: Infinity, t: -Infinity };
    this.quietUntil = -Infinity;
  }

  setKinds(kinds) {
    this.kinds = new Set(kinds);
    this.tracks = [];
    this.clap.reset();
    this.clapSeen.first = null;
  }

  /**
   * @param hands  array of 21-point hands, coordinates 0..1 in the frame
   * @param t      seconds
   * @param aspect frame width / height
   * @returns null, or {count: 1 | 2, kind, at: {x, y}}; count 2 is the finished move
   */
  update(hands, t, aspect = 16 / 9) {
    this.#follow(hands, t, aspect);
    if (t < this.quietUntil) return null;
    let event = null;
    for (const track of this.tracks) {
      if (track.seen !== t) continue;
      const open = openness(track.hand, aspect);
      const { tap } = track.beats;
      if (tap.closedAt === null) track.curled = false;
      if (open.fist < OPEN.fist) track.curled = true;
      for (const kind of ["fist", "tap"]) {
        const curled = track.curled;
        const done = track.beats[kind].update(open[kind], t);
        if (!done || !this.kinds.has(kind)) continue;
        if (kind === "tap" && curled) continue; // the thumb also meets the fingers in a fist
        event = this.#count(track, kind, t, track.center, event);
      }
    }
    if (this.kinds.has("clap")) event = this.#watchClap(hands, t, aspect) ?? event;
    if (event?.count === 2) {
      this.quietUntil = t + TIMING.rest;
      this.tracks = [];
      this.clap.reset();
      this.clapSeen.first = null;
    }
    return event;
  }

  #count(holder, kind, t, at, already) {
    if (already?.count === 2) return already;
    const gap = holder.first === null ? Infinity : t - holder.first;
    if (gap < TIMING.minGap) return already;
    if (gap <= TIMING.maxGap) return { count: 2, kind, at };
    holder.first = t;
    return { count: 1, kind, at };
  }

  /** Matches the hands of this frame to the hands of the last one, nearest first. */
  #follow(hands, t, aspect) {
    this.tracks = this.tracks.filter((k) => t - k.seen < TIMING.lost);
    const free = new Set(this.tracks);
    for (const hand of hands) {
      const center = palmCenter(hand);
      let best = null;
      let bestD = 0.28;
      for (const track of free) {
        const d = dist(track.center, center, aspect);
        if (d < bestD) [best, bestD] = [track, d];
      }
      if (best) free.delete(best);
      else {
        best = { beats: { tap: new Beat("tap"), fist: new Beat("fist") }, first: null };
        this.tracks.push(best);
      }
      Object.assign(best, { hand, center, seen: t });
    }
  }

  #watchClap(hands, t, aspect) {
    const seen = this.clapSeen;
    let value;
    if (hands.length >= 2) {
      const [a, b] = hands.map(palmCenter);
      const size = (palmSize(hands[0], aspect) + palmSize(hands[1], aspect)) / 2;
      value = dist(a, b, aspect) / size;
      Object.assign(seen, { closing: value < seen.near - 0.1, near: value, t, at: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } });
    } else if (hands.length === 1 && t - seen.t < TIMING.lost && (seen.near < 2.4 || (seen.closing && seen.near < 3.6))) {
      value = 0; // pressed together, the two hands are often seen as one
    } else return null;
    return this.clap.update(value, t) ? this.#count(seen, "clap", t, seen.at, null) : null;
  }
}
