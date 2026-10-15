import { audioContext, resumeAudio } from './audio';
import { midiToFreq } from './song';

/**
 * Query-shaped, not event-shaped: the game always knows which notes it is waiting for,
 * so we never ask "what did you play?" -- only "is note N sounding?". That is a cheap
 * FFT check, and chords work for free because each note is checked independently.
 */
export interface NoteSource {
  readonly label: string;
  /** 0 = silent, >= 1 = loud enough to count as played. */
  level(midi: number): number;
  /** Raw loudness 0..1, regardless of pitch: answers "is any input arriving at all". */
  inputLevel(): number;
  /** Called once per animation frame, before any level() query. */
  refresh(): void;
  stop(): void;
  /** Keys physically down right now, for sources that know exactly (not the microphone). */
  heldKeys?(): number[];
  /** What to print on a key so the player knows how to reach it, e.g. the letter to type. */
  keyLabel?(midi: number): string | undefined;
}

export const isSounding = (source: NoteSource, midi: number) => source.level(midi) >= 1;

/**
 * 2.7 Hz bins over a 371 ms window at 44.1 kHz. 8192 is half the latency but its bins are
 * too coarse to separate C3 from C#3, which is exactly the range beginners play in.
 * ponytail: resolution bought with latency. Flow-mode timing tolerance is floored by it.
 */
const FFT_SIZE = 16384;
/** Half a semitone-ish, so a slightly out-of-tune piano still registers. */
const QUARTER_TONE = 0.015;
/** Neighbourhood the note is compared against: roughly two semitones either side. */
const NEIGHBOURHOOD = 0.12;
const MIN_NEIGHBOURHOOD_BINS = 12;
/** Window leakage smears a tone past its own bins; keep that skirt out of the local floor. */
const LEAKAGE_GUARD_BINS = 4;
/** A piano note puts energy in its 2nd harmonic too. Noise rarely peaks at both at once. */
const HARMONIC_SHARE = 0.5;

/**
 * Bins holding a note's energy. The 0.5 floor keeps the band to the one bin the frequency
 * actually falls in when a quarter tone is narrower than a bin -- widening it to a full bin
 * either side makes neighbouring semitones overlap and misreport.
 */
export function noteBinRange(frequency: number, binHz: number, binCount: number): [number, number] {
  const centerBin = frequency / binHz;
  const spread = Math.max(0.5, centerBin * QUARTER_TONE);
  return [
    Math.max(0, Math.round(centerBin - spread)),
    Math.min(binCount - 1, Math.round(centerBin + spread)),
  ];
}

/**
 * How far the loudest bin of a band stands above the bins around it.
 *
 * Measuring against a whole-spectrum floor does not work: microphone noise is pink, so a
 * 260 Hz bin sits tens of dB above the quiet treble even in a silent room and every note
 * reads as played. Only the local neighbourhood says whether this is a tone or just noise.
 */
export function prominence(spectrum: Float32Array, frequency: number, binHz: number): number {
  const [firstBin, lastBin] = noteBinRange(frequency, binHz, spectrum.length);

  let peak = -Infinity;
  for (let bin = firstBin; bin <= lastBin; bin++) peak = Math.max(peak, spectrum[bin]);
  if (!Number.isFinite(peak)) return 0;

  const centerBin = frequency / binHz;
  const reach = Math.max(MIN_NEIGHBOURHOOD_BINS, centerBin * NEIGHBOURHOOD);
  const from = Math.max(0, Math.round(centerBin - reach));
  const to = Math.min(spectrum.length - 1, Math.round(centerBin + reach));

  const neighbours: number[] = [];
  for (let bin = from; bin <= to; bin++) {
    if (bin >= firstBin - LEAKAGE_GUARD_BINS && bin <= lastBin + LEAKAGE_GUARD_BINS) continue;
    if (Number.isFinite(spectrum[bin])) neighbours.push(spectrum[bin]);
  }
  if (!neighbours.length) return 0;

  neighbours.sort((a, b) => a - b);
  return Math.max(0, peak - neighbours[Math.floor(neighbours.length / 2)]);
}

