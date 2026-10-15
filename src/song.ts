import { markOutOfReach, splitHands } from './hands';

export type Hand = 'left' | 'right';
export type Note = {
  midi: number;
  time: number;
  duration: number;
  hand: Hand;
  velocity?: number;
  /** Suggested finger, 1 (thumb) to 5 (little finger). Lessons set it; MIDI files do not. */
  finger?: number;
  /** Out of reach of its hand: shown and heard, but never waited on or scored. */
  optional?: boolean;
};
/** One gridline. `bar` is the bar number when this beat starts one, otherwise 0. */
export type BeatLine = { time: number; bar: number };
export type Song = {
  name: string;
  notes: Note[];
  range: [number, number];
  beats: BeatLine[];
  /**
   * The same song with the file's own tempo map, when that map wanders. The song itself is then
   * laid out at one steady tempo, so every beat is the same height on screen.
   */
  asPerformed?: Song;
};

const MIDDLE_C = 60;
const KEYS_IN_TWO_OCTAVES = 24;
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** Notes closer together than this are one chord: the unit wait mode blocks on. */
export const CHORD_WINDOW = 0.05;

export const midiToFreq = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

export const noteName = (midi: number) => NOTE_NAMES[midi % 12] + (Math.floor(midi / 12) - 1);

/** Closest note to a frequency, and how far off it is. 100 cents is a semitone. */
export function nearestNote(frequency: number): { midi: number; cents: number } {
  const exact = 69 + 12 * Math.log2(frequency / 440);
  const midi = Math.round(exact);
  return { midi, cents: Math.round((exact - midi) * 100) };
}

export const isBlackKey = (midi: number) => [1, 3, 6, 8, 10].includes(midi % 12);

/** What a MIDI file amounts to once the file format is stripped away. */
export type RawNote = { midi: number; time: number; duration: number; velocity?: number; finger?: number };

const MAX_BEAT_LINES = 8000;

/**
 * Ticks to seconds at one constant tempo, chosen so the whole piece keeps its overall length.
 *
 * A performance MIDI often stores a quantized score plus a tempo map full of rubato: the La La
 * Land file swings between 18 and 118 BPM. Played back faithfully, a beat lasts anywhere from
 * half a second to over a second, and notes seem to fall at a lurching speed. Flattening the map
 * keeps the written rhythm and gives a pulse you can actually follow.
 */
export function steadyTempo(totalTicks: number, totalSeconds: number, ticksPerBeat: number) {
  const secondsPerBeat = totalSeconds / (totalTicks / ticksPerBeat);
  return {
    bpm: 60 / secondsPerBeat,
    ticksToSeconds: (ticks: number) => (ticks / ticksPerBeat) * secondsPerBeat,
  };
}

/**
 * Gridlines every beat, numbered by bar.
 *
 * Positions come from ticks through the file's own tempo map rather than one BPM figure: a
 * performance MIDI can carry hundreds of tempo changes, and a grid drawn at a constant pulse
 * drifts away from the music within a couple of bars.
 */
export function beatLines(
  ticksToSeconds: (ticks: number) => number,
  ticksPerBeat: number,
  beatsPerBar: number,
  endsAfter: number,
): BeatLine[] {
  const lines: BeatLine[] = [];
  for (let index = 0; index < MAX_BEAT_LINES; index++) {
    const time = ticksToSeconds(index * ticksPerBeat);
    if (time > endsAfter) break;
    lines.push({ time, bar: index % beatsPerBar === 0 ? index / beatsPerBar + 1 : 0 });
  }
  return lines;
}

export function buildTimeline(name: string, tracks: RawNote[][], beats: BeatLine[] = []): Song {
  const tracksWithNotes = tracks.filter((track) => track.length > 0);
  if (!tracksWithNotes.length) throw new Error(`${name} has no notes`);

  const notes: Note[] = [];
  tracksWithNotes.forEach((track, trackIndex) => {
    for (const note of track) {
      notes.push({
        midi: note.midi,
        time: note.time,
        duration: Math.max(note.duration, 0.08),
        // Two or more tracks say which hand is which; one track gets shared out below.
        hand: trackIndex === 0 ? 'right' : 'left',
        velocity: note.velocity,
        finger: note.finger,
      });
    }
  });

  notes.sort((a, b) => a.time - b.time || a.midi - b.midi);
  if (tracksWithNotes.length === 1) splitHands(notes);
  markOutOfReach(notes);
  const firstNoteTime = notes[0].time;
  for (const note of notes) note.time -= firstNoteTime;

  // Trimming the lead-in silence moves the bar lines with it, so the grid stays where the
  // composer put it rather than snapping to the first note.
  const shifted = beats.map((line) => ({ ...line, time: line.time - firstNoteTime }));

  return { name, notes, range: keyboardRange(notes), beats: shifted };
}


/** Lowest and highest key to draw: the song's span, widened to whole octaves. */
export function keyboardRange(notes: Note[]): [number, number] {
  if (!notes.length) return [60, 83];

  const lowestNote = notes.reduce((low, n) => Math.min(low, n.midi), Infinity);
  const highestNote = notes.reduce((high, n) => Math.max(high, n.midi), -Infinity);

  let low = Math.floor(lowestNote / 12) * 12;
  let high = Math.ceil((highestNote + 1) / 12) * 12 - 1;
  while (high - low + 1 < KEYS_IN_TWO_OCTAVES) high += 12;

  return [Math.max(21, low), Math.min(108, high)];
}

/**
 * Widen a range to at least this many octaves, an octave at a time, below first.
 *
 * On a phone a two-octave lesson spread across the screen makes each key a squat tile; a
 * wider keybed looks and plays like a piano, and zooming brings the keys back up to size.
 */
export function atLeastOctaves(range: [number, number], octaves: number): [number, number] {
  let [low, high] = range;
  let below = true;
  while (high - low + 1 < octaves * 12) {
    if (below && low - 12 >= 21) low -= 12;
    else if (high + 12 <= 108) high += 12;
    else if (low - 12 >= 21) low -= 12;
    else break;
    below = !below;
  }
  return [low, high];
}

export function chordGroups(sortedNotes: Note[]): Note[][] {
  return sortedNotes.reduce<Note[][]>((groups, note) => {
    const current = groups[groups.length - 1];
    if (current && note.time - current[0].time <= CHORD_WINDOW) current.push(note);
    else groups.push([note]);
    return groups;
  }, []);
}

/** Always-present first lesson, so there is something to launch into and calibrate against. */
export function scaleDrill(): Song {
  const semitonesUpAndDown = [0, 2, 4, 5, 7, 9, 11, 12, 11, 9, 7, 5, 4, 2, 0];
  const steps = semitonesUpAndDown.map((semitone, step) => ({
    midi: MIDDLE_C + semitone,
    time: step * 0.7,
    duration: 0.6,
  }));
  const beats: BeatLine[] = Array.from({ length: steps.length + 1 }, (_, index) => ({
    time: index * 0.7,
    bar: index % 4 === 0 ? index / 4 + 1 : 0,
  }));
  return buildTimeline('C major scale (drill)', [steps], beats);
}
