/**
 * A short guided run that proves the chain works before the player blames themselves:
 * pick an input, confirm it is heard, read the display, then play a few real notes.
 *
 * Every step has to be finishable with whatever input was picked. Steps that wait for a note
 * also offer "Skip step", so a misbehaving microphone can never trap someone in the tutorial.
 */

import type { HandFilter, Mode } from './game';
import { scaleDrill, type Song } from './song';

export type SourceKind = 'keys' | 'touch' | 'mic' | 'midi';

/** What the step text is allowed to depend on. */
export type StepContext = { source: SourceKind; touchDevice: boolean };

/** Everything a step is allowed to look at to decide it is finished. */
export type Probe = {
  /** Raw loudness, independent of pitch. */
  inputLevel: number;
  /** Loudest note the detector can currently name, if any. */
  loudest: { midi: number; level: number } | undefined;
  hits: number;
  /** The step's exercise has been played to the end. */
  finished: boolean;
  listeningThroughMic: boolean;
};

export type StepExtra = 'inputChoices' | 'sensitivity' | 'heard';

export type Step = {
  title: string;
  body: string | ((context: StepContext) => string);
  extras?: StepExtra[];
  /** Label for a manual advance button. Without it, the step waits for `done`. */
  next?: string;
  /** Auto-advance once this holds. */
  done?: (probe: Probe) => boolean;
  /** An exercise to load and start when this step opens. */
  song?: () => Song;
  /** How the exercise is played. Defaults: wait mode, right hand, the current tempo. */
  hands?: HandFilter;
  mode?: Mode;
  tempo?: number;
  /** Keys to light up while the step is open, for "find this key" pages. */
  highlight?: number[];
};

const NOTES_TO_PASS = 3;
const AUDIBLE = 1;

/** The inputs worth offering here. A phone has no keyboard to type on. */
export function inputChoices(touchDevice: boolean): [SourceKind, string][] {
  return touchDevice
    ? [
        ['touch', 'Screen keys'],
        ['mic', 'Microphone'],
        ['midi', 'MIDI keyboard'],
      ]
    : [
        ['keys', 'Computer keyboard'],
        ['touch', 'Click the keys'],
        ['mic', 'Microphone'],
        ['midi', 'MIDI keyboard'],
      ];
}

const howToPlayOne: Record<SourceKind, string> = {
  keys:
    'Press Z — that is middle C. Every key at the bottom shows the letter that plays it, and ' +
    '[ and ] shift the letters an octave.',
  touch: 'Tap any key at the bottom of the screen. It lights up and sounds when it registers.',
  midi:
    'Press any key on your MIDI keyboard. If nothing lights up, check it is plugged in, then ' +
    'go back a step and pick MIDI again.',
  mic:
    'Play one note on the piano. The bar shows what the app hears — move the slider until a ' +
    'note you play crosses the white tick and silence stays well short of it.',
};

const howToPlayScale: Record<SourceKind, string> = {
  keys: 'Follow the blue key: the letter on it is the one to press.',
  touch: 'Tap the blue key each time.',
  midi: 'Play the blue key each time.',
  mic: 'Play the blue key each time.',
};

export const STEPS: Step[] = [
  {
    title: 'How this works',
    body:
      'Notes fall toward the keyboard at the bottom. When one reaches the white line, play it. ' +
      'The app listens and only moves on once it hears the right note.',
    next: 'Start',
  },
  {
    title: 'Choose how you will play',
    body: ({ touchDevice }) =>
      touchDevice
        ? 'On a phone, the keys on the screen are the quickest way in. A real piano through the ' +
          'microphone works too — wear headphones so it does not hear the app.'
        : 'A real piano through the microphone is the point, but the computer keyboard is exact ' +
          'and worth trying first — if something later goes wrong, it tells you whether the ' +
          'problem is the listening or the playing.',
    extras: ['inputChoices'],
    next: 'Next',
  },
  {
    title: 'Play any note',
    body: ({ source }) => `Just one, so we know you are being heard. ${howToPlayOne[source]}`,
    extras: ['heard', 'sensitivity'],
    done: (probe) => (probe.loudest?.level ?? 0) >= AUDIBLE,
  },
  {
    title: 'Reading the screen',
    body:
      'Blue notes are the right hand, orange the left. The faint lines are beats and the brighter ' +
      'numbered ones are bars, so you can see the pulse. A note turns green when you land it.',
    next: 'Got it',
  },
  {
    title: 'Your turn',
    body: ({ source }) =>
      `A C major scale, one note at a time. Nothing moves until you play the note at the line, ` +
      `so take as long as you like. ${howToPlayScale[source]} Play ${NOTES_TO_PASS} notes to finish.`,
    extras: ['heard'],
    song: scaleDrill,
    hands: 'right',
    done: (probe) => probe.hits >= NOTES_TO_PASS,
  },
  {
    title: 'That is the whole thing',
    body:
      '"Wait for me" holds until you play each note. "Keep playing" runs at tempo and scores you — ' +
      'drop the tempo before blaming yourself. Debug shows what the microphone is really hearing.',
    next: 'Finish',
  },
];

/** The handful of words the panel itself says, in the language of the guide. */
const WORDS = {
  en: { skip: 'Skip step', exit: 'Exit', listening: 'listening…', passed: '✓ got it' },
  es: { skip: 'Saltar paso', exit: 'Salir', listening: 'escuchando…', passed: '✓ ¡bien!' },
};

export type GuideOptions = {
  /** Shown above each step's title, e.g. the chapter name. */
  label?: string;
  lang?: keyof typeof WORDS;
};

/** A sequence of steps: the setup tutorial, or one chapter of the lessons. */
export class Tutorial {
  index = 0;

  constructor(
    readonly steps: Step[] = STEPS,
    readonly options: GuideOptions = {},
  ) {}

  get words() {
    return WORDS[this.options.lang ?? 'en'];
  }

  get step(): Step | undefined {
    return this.steps[this.index];
  }

  get finished(): boolean {
    return this.index >= this.steps.length;
  }

  bodyFor(context: StepContext): string {
    const body = this.step?.body ?? '';
    return typeof body === 'function' ? body(context) : body;
  }

  /** True once the current step's own condition is satisfied. */
  satisfied(probe: Probe): boolean {
    return this.step?.done?.(probe) ?? false;
  }
}