/** 0 = nothing there, >= 1 = loud and tonal enough to count as played. */
export function noteLevel(
  spectrum: Float32Array,
  binHz: number,
  midi: number,
  sensitivity: number,
): number {
  const fundamental = midiToFreq(midi);
  const atFundamental = prominence(spectrum, fundamental, binHz);
  if (atFundamental <= 0) return 0;

  // The harmonic corroborates rather than substitutes: a weak one only dims the reading.
  const atHarmonic = prominence(spectrum, fundamental * 2, binHz);
  const corroboration = Math.min(1, atHarmonic / (sensitivity * HARMONIC_SHARE));

  return (atFundamental / sensitivity) * corroboration;
}

export class MicSource implements NoteSource {
  readonly label = 'Microphone';
  /** dB a note must stand above its neighbouring bins to count. The calibration knob. */
  sensitivity = 16;

  private readonly analyser: AnalyserNode;
  private readonly spectrum: Float32Array<ArrayBuffer>;
  private readonly waveform: Float32Array<ArrayBuffer>;
  private readonly binHz: number;
  /** Prominence is not cheap and the game, renderer and debug panel all ask for the same
   *  notes within one frame. The spectrum only changes on refresh(), so memoise per frame. */
  private readonly levelThisFrame = new Map<number, number>();

  static async create(): Promise<MicSource> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('the browser only allows the microphone over https or on localhost');
    }
    // These three default to true and will gut a sustained piano tone. Non-negotiable.
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    // getUserMedia's await costs us the gesture, so the context needs waking by hand.
    await resumeAudio();
    return new MicSource(stream);
  }

  private constructor(private readonly stream: MediaStream) {
    const context = audioContext();
    this.analyser = context.createAnalyser();
    this.analyser.fftSize = FFT_SIZE;
    this.analyser.smoothingTimeConstant = 0;
    this.analyser.minDecibels = -110;
    context.createMediaStreamSource(stream).connect(this.analyser);

    this.spectrum = new Float32Array(this.analyser.frequencyBinCount);
    this.waveform = new Float32Array(FFT_SIZE);
    this.binHz = context.sampleRate / FFT_SIZE;
  }

  refresh() {
    this.analyser.getFloatFrequencyData(this.spectrum);
    this.levelThisFrame.clear();
  }

  level(midi: number) {
    const memoised = this.levelThisFrame.get(midi);
    if (memoised !== undefined) return memoised;

    const computed = noteLevel(this.spectrum, this.binHz, midi, this.sensitivity);
    this.levelThisFrame.set(midi, computed);
    return computed;
  }

  inputLevel() {
    this.analyser.getFloatTimeDomainData(this.waveform);
    const sumOfSquares = this.waveform.reduce((total, sample) => total + sample * sample, 0);
    return Math.sqrt(sumOfSquares / this.waveform.length);
  }

  /** Loudest frequency in the piano range, for "what is it actually hearing?". */
  loudestFrequency(): { frequency: number; db: number } | undefined {
    const firstBin = Math.max(1, Math.floor(55 / this.binHz));
    const lastBin = Math.min(this.spectrum.length - 1, Math.ceil(4200 / this.binHz));

    let peakBin = -1;
    let peak = -Infinity;
    for (let bin = firstBin; bin <= lastBin; bin++) {
      if (this.spectrum[bin] > peak) {
        peak = this.spectrum[bin];
        peakBin = bin;
      }
    }
    return peakBin < 0 || !Number.isFinite(peak) ? undefined : { frequency: peakBin * this.binHz, db: peak };
  }

  stop() {
    for (const track of this.stream.getTracks()) track.stop();
  }
}

/**
 * Keys held down, plus any struck since the previous frame.
 *
 * A quick tap on a laptop key or a phone screen can go down and up again between two frames,
 * and then nothing ever sees it. Latching the strike until the next refresh() guarantees every
 * press is visible for at least one frame.
 */
