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

  /** A key the player pressed on screen. Always audible: it is the instrument, not a hint. */
  strike(midi: number) {
    this.sound(midi, 0.5, 0.6);
  }

  private sound(midi: number, duration: number, velocity: number) {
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
