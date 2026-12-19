/** A media element can have just one Web Audio source, including across StrictMode replay. */
export class PersonalAudio {
  readonly element: HTMLAudioElement;
  private context?: AudioContext;
  private playAttempt = 0;

  constructor(element: HTMLAudioElement) {
    this.element = element;
  }

  resume() {
    if (typeof AudioContext === 'undefined') return;
    if (!this.context) {
      const context = new AudioContext();
      context.createMediaElementSource(this.element).connect(context.destination);
      this.context = context;
    }
    return this.context.resume();
  }

  async attach(track: MediaStreamTrack, blocked: (value: boolean) => void) {
    const attempt = ++this.playAttempt;
    this.element.srcObject = new MediaStream([track]);
    try {
      await this.element.play();
      if (attempt === this.playAttempt) blocked(false);
    } catch {
      if (attempt === this.playAttempt) blocked(true);
    }
  }

  async toggle(blocked: boolean) {
    const attempt = ++this.playAttempt;
    const audio = this.element;
    if (blocked || audio.paused) {
      try {
        await this.resume();
        if (attempt !== this.playAttempt) return;
        await audio.play();
        if (attempt !== this.playAttempt) return;
        audio.muted = false;
      } catch {
        if (attempt === this.playAttempt) return { audioBlocked: true };
        return;
      }
    } else audio.muted = !audio.muted;
    return { muted: audio.muted, audioBlocked: false };
  }

  stop() {
    ++this.playAttempt;
    this.element.pause();
    this.element.srcObject = null;
  }

  suspend() {
    void this.context?.suspend();
  }
}
