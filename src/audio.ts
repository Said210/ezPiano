import { midiToFreq } from './song';

let sharedContext: AudioContext | undefined;

/** One context for both the synth and the mic analyser, so one resume() covers both. */
export function audioContext(): AudioContext {
  sharedContext ??= new AudioContext();
  return sharedContext;
}

/**
 * A context created after an `await` has lost the user gesture and starts suspended -- which
 * silences the synth AND freezes the analyser at -Infinity. Always resume before relying on it.
 */
export async function resumeAudio(): Promise<void> {
  const context = audioContext();
  if (context.state !== 'running') await context.resume();
}

/**
 * iOS routes Web Audio through the ringer, so the silent switch mutes the synth unless the page
 * asks for media playback. Recording needs its own category. Safari-only API; a no-op elsewhere.
 */
export function useAudioSessionFor(purpose: 'playback' | 'recording') {
  const session = (navigator as any).audioSession;
  if (!session) return;
  try {
    session.type = purpose === 'recording' ? 'play-and-record' : 'playback';
  } catch {
    // Older Safari exposes the object but rejects some types; the default still works.
  }
}

/**
 * The instrument. A grand piano, sampled: the Salamander Grand Piano, a Yamaha C5 recorded by
 * Alexander Holm (CC BY 3.0), as hosted by the Tone.js project. Or the electric piano below,
 * synthesised, which needs no download and is what plays while the samples load.
 */
export type Voice = 'grand' | 'electric';

const SAMPLES_AT = 'https://tonejs.github.io/audio/salamander/';
/** Recorded every minor third from A0 to C8; a note between is its nearest sample, retuned. */
const SAMPLED_NOTES = Array.from({ length: 30 }, (_, index) => 21 + index * 3);
const FILE_NAMES = ['C', 'Cs', 'D', 'Ds', 'E', 'F', 'Fs', 'G', 'Gs', 'A', 'As', 'B'];
/** How long the damper takes to stop the string once the note ends. */
const DAMPER = 0.12;

class GrandPiano {
  private readonly samples = new Map<number, AudioBuffer>();
  private loading?: Promise<void>;
  failed = 0;

  get total() {
    return SAMPLED_NOTES.length;
  }

  get loaded() {
    return this.samples.size;
  }

