// Runs the two MediaPipe models on the camera picture: one finds the person, one finds the hands.
// Both ship with the app; nothing is fetched from anywhere else.

const script = (src) =>
  new Promise((ok, no) => {
    const s = document.createElement("script");
    s.src = src;
    s.crossOrigin = "anonymous";
    s.onload = ok;
    s.onerror = () => no(new Error(`could not load ${src}`));
    document.head.append(s);
  });

export class Vision {
  async load() {
    const at = (folder) => (file) => new URL(`../vendor/${folder}/${file}`, import.meta.url).href;
    await script(at("person")("selfie_segmentation.js"));
    await script(at("hands")("hands.js"));
    this.person = new window.SelfieSegmentation({ locateFile: at("person") });
    this.person.setOptions({ modelSelection: 0, selfieMode: false });
    this.person.onResults((r) => this.onPerson?.(r));
    this.handModel = new window.Hands({ locateFile: at("hands") });
    this.handModel.setOptions({ maxNumHands: 2, modelComplexity: 1, minDetectionConfidence: 0.55, minTrackingConfidence: 0.5, selfieMode: false });
    this.handModel.onResults((r) => (this.found = r.multiHandLandmarks ?? []));
    // One after the other: started together, the two trip over each other's setup.
    const blank = Object.assign(document.createElement("canvas"), { width: 320, height: 180 });
    blank.getContext("2d").fillRect(0, 0, 320, 180);
    await this.person.initialize();
    await this.handModel.initialize();
    await this.person.send({ image: blank });
    await this.handModel.send({ image: blank });
  }

  /** Finds the person (reported through onPerson, with the matching picture) and then the hands. */
  look(video) {
    this.busy = this.#look(video);
    return this.busy;
  }

  /** Waits for a picture that is still being worked on. */
  async idle() {
    await this.busy?.catch(() => {});
  }

  async #look(video) {
    this.found = [];
    await this.person.send({ image: video });
    await this.handModel.send({ image: video });
    return this.found;
  }
}
