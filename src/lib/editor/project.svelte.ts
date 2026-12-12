import { Editor, type FileKind, type Needed } from '@legitminh/nha.code.editor';
import { editorConfig, hostInstruments } from '../../../editor.config';
import { isString, readPref, writePref } from '../preferences';
import { ProjectPlayer } from './playback.svelte';
import { dropSample, keepProject, keepSample, largeProject, readSample, sampleKeys, savedProject } from './store';

const slug = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project';
const reason = (cause: unknown) => (cause instanceof Error ? cause.message : 'unreadable file');
const hostOf = (uri: string) => { try { return new URL(uri).host; } catch { return uri; } };
const isStrings = (value: unknown): value is string[] => Array.isArray(value) && value.every(isString);

/** The files a project can be saved as. Audio is made by `exportWav`. */
const FILES: Record<Exclude<FileKind, 'project.json'>, { extension: string; type: string }> = {
  nha: { extension: 'nha', type: 'application/vnd.nhacode.project+zip' },
  song: { extension: 'json', type: 'application/json' },
  midi: { extension: 'mid', type: 'audio/midi' },
  musicxml: { extension: 'musicxml', type: 'application/vnd.recordare.musicxml+xml' },
};

async function download(uri: string): Promise<Uint8Array<ArrayBuffer>> {
  const response = await fetch(uri);
  if (!response.ok) throw new Error(`${response.status} from ${new URL(uri, location.href).host}`);
  const data = new Uint8Array(await response.arrayBuffer());
  if (data.length > editorConfig.limits.file) throw new Error('the file is too large');
  return data;
}

/**
 * The open project: the engine's editor with what a browser adds to it, which is keeping it
 * between visits, loading samples, playing, and files in and out. Every view works through `run`.
 */
export class Project {
  readonly editor: Editor;
  readonly player: ProjectPlayer;
  /** Goes up with every command: views read the editor through it. */
  version = $state(0);
  /** The project of the last visit is still being read, or a file made. */
  busy = $state('');
  /** Sites whose samples the project names, not asked for without the person's consent. */
  remote = $state.raw<string[]>([]);
  private saved = -1;
  private timer?: ReturnType<typeof setTimeout>;
  /** Attached samples already kept in the browser. */
  private kept = new Set<string>();
  /** Sites the person added samples from, or agreed to load them from. */
  private hosts = new Set(readPref<string[]>('editor:sample-hosts', [], isStrings));
  private loads = new Map<string, Promise<void>>();

  constructor(instrument: string) {
    const last = savedProject();
    this.editor = this.read(last.text);
    this.editor.audio.host({ ...hostInstruments(import.meta.env.BASE_URL), default: instrument });
    this.player = new ProjectPlayer(this.editor, (of) => this.loadSamples(of));
    this.saved = this.editor.revision;
    void this.restore(!!last.large);
  }

  /** What streams without an instrument of their own play with. */
  setDefaultInstrument(id: string) { this.editor.audio.host({ default: id }); }

  private read(text?: string) {
    if (text) { try { return new Editor(new TextEncoder().encode(text), 'untitled'); } catch { /* start fresh */ } }
    return new Editor();
  }

  /** What is kept in the browser's database: large projects, and samples. */
  private async restore(large: boolean) {
    try {
      if (large) {
        this.busy = 'opening';
        const text = await largeProject();
        if (text) this.run(() => { this.editor.open(new TextEncoder().encode(text), 'untitled'); });
        this.saved = this.editor.revision;
      }
      // Attached samples, all of them: a project file takes them along. Those of projects that are gone are dropped.
      const missing = this.editor.audio.needed({ attached: true }).map((sample) => sample.key);
      for (const key of await sampleKeys()) if (!missing.includes(key) && !this.editor.audio.attached().includes(key)) await dropSample(key);
      await this.loadAttached();
    } catch { /* no database (private browsing): only this visit's samples */ }
    this.busy = '';
    this.look();
  }

  /** Runs a command on the editor, then saves and redraws. Edits and moves end playback, unless `playing`; `keep: false` saves later (while dragging). */
  run(command: () => void, { playing = false, keep = true } = {}) {
    if (!playing && this.player?.playing) this.player.stop();
    try { command(); } catch (cause) { this.editor.message = reason(cause); }
    this.version++;
    if (keep) this.save();
  }

  // ── Keeping ──────────────────────────────────────────────────────────────
  private size = 0;
  private save() {
    if (this.editor.revision === this.saved) return;
    clearTimeout(this.timer);
    // Large projects are not written out at every key.
    if (this.size > 200_000) this.timer = setTimeout(() => this.flush(), 600);
    else this.flush();
  }
  /** Saves now what is not saved yet. */
  flush() {
    clearTimeout(this.timer);
    const { revision } = this.editor;
    if (revision === this.saved) return;
    this.saved = revision;
    const text = new TextDecoder().decode(this.editor.export('project.json'));
    this.size = text.length;
    void keepProject(text).then((kept) => { if (!kept) this.say('the browser has no room to keep this project: save it as a file'); });
    void this.keepSamples();
    this.look();
  }
  private async keepSamples() {
    for (const key of this.editor.audio.attached()) {
      if (this.kept.has(key)) continue;
      this.kept.add(key);
      try { await keepSample(key, this.editor.audio.bytes(key)); } catch {
        this.kept.delete(key);
        this.say('the browser has no room for these samples: save the project as a file');
        return;
      }
    }
  }
  say(message: string) { this.editor.message = message; this.version++; }