  /** Fetch and decode every sample, once. A missing one only leaves its neighbours to cover. */
  load(): Promise<void> {
    this.loading ??= Promise.all(
      SAMPLED_NOTES.map(async (midi) => {
        try {
          const name = `${FILE_NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;
          const response = await fetch(`${SAMPLES_AT}${name}.mp3`);
          if (!response.ok) throw new Error(`${response.status}`);
          this.samples.set(midi, await audioContext().decodeAudioData(await response.arrayBuffer()));
        } catch {
          this.failed++;
        }
      }),
    ).then(() => undefined);
    return this.loading;
  }

  /** Play from the nearest sample. False when none is close enough yet, so the caller can fall back. */
  play(output: AudioNode, midi: number, duration: number, velocity: number): boolean {
    let nearest: number | undefined;
    for (const sampled of this.samples.keys()) {
      if (nearest === undefined || Math.abs(sampled - midi) < Math.abs(nearest - midi)) nearest = sampled;
    }
    if (nearest === undefined || Math.abs(nearest - midi) > 3) return false;

    const context = audioContext();
    const start = context.currentTime;
    const source = context.createBufferSource();
    source.buffer = this.samples.get(nearest)!;
    source.playbackRate.value = 2 ** ((midi - nearest) / 12);

    // A soft note on a real piano is darker as well as quieter.
    const tone = context.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 1200 + velocity ** 1.5 * 9000;
    tone.Q.value = 0.3;

    // The string sounds while the key is held; then the damper comes down on it.
    const level = context.createGain();
    const release = start + Math.max(duration, 0.15);
    level.gain.setValueAtTime(velocity ** 1.6 * 1.1, start);
    level.gain.setTargetAtTime(0, release, DAMPER);

    source.connect(tone).connect(level).connect(output);
    source.start(start);
    source.stop(release + DAMPER * 8);
    return true;
  }
}

const grandPiano = new GrandPiano();

/** Start downloading the piano samples before the first note needs them. */
export function preloadGrandPiano(): Promise<void> {
  return grandPiano.load();
}

/** How far the download has got, for the settings to show. */
export function grandPianoProgress() {
  return { loaded: grandPiano.loaded, total: grandPiano.total, failed: grandPiano.failed };
}

const ATTACK = 0.008;
const RELEASE = 1.2;
const SILENCE = 0.0001;
const DEFAULT_VELOCITY = 0.7;

/**
 * An electric-piano voice: a few sine partials, each decaying at its own rate, under a
 * lowpass that closes as the note dies away. The slightly inharmonic top partial is the
 * tine ping a Rhodes gives on the attack; it fades fastest and leaves a soft, round body.
 */
const PARTIALS = [
  { ratio: 1, gain: 1, decay: 1 },
  { ratio: 2, gain: 0.3, decay: 0.5 },
  { ratio: 4.08, gain: 0.07, decay: 0.12 },
];

export class Synth {
  enabled = true;
  voice: Voice = 'grand';

  private readonly voices: GainNode;

  constructor() {
    const context = audioContext();

    // Gentle glue rather than loudness: keeps a dense two-handed chord from clipping.
    const compressor = context.createDynamicsCompressor();
    compressor.threshold.value = -18;
    compressor.knee.value = 20;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.005;
    compressor.release.value = 0.25;
    compressor.connect(context.destination);

    const master = context.createGain();
    master.gain.value = 0.5;
    master.connect(compressor);

    // A little room, so held notes bloom instead of stopping dead.
    const reverb = context.createConvolver();
    reverb.buffer = roomImpulse(context);
    const wet = context.createGain();
    wet.gain.value = 0.3;
    reverb.connect(wet).connect(master);

    const dry = context.createGain();
    dry.gain.value = 0.8;
    dry.connect(master);

    this.voices = context.createGain();
    this.voices.connect(dry);
    this.voices.connect(reverb);
  }

  /** The notes the lesson reaches. Muted by the Sound checkbox. */
  play(midi: number, duration: number, velocity = DEFAULT_VELOCITY) {
    if (this.enabled) this.sound(midi, duration, velocity);
  }

  /** A key the player pressed. Always audible: it is the instrument, not a hint. */
  strike(midi: number) {
    // There is no key-up to wait for, so let it ring about as long as a quick press would.
    this.sound(midi, 0.9, 0.6);
  }

  private sound(midi: number, duration: number, velocity: number) {
    if (this.voice === 'grand') {
      void grandPiano.load();
      if (grandPiano.play(this.voices, midi, duration, velocity)) return;
    }
    this.electric(midi, duration, velocity);
  }

  private electric(midi: number, duration: number, velocity: number) {
    const context = audioContext();
    const startTime = context.currentTime;
    const fundamental = midiToFreq(midi);
    const ringingFor = Math.min(Math.max(duration, 0.25), 3) + RELEASE;

    const loudness = context.createGain();
    // Curved so a soft MIDI velocity really is soft; linear gain sounds flat and uniform.
    loudness.gain.value = velocity ** 1.4;

    const tone = context.createBiquadFilter();
    tone.type = 'lowpass';
    tone.Q.value = 0.4;
    tone.frequency.setValueAtTime(Math.min(7000, fundamental * 9), startTime);
    tone.frequency.exponentialRampToValueAtTime(
      Math.max(350, fundamental * 2.5),
      startTime + ringingFor,
    );
    tone.connect(loudness).connect(this.voices);

    for (const partial of PARTIALS) {
      const oscillator = context.createOscillator();
      oscillator.type = 'sine';
      oscillator.frequency.value = fundamental * partial.ratio;

      const envelope = context.createGain();
      envelope.gain.setValueAtTime(SILENCE, startTime);
      envelope.gain.linearRampToValueAtTime(partial.gain, startTime + ATTACK);
      envelope.gain.exponentialRampToValueAtTime(
        SILENCE,
        startTime + ATTACK + ringingFor * partial.decay,
      );

      oscillator.connect(envelope).connect(tone);
      oscillator.start(startTime);
      oscillator.stop(startTime + ringingFor + 0.1);
    }
  }
}

/** Decaying noise is a perfectly good small room, and costs no download. */
function roomImpulse(context: AudioContext, seconds = 2.2, decay = 2.5): AudioBuffer {
  const length = Math.floor(context.sampleRate * seconds);
  const buffer = context.createBuffer(2, length, context.sampleRate);

  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const samples = buffer.getChannelData(channel);
    for (let i = 0; i < length; i++) {
      samples[i] = (Math.random() * 2 - 1) * (1 - i / length) ** decay;
    }
  }
  return buffer;
}
