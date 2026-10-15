/**
 * Which hand plays each note, and which notes no hand can reach.
 *
 * A one-track MIDI file says nothing about hands. Splitting at middle C gives the right hand
 * chords two octaves wide and leaves a left hand idle just below. Instead, each moment's notes
 * are shared out the way a pianist would: each hand covers at most an octave with five fingers,
 * and moves as little as it can from where it last played. So the split point follows the
 * music up and down the keyboard rather than sitting at C4.
 *
 * Whatever still does not fit (a ninth note in a chord, a doubled octave far off) is kept but
 * marked optional: drawn and heard, never waited on or scored. The note that carries the part
 * stays required: the top of the right hand, which is usually the melody, and the bottom of the
 * left, which is usually the bass.
 */
import type { Hand, Note } from './song';

/** What one hand covers without moving: an octave. Honest for a beginner, fine for an adult. */
export const HAND_SPAN = 12;
export const FINGERS = 5;
/** Notes closer together than this are played at the same moment. */
const SAME_MOMENT = 0.05;
/** Where each hand rests before the music moves it: around C3 and G4. */
const HOME: Record<Hand, number> = { left: 48, right: 67 };
/** Costs, in semitones of hand movement. Impossible stretches and spare notes dwarf any move. */
const OUT_OF_REACH = 40;
const WRONG_SIDE = 2;

/** Notes grouped by onset, each group low to high. Expects notes sorted by time. */
export function moments(notes: Note[]): Note[][] {
  const groups: Note[][] = [];
  for (const note of notes) {
    const current = groups[groups.length - 1];
    if (current && note.time - current[0].time <= SAME_MOMENT) current.push(note);
    else groups.push([note]);
  }
  for (const group of groups) group.sort((a, b) => a.midi - b.midi);
  return groups;
}

const centre = (part: Note[]) => (part[0].midi + part[part.length - 1].midi) / 2;

/** How awkward it is for one hand, now at `at`, to play these notes (low to high). */
function handCost(part: Note[], hand: Hand, at: number): number {
  if (!part.length) return 0;
  const low = part[0].midi;
  const high = part[part.length - 1].midi;
  let cost = Math.abs(centre(part) - at);
  cost += Math.max(0, high - low - HAND_SPAN) * OUT_OF_REACH;
  cost += Math.max(0, part.length - FINGERS) * OUT_OF_REACH;
  // Each hand keeps to its own side of the keyboard unless the music insists.
  if (hand === 'right') cost += Math.max(0, 55 - low) * WRONG_SIDE;
  else cost += Math.max(0, high - 67) * WRONG_SIDE;
  return cost;
}

/**
 * Give every note a hand. At each moment the lowest k notes go to the left hand and the rest
 * to the right (hands do not cross), choosing the k that is easiest given where both hands are.
 */
export function splitHands(notes: Note[]) {
  const at = { ...HOME };
  for (const group of moments(notes)) {
    let bestCost = Infinity;
    let bestSplit = 0;
    for (let split = 0; split <= group.length; split++) {
      const cost =
        handCost(group.slice(0, split), 'left', at.left) + handCost(group.slice(split), 'right', at.right);
      if (cost < bestCost) {
        bestCost = cost;
        bestSplit = split;
      }
    }
    group.forEach((note, index) => (note.hand = index < bestSplit ? 'left' : 'right'));
    if (bestSplit > 0) at.left = centre(group.slice(0, bestSplit));
    if (bestSplit < group.length) at.right = centre(group.slice(bestSplit));
  }
}

/**
 * Mark the notes no hand can play as optional. Within each hand's moment, keep the note that
 * carries the part and whatever fits within an octave of it, up to five; the rest are optional.
 * A note doubled at the same pitch only needs playing once.
 */
export function markOutOfReach(notes: Note[]) {
  for (const hand of ['left', 'right'] as Hand[]) {
    for (const group of moments(notes.filter((note) => note.hand === hand))) {
      const ordered = hand === 'right' ? [...group].reverse() : group;
      const anchor = ordered[0].midi;
      const kept = new Set<number>();
      for (const note of ordered) {
        if (!kept.has(note.midi) && kept.size < FINGERS && Math.abs(note.midi - anchor) <= HAND_SPAN) {
          kept.add(note.midi);
        } else {
          note.optional = true;
        }
      }
    }
  }
}