  // ── Samples ──────────────────────────────────────────────────────────────
  private allowed(uri: string) { return this.hosts.has(hostOf(uri)); }
  private allow(hosts: string[]) {
    hosts.forEach((host) => this.hosts.add(host));
    writePref('editor:sample-hosts', [...this.hosts]);
    this.look();
  }
  /** Which sites the project's samples would come from, for those not agreed to. */
  private look() {
    this.remote = [...new Set(this.editor.audio.needed().filter((sample) => !sample.host && sample.uri && !this.allowed(sample.uri)).map((sample) => hostOf(sample.uri!)))];
  }
  /** The person agreed: samples may come from the sites the project names. */
  allowRemote() {
    this.allow(this.remote);
    void this.loadSamples();
  }

  /** Loads what the project (or one key of a stream) needs to sound. Missing samples play as a plain tone. */
  loadSamples(of?: { stream: string; midi: number }) {
    return this.load(this.editor.audio.needed(of).filter((sample) => sample.attached || (sample.uri && (sample.host || this.allowed(sample.uri)))));
  }
  /** Reads back every attached sample kept in the browser. */
  private loadAttached() { return this.load(this.editor.audio.needed({ attached: true })); }
  private async load(needed: Needed[]) {
    const failed: string[] = [];
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(6, needed.length) }, async () => {
      while (next < needed.length) {
        const sample = needed[next++];
        let load = this.loads.get(sample.key);
        if (!load) {
          load = (async () => {
            const data = sample.attached ? await readSample(sample.key) : await download(sample.uri!);
            if (!data) throw new Error('not in this browser');
            this.editor.audio.provide(sample.key, data);
            if (sample.attached) this.kept.add(sample.key);
          })().finally(() => this.loads.delete(sample.key));
          this.loads.set(sample.key, load);
        }
        try { await load; } catch (cause) { failed.push(`${sample.name ?? sample.uri ?? sample.key}: ${reason(cause)}`); }
      }
    }));
    if (failed.length) this.say(`${failed.length} ${failed.length === 1 ? 'sample' : 'samples'} could not load (${failed[0]})`);
  }

  /** Adds a sample pack or a recording and gives it to a stream. */
  async addSamples(file: File, stream?: string) {
    if (file.size > editorConfig.limits.file) return this.say('the file is too large');
    const data = new Uint8Array(await file.arrayBuffer());
    this.run(() => this.added(this.editor.audio.add(data, { name: file.name, stream })));
  }
  async addSamplesFrom(address: string, stream?: string) {
    let uri: URL;
    try { uri = new URL(address.trim(), location.href); } catch { return this.say('that is not an address'); }
    if (!['http:', 'https:'].includes(uri.protocol)) return this.say('samples load from http and https addresses');
    this.say(`loading ${uri.host}…`);
    try {
      const data = await download(uri.href);
      this.run(() => this.added(this.editor.audio.add(data, { name: decodeURIComponent(uri.pathname.split('/').pop() || uri.host), uri: uri.href, stream })));
      this.allow([uri.host]);  // typing an address is agreeing to its site
    } catch (cause) {
      this.say(`could not load samples: ${cause instanceof TypeError ? `${uri.host} does not answer, or does not let other sites read it` : reason(cause)}`);
    }
  }
  private added(ids: string[]) {
    const names = this.editor.audio.instruments().filter((instrument) => ids.includes(instrument.id)).map((instrument) => instrument.name);
    this.editor.message = `added ${names.join(', ')}`;
  }

  // ── Files ────────────────────────────────────────────────────────────────
  create() {
    this.run(() => {
      this.editor.reset();
      this.editor.message = 'new project';
    });
  }
  async open(file: File) {
    try {
      if (file.size > editorConfig.limits.file) throw new Error('the file is too large');
      const data = new Uint8Array(await file.arrayBuffer());
      if (this.player.playing) this.player.stop();
      const kind = this.editor.open(data, file.name);
      this.run(() => { this.editor.message = `${kind === 'nha' ? 'opened' : 'imported'} ${file.name}`; });
    } catch (cause) {
      this.say(`could not open ${file.name}: ${reason(cause)}`);
    }
  }
  private give(data: Uint8Array<ArrayBuffer>, extension: string, type: string) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([data], { type }));
    link.download = `${slug(this.editor.title)}.${extension}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    this.say(`exported ${link.download}`);
  }
  async export(format: keyof typeof FILES) {
    try {
      // A project file carries its attached samples.
      if (format === 'nha') await this.loadAttached();
      const { extension, type } = FILES[format];
      this.give(this.editor.export(format, { id: slug(this.editor.title) }), extension, type);
    } catch (cause) {
      this.say(`could not export: ${reason(cause)}`);
    }
  }
  private aborting?: AbortController;
  async exportWav() {
    if (this.aborting) return;
    this.aborting = new AbortController();
    const { signal } = this.aborting;
    try {
      this.busy = 'wav: loading samples';
      await this.loadSamples();
      const data = await this.editor.audio.wav({ signal, normalize: true, onprogress: (part) => { this.busy = `wav: ${Math.floor(part * 100)}%`; } });
      this.give(data, 'wav', 'audio/wav');
    } catch (cause) {
      this.say(signal.aborted ? 'wav export cancelled' : `could not export: ${reason(cause)}`);
    } finally {
      this.busy = '';
      this.aborting = undefined;
    }
  }
  cancelExport() { this.aborting?.abort(new Error('cancelled')); }

  dispose() {
    this.cancelExport();
    this.flush();
    this.player.dispose();
    this.editor.free();
  }
}