export class HeldKeys {
  /** midi -> how many things are holding it (two fingers can share a key). */
  private readonly down = new Map<number, number>();
  private struck = new Set<number>();
  private latched = new Set<number>();

  press(midi: number) {
    this.down.set(midi, (this.down.get(midi) ?? 0) + 1);
    this.struck.add(midi);
  }

  release(midi: number) {
    const remaining = (this.down.get(midi) ?? 0) - 1;
    if (remaining > 0) this.down.set(midi, remaining);
    else this.down.delete(midi);
  }

  isDown(midi: number) {
    return this.down.has(midi);
  }

  refresh() {
    this.latched = this.struck;
    this.struck = new Set();
  }

  has(midi: number) {
    return this.down.has(midi) || this.latched.has(midi);
  }

  any() {
    return this.down.size > 0 || this.latched.size > 0;
  }

  list(): number[] {
    return [...new Set([...this.down.keys(), ...this.latched])];
  }
}

/** Ground truth: debug the game loop against this before trusting the detector. */
export class MidiKeyboardSource implements NoteSource {
  readonly label = 'MIDI keyboard';
  private readonly keys = new HeldKeys();

  static async create(): Promise<MidiKeyboardSource> {
    const requestAccess = (navigator as any).requestMIDIAccess;
    if (!requestAccess) throw new Error('Web MIDI is not available in this browser');
    return new MidiKeyboardSource(await requestAccess.call(navigator));
  }

  private constructor(private readonly access: any) {
    for (const input of access.inputs.values()) input.onmidimessage = this.onMessage;
    access.onstatechange = () => {
      for (const input of access.inputs.values()) input.onmidimessage = this.onMessage;
    };
  }

  private onMessage = ({ data }: { data: Uint8Array }) => {
    const [status, note, velocity] = data;
    const isNoteOn = (status & 0xf0) === 0x90 && velocity > 0;
    const isNoteOff = (status & 0xf0) === 0x80 || ((status & 0xf0) === 0x90 && velocity === 0);
    if (isNoteOn && !this.keys.isDown(note)) this.keys.press(note);
    else if (isNoteOff && this.keys.isDown(note)) this.keys.release(note);
  };

  refresh() { this.keys.refresh(); }
  level(midi: number) { return this.keys.has(midi) ? 1 : 0; }
  inputLevel() { return this.keys.any() ? 1 : 0; }
  heldKeys() { return this.keys.list(); }

  stop() {
    for (const input of this.access.inputs.values()) input.onmidimessage = null;
    this.access.onstatechange = null;
  }
}

// Tracker layout: two chromatic octaves, [ and ] shift them.
const KEY_LAYOUT = 'zsxdcvgbhnjmq2w3er5t6y7u';

export class ComputerKeyboardSource implements NoteSource {
  readonly label = 'Computer keyboard';
  private readonly keys = new HeldKeys();
  /** The note each physical key started, so shifting octave mid-press cannot strand a note. */
  private readonly started = new Map<string, number>();
  private lowestMidi = 60;

