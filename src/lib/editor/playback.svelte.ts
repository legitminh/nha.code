import type { Editor } from '@legitminh/nha.code.editor';
import { requestPlaybackSession } from '../audio/session';

/** Seconds of sound made ahead of time; more while the page is hidden, where timers are slow. */
const AHEAD = .35;
const AHEAD_HIDDEN = 2.5;
const PIECE = .1;

export type Spot = { measure: number; at: number };

/**
 * Plays the project: the engine makes the sound piece by piece, and this puts the pieces one
 * after another on the audio clock. Loads the samples a project needs first (see `samples`).
 */
export class ProjectPlayer {
  playing = $state(false);
  /** Waiting for samples. */
  loading = $state(false);
  /** Where the music is, while it plays. */
  position = $state.raw<Spot>({ measure: 0, at: 0 });
  speed = $state(1);
  private context?: AudioContext;
  private output?: GainNode;
  private request = 0;
  private frame = 0;
  private timer?: ReturnType<typeof setInterval>;
  private sources = new Set<AudioBufferSourceNode>();
  private previews = new Set<AudioBufferSourceNode>();
  /** When each piece sounds (audio clock) and its place in the music (ms). */
  private pieces: { when: number; time: number }[] = [];
  private end = 0;
  private done = false;

  constructor(private editor: Editor, private samples: (of?: { stream: string; midi: number }) => Promise<void>) {}

  /** Call inside a key or pointer gesture, so browsers allow the sound. */
  private async unlock() {
    requestPlaybackSession();
    this.context ??= new AudioContext({ latencyHint: 'interactive' });
    if (!this.output) {
      this.output = this.context.createGain();
      this.output.connect(this.context.destination);
    }
    if (this.context.state !== 'running') await this.context.resume();
    return this.context;
  }

  async play(from: Spot) {
    this.stop();
    const request = ++this.request;
    this.playing = true;
    this.loading = true;
    this.position = from;
    try {
      const [context] = await Promise.all([this.unlock(), this.samples()]);
      if (request !== this.request) return;
      this.begin(context, from);
    } catch (cause) {
      if (request === this.request) this.stop();
      throw cause;
    } finally {
      if (request === this.request) this.loading = false;
    }
  }

  private begin(context: AudioContext, from: Spot) {
    this.editor.audio.start({ ...from, rate: context.sampleRate, speed: this.speed });
    this.pieces = [];
    this.done = false;
    this.end = context.currentTime + .05;
    this.fill();
    this.timer = setInterval(() => this.fill(), 50);
    this.frame = requestAnimationFrame(this.follow);
  }

  /** Makes the next pieces, up to the time ahead. */
  private fill() {
    const context = this.context!;
    const { audio } = this.editor;
    const ahead = context.currentTime + (document.hidden ? AHEAD_HIDDEN : AHEAD);
    if (!this.done && this.end < context.currentTime) this.end = context.currentTime + .02;  // it fell behind: go on from now
    while (!this.done && this.end < ahead) {
      const frames = Math.round(PIECE * context.sampleRate);
      const { sound, time, done } = audio.render(frames);
      const buffer = context.createBuffer(2, frames, context.sampleRate);
      const [left, right] = [buffer.getChannelData(0), buffer.getChannelData(1)];
      for (let i = 0; i < frames; i++) { left[i] = sound[2 * i]; right[i] = sound[2 * i + 1]; }
      this.start(buffer, this.end, this.sources);
      this.pieces.push({ when: this.end, time: time - frames / context.sampleRate * 1000 * this.speed });
      this.end += frames / context.sampleRate;
      this.done = done;
    }
    if (this.done && context.currentTime >= this.end) this.stop();
  }

  private start(buffer: AudioBuffer, when: number, group: Set<AudioBufferSourceNode>) {
    const source = this.context!.createBufferSource();
    source.buffer = buffer;
    source.connect(this.output!);
    source.onended = () => { group.delete(source); source.disconnect(); };
    group.add(source);
    source.start(when);
  }

  private follow = () => {
    if (!this.timer) return;
    const now = this.context!.currentTime;
    while (this.pieces.length > 1 && this.pieces[1].when <= now) this.pieces.shift();
    const piece = this.pieces[0];
    if (piece && piece.when <= now) {
      const spot = this.editor.audio.positionAt(piece.time + (now - piece.when) * 1000 * this.speed);
      if (spot.measure !== this.position.measure || spot.at !== this.position.at) this.position = spot;
    }
    this.frame = requestAnimationFrame(this.follow);
  };

  /** Changes the speed; music that plays goes on from where it is. */
  setSpeed(speed: number) {
    this.speed = speed;
    if (!this.timer) return;
    const from = this.position;
    this.silence();
    this.begin(this.context!, from);
  }

  private silence() {
    clearInterval(this.timer);
    this.timer = undefined;
    cancelAnimationFrame(this.frame);
    for (const source of this.sources) source.stop();
    this.sources.clear();
  }

  stop() {
    this.request++;
    this.silence();
    if (this.playing) this.editor.audio.stop();
    this.playing = false;
    this.loading = false;
  }

  /** Sounds one note as its stream plays it; a new one cuts the last off. */
  async preview(stream: string, midi: number) {
    const [context] = await Promise.all([this.unlock(), this.samples({ stream, midi })]);
    const sound = this.editor.audio.note({ stream, midi, seconds: .3, rate: context.sampleRate });
    if (!sound.length) return;
    const buffer = context.createBuffer(2, sound.length / 2, context.sampleRate);
    for (const channel of [0, 1]) buffer.getChannelData(channel).forEach((_, i, data) => { data[i] = sound[2 * i + channel]; });
    for (const source of this.previews) source.stop();
    this.previews.clear();
    this.start(buffer, 0, this.previews);
  }

  dispose() {
    this.stop();
    void this.context?.close();
  }
}