  constructor() {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.releaseAll);
  }

  keyLabel(midi: number): string | undefined {
    const offset = midi - this.lowestMidi;
    return offset >= 0 && offset < KEY_LAYOUT.length ? KEY_LAYOUT[offset].toUpperCase() : undefined;
  }

  private onKeyDown = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    // Letters typed into a text field (the settings search) are words, not notes.
    const typing = document.activeElement;
    if (typing instanceof HTMLInputElement && (typing.type === 'search' || typing.type === 'text')) return;
    if (event.key === '[') this.lowestMidi = Math.max(24, this.lowestMidi - 12);
    if (event.key === ']') this.lowestMidi = Math.min(96, this.lowestMidi + 12);

    const offset = KEY_LAYOUT.indexOf(event.key.toLowerCase());
    if (offset === -1) return;

    // A focused <select> takes letters as type-ahead: "m" quietly switches Listen to
    // Microphone and pops a permission prompt. Notes belong to the piano, not the form.
    const focused = document.activeElement;
    if (focused instanceof HTMLSelectElement || focused instanceof HTMLInputElement) {
      event.preventDefault();
      focused.blur();
    }

    const physicalKey = event.code || event.key;
    if (event.repeat || this.started.has(physicalKey)) return;
    const midi = this.lowestMidi + offset;
    this.started.set(physicalKey, midi);
    this.keys.press(midi);
  };

  private onKeyUp = (event: KeyboardEvent) => {
    const physicalKey = event.code || event.key;
    const midi = this.started.get(physicalKey);
    if (midi === undefined) return;
    this.started.delete(physicalKey);
    this.keys.release(midi);
  };

  /** Switching windows mid-press never delivers the keyup. */
  private releaseAll = () => {
    for (const midi of this.started.values()) this.keys.release(midi);
    this.started.clear();
  };

  refresh() { this.keys.refresh(); }
  level(midi: number) { return this.keys.has(midi) ? 1 : 0; }
  inputLevel() { return this.keys.any() ? 1 : 0; }
  heldKeys() { return this.keys.list(); }

  stop() {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.releaseAll);
  }
}

/**
 * The keybed drawn on the canvas, played with fingers or a mouse. Every pointer is tracked on
 * its own, so chords work with several fingers, and a finger sliding sideways plays each key
 * it crosses.
 */
export class ScreenKeysSource implements NoteSource {
  readonly label = 'On-screen keys';
  private readonly keys = new HeldKeys();
  private readonly pointers = new Map<number, number>();

  constructor(
    private readonly surface: HTMLElement,
    /** Which key is at this point, in CSS pixels from the surface's top-left. */
    private readonly keyAt: (x: number, y: number) => number | undefined,
    private readonly onStrike: (midi: number) => void = () => {},
  ) {
    surface.addEventListener('pointerdown', this.onDown);
    surface.addEventListener('pointermove', this.onMove);
    surface.addEventListener('pointerup', this.onUp);
    surface.addEventListener('pointercancel', this.onUp);
    surface.addEventListener('lostpointercapture', this.onUp);
  }

  private midiUnder(event: PointerEvent) {
    const box = this.surface.getBoundingClientRect();
    return this.keyAt(event.clientX - box.left, event.clientY - box.top);
  }

  private onDown = (event: PointerEvent) => {
    const midi = this.midiUnder(event);
    if (midi === undefined) return;
    event.preventDefault();
    try {
      this.surface.setPointerCapture(event.pointerId);
    } catch {
      // Capture is a nicety for sliding off the edge; the press itself still counts.
    }
    this.hold(event.pointerId, midi);
  };

  private onMove = (event: PointerEvent) => {
    const current = this.pointers.get(event.pointerId);
    if (current === undefined) return;
    const midi = this.midiUnder(event);
    if (midi === current) return;
    this.letGo(event.pointerId);
    if (midi !== undefined) this.hold(event.pointerId, midi);
  };

  private onUp = (event: PointerEvent) => this.letGo(event.pointerId);

  private hold(pointer: number, midi: number) {
    this.pointers.set(pointer, midi);
    this.keys.press(midi);
    this.onStrike(midi);
  }

  private letGo(pointer: number) {
    const midi = this.pointers.get(pointer);
    if (midi === undefined) return;
    this.pointers.delete(pointer);
    this.keys.release(midi);
  }

  refresh() { this.keys.refresh(); }
  level(midi: number) { return this.keys.has(midi) ? 1 : 0; }
  inputLevel() { return this.keys.any() ? 1 : 0; }
  heldKeys() { return this.keys.list(); }

  stop() {
    this.surface.removeEventListener('pointerdown', this.onDown);
    this.surface.removeEventListener('pointermove', this.onMove);
    this.surface.removeEventListener('pointerup', this.onUp);
    this.surface.removeEventListener('pointercancel', this.onUp);
    this.surface.removeEventListener('lostpointercapture', this.onUp);
    for (const pointer of [...this.pointers.keys()]) this.letGo(pointer);
  }
}
