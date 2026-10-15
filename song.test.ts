import assert from 'node:assert/strict';
import { Game } from './src/game';
import { HeldKeys, noteBinRange, noteLevel, type NoteSource } from './src/input';
import { buildKeybed, keyAt, keybedHeight, whiteKeyCount } from './src/piano';
import { FreePlay } from './src/freeplay';
import { CHAPTERS, exercise, midiOf } from './src/lessons';
import { isSharp, layoutSheet, lineIndexAt, noteValue, staffPosition } from './src/sheet';
import { KeybedView } from './src/view';
import {
  atLeastOctaves,
  steadyTempo,
  beatLines,
  buildTimeline,
  scaleDrill,
  chordGroups,
  keyboardRange,
  midiToFreq,
  nearestNote,
  noteName,
  type RawNote,
} from './src/song';

const BIN_HZ = 44100 / 16384;
const BIN_COUNT = 8192;
const binsFor = (midi: number) => noteBinRange(midiToFreq(midi), BIN_HZ, BIN_COUNT);
const overlaps = (a: [number, number], b: [number, number]) => a[0] <= b[1] && b[0] <= a[1];

const track = (...notes: [number, number][]): RawNote[] =>
  notes.map(([midi, time]) => ({ midi, time, duration: 0.4 }));

// Pitch maths
assert.equal(midiToFreq(69), 440);
assert.ok(Math.abs(midiToFreq(60) - 261.6256) < 0.001, 'middle C is 261.63 Hz');
assert.equal(noteName(60), 'C4');
assert.equal(noteName(61), 'C#4');

// Detector resolution: neighbouring semitones must not share bins from C3 up...
for (let midi = 48; midi <= 96; midi++) {
  assert.ok(!overlaps(binsFor(midi), binsFor(midi + 1)), `${noteName(midi)} bleeds into ${noteName(midi + 1)}`);
}
// ...and genuinely cannot be separated below it. This is the known ceiling, not a bug to
// "fix" by widening the band -- it is why level() also checks the 2nd harmonic.
assert.ok(overlaps(binsFor(36), binsFor(37)), 'C2 was expected to be unresolvable at this FFT size');

// --- Detector: a silent room must not read as played ---

// Microphone noise is pink: far louder at 100 Hz than at 10 kHz. This shape is the whole
// reason a whole-spectrum noise floor failed and scored a perfect run against silence.
let seed = 12345;
const jitter = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return (seed / 0x7fffffff) * 8 - 4;
};

function noiseSpectrum(): Float32Array {
  const spectrum = new Float32Array(BIN_COUNT);
  for (let bin = 0; bin < BIN_COUNT; bin++) {
    const frequency = Math.max(20, bin * BIN_HZ);
    spectrum[bin] = -55 - 22 * Math.log10(frequency / 100) + jitter();
  }
  return spectrum;
}

/** Lay a windowed tone over the noise, fundamental plus a weaker 2nd harmonic. */
function addTone(spectrum: Float32Array, frequency: number, peakDb: number) {
  const skirt = [0, 6, 20, 35];
  for (const [partial, gain] of [[1, 0], [2, 7]] as const) {
    const centerBin = Math.round((frequency * partial) / BIN_HZ);
    skirt.forEach((falloff, offset) => {
      for (const bin of [centerBin - offset, centerBin + offset]) {
        if (bin >= 0 && bin < spectrum.length) {
          spectrum[bin] = Math.max(spectrum[bin], peakDb - gain - falloff);
        }
      }
    });
  }
}

const quietRoom = noiseSpectrum();
for (let midi = 48; midi <= 84; midi++) {
  const reading = noteLevel(quietRoom, BIN_HZ, midi, 16);
  assert.ok(reading < 1, `${noteName(midi)} reads as played in a silent room (level ${reading.toFixed(2)})`);
}

// A real note has to clear the bar, and must not drag its neighbours over it
const withC4 = noiseSpectrum();
addTone(withC4, midiToFreq(60), -25);
assert.ok(noteLevel(withC4, BIN_HZ, 60, 16) >= 1, 'a played C4 is not detected');
assert.ok(noteLevel(withC4, BIN_HZ, 61, 16) < 1, 'C#4 reads as played when C4 is');
assert.ok(noteLevel(withC4, BIN_HZ, 67, 16) < 1, 'G4 reads as played when only C4 is');

// Ranking the whole range is what the debug panel shows as "heard": the played note must win
const ranked = (spectrum: Float32Array) => {
  let best = { midi: 0, level: -1 };
  for (let midi = 36; midi <= 96; midi++) {
    const level = noteLevel(spectrum, BIN_HZ, midi, 16);
    if (level > best.level) best = { midi, level };
  }
  return best;
};
assert.equal(ranked(withC4).midi, 60, 'the debug panel would name the wrong note');
assert.ok(ranked(quietRoom).level < 1, 'the debug panel would name a note in silence');

// A chord: every note of it independently, and nothing else
const withChord = noiseSpectrum();
for (const midi of [60, 64, 67]) addTone(withChord, midiToFreq(midi), -25);
for (const midi of [60, 64, 67]) {
  assert.ok(noteLevel(withChord, BIN_HZ, midi, 16) >= 1, `${noteName(midi)} missed inside a triad`);
}
assert.ok(noteLevel(withChord, BIN_HZ, 62, 16) < 1, 'D4 reads as played inside a C triad');

// --- Grid: beat lines follow the tempo map ---

const PPQ = 480;
const atSixtyBpm = (ticks: number) => ticks / PPQ;

const steady = beatLines(atSixtyBpm, PPQ, 4, 4.5);
assert.deepEqual(steady.map((line) => line.time), [0, 1, 2, 3, 4]);
assert.deepEqual(steady.map((line) => line.bar), [1, 0, 0, 0, 2]);

// Tempo doubles after beat two. A constant pulse would keep drawing 1 s apart and drift off
// the music -- which is what a performance MIDI full of tempo changes does to a naive grid.
const doublesAtBeatTwo = (ticks: number) =>
  ticks <= 2 * PPQ ? ticks / PPQ : 2 + (ticks - 2 * PPQ) / (2 * PPQ);
const gaps = beatLines(doublesAtBeatTwo, PPQ, 4, 5)
  .slice(1)
  .map((line, index) => +(line.time - beatLines(doublesAtBeatTwo, PPQ, 4, 5)[index].time).toFixed(3));
assert.deepEqual(gaps.slice(0, 4), [1, 1, 0.5, 0.5], 'the grid must bend with the tempo map');

// 3/4 puts a bar line every three beats, like the La La Land theme
assert.deepEqual(beatLines(atSixtyBpm, PPQ, 3, 6.5).map((line) => line.bar), [1, 0, 0, 2, 0, 0, 3]);

// Nearest-note readout, for telling "wrong octave" apart from "out of tune"
assert.deepEqual(nearestNote(440), { midi: 69, cents: 0 });
assert.equal(nearestNote(midiToFreq(60)).midi, 60);
assert.equal(nearestNote(midiToFreq(48)).midi, 48, 'an octave down is its own note');
assert.ok(Math.abs(nearestNote(midiToFreq(60) * 2 ** (30 / 1200)).cents - 30) <= 1, '30 cents sharp reads as 30');

// Chord grouping: the unit wait mode blocks on
const groups = chordGroups([
  { midi: 60, time: 0, duration: 0.4, hand: 'right' },
  { midi: 64, time: 0.02, duration: 0.4, hand: 'right' },
  { midi: 67, time: 0.04, duration: 0.4, hand: 'right' },
  { midi: 72, time: 0.5, duration: 0.4, hand: 'right' },
]);
assert.deepEqual(groups.map((group) => group.length), [3, 1]);

// The grid keeps the file's own bar phase after the lead-in is trimmed away
const gridlines = [0, 0.5, 1, 1.5, 2].map((time, index) => ({ time, bar: index % 4 === 0 ? index / 4 + 1 : 0 }));
const offbeatStart = buildTimeline('offbeat', [track([60, 1.25], [62, 2])], gridlines);
assert.equal(offbeatStart.notes[0].time, 0);
assert.deepEqual(
  offbeatStart.beats.map((line) => line.time),
  [-1.25, -0.75, -0.25, 0.25, 0.75],
  'bar lines must shift with the trim, not snap to the first note',
);
assert.equal(offbeatStart.beats[0].bar, 1, 'bar numbering survives the shift');
assert.equal(scaleDrill().beats[4].bar, 2, 'the drill is four beats to the bar');

// Keybed range: whole octaves, at least two of them
assert.deepEqual(keyboardRange([{ midi: 61, time: 0, duration: 1, hand: 'right' }]), [60, 83]);
assert.deepEqual(keyboardRange([
  { midi: 55, time: 0, duration: 1, hand: 'left' },
  { midi: 77, time: 0, duration: 1, hand: 'right' },
]), [48, 83]);

// One track: hands split at middle C
const oneTrack = buildTimeline('one', [track([55, 1], [72, 1.5])]);
assert.deepEqual(oneTrack.notes.map((note: { hand: string }) => note.hand), ['left', 'right']);
assert.equal(oneTrack.notes[0].time, 0, 'lead-in silence is trimmed');
assert.ok(Math.abs(oneTrack.notes[1].time - 0.5) < 0.01, 'relative timing survives the trim');

// Two tracks: hands come from the tracks, even for a low right-hand note
const twoTracks = buildTimeline('two', [track([50, 0]), track([80, 0])]);
assert.equal(twoTracks.notes.find((note) => note.midi === 50)!.hand, 'right');
assert.equal(twoTracks.notes.find((note) => note.midi === 80)!.hand, 'left');

// --- Game loop, driven by a source we control ---

class FakeSource implements NoteSource {
  readonly label = 'fake';
  readonly playing = new Set<number>();
  refresh() {}
  level(midi: number) { return this.playing.has(midi) ? 1 : 0; }
  inputLevel() { return this.playing.size ? 1 : 0; }
  stop() {}
}

const tickFor = (game: Game, source: NoteSource, seconds: number) => {
  for (let elapsed = 0; elapsed < seconds; elapsed += 0.05) game.tick(0.05, source);
};

// Wait mode: the clock must stop dead at the note and not drift past it
const waiting = new Game(scaleDrill(), 'wait', 'right');
const silence = new FakeSource();
tickFor(waiting, silence, 10);
assert.equal(waiting.clock, 0, 'clock parked at the first note');
assert.equal(waiting.hits, 0);
assert.deepEqual(waiting.awaited.map((note) => note.midi), [60]);

// ...and release only on the right note
silence.playing.add(62);
tickFor(waiting, silence, 1);
assert.equal(waiting.hits, 0, 'a wrong note does not release the clock');
silence.playing.add(60);
waiting.tick(0.05, silence);
assert.equal(waiting.hits, 1);
assert.deepEqual(waiting.awaited.map((note) => note.midi), [62], 'advanced to the next note');

// Wait mode on a chord: every note has to sound at once
const chord = new Game(buildTimeline('chord', [track([60, 0], [64, 0.01], [67, 0.02])]), 'wait', 'both');
const fingers = new FakeSource();
tickFor(chord, fingers, 5);
fingers.playing.add(60);
fingers.playing.add(64);
tickFor(chord, fingers, 1);
assert.equal(chord.hits, 0, 'two notes of a triad is not the triad');
fingers.playing.add(67);
chord.tick(0.05, fingers);
assert.equal(chord.hits, 3);
assert.ok(chord.finished);

// Flow mode: the clock keeps going and unplayed notes are misses
const ignored = new Game(scaleDrill(), 'flow', 'right');
tickFor(ignored, new FakeSource(), 14);
assert.equal(ignored.hits, 0);
assert.equal(ignored.misses, ignored.notes.length);
assert.ok(ignored.finished);

// Flow mode: a note struck inside the window counts, and only once
const played = new Game(buildTimeline('one', [track([60, 0])]), 'flow', 'right');
const hands = new FakeSource();
tickFor(played, hands, 1.9);
assert.equal(played.hits, 0, 'not yet reached');
hands.playing.add(60);
tickFor(played, hands, 0.3);
assert.equal(played.hits, 1);
assert.equal(played.misses, 0);
tickFor(played, hands, 1);
assert.equal(played.hits, 1, 'a held key is not scored twice');

// Hand filter drops the other hand entirely
const twoHanded = buildTimeline('split', [track([72, 0]), track([48, 0])]);
assert.equal(new Game(twoHanded, 'wait', 'right').notes.length, 1);
assert.equal(new Game(twoHanded, 'wait', 'both').notes.length, 2);

// --- Discrete inputs: a tap shorter than a frame must still be seen ---

const tapped = new HeldKeys();
tapped.press(60);
tapped.release(60);
assert.ok(!tapped.has(60), 'not visible before the frame that follows it');
tapped.refresh();
assert.ok(tapped.has(60), 'a key pressed and released between frames shows for one frame');
tapped.refresh();
assert.ok(!tapped.has(60), '...and only one');

const held = new HeldKeys();
held.press(64);
held.refresh();
held.refresh();
assert.ok(held.has(64), 'a held key stays down across frames');
held.press(64);
held.release(64);
held.refresh();
assert.ok(held.has(64), 'two fingers on one key: lifting one keeps it down');
held.release(64);
held.refresh();
assert.ok(!held.has(64));

// Wait mode accepts a tap that only lived between two frames
const quick = new Game(scaleDrill(), 'wait', 'right');
const tapSource: NoteSource = {
  label: 'taps',
  refresh: () => tapped.refresh(),
  level: (midi) => (tapped.has(midi) ? 1 : 0),
  inputLevel: () => 0,
  stop: () => {},
};
tickFor(quick, tapSource, 3);
tapped.press(60);
tapped.release(60);
quick.tick(0.016, tapSource);
assert.equal(quick.hits, 1, 'a quick tap releases wait mode');

// --- On-screen keys: the point under a finger maps to the key drawn there ---

const SCREEN_W = 700;
const SCREEN_H = 300;
const bed = buildKeybed([60, 83], SCREEN_W);
const keysTop = SCREEN_H - keybedHeight(SCREEN_H);
const whiteWidth = SCREEN_W / 14;
assert.ok(keybedHeight(900) === 170 && keybedHeight(300) < 170, 'keybed shrinks on a short screen');
assert.equal(keyAt(bed, 5, keysTop - 1, SCREEN_W, SCREEN_H), undefined, 'above the keys is not a key');
assert.equal(keyAt(bed, whiteWidth * 0.5, SCREEN_H - 4, SCREEN_W, SCREEN_H), 60, 'bottom of the first white key is C4');
assert.equal(keyAt(bed, whiteWidth, keysTop + 5, SCREEN_W, SCREEN_H), 61, 'the top of the C/D seam is C#4');
assert.equal(keyAt(bed, whiteWidth, SCREEN_H - 4, SCREEN_W, SCREEN_H), 62, 'below the black key is D4');
assert.equal(keyAt(bed, SCREEN_W - 1, SCREEN_H - 4, SCREEN_W, SCREEN_H), 83, 'the far right is B5');

// --- Steady timing: a wandering tempo map flattened to one pulse ---

// Four beats at 480 ppq that took six seconds in performance: 40 BPM, every beat 1.5 s
const flattened = steadyTempo(4 * 480, 6, 480);
assert.ok(Math.abs(flattened.bpm - 40) < 1e-9, 'four beats in six seconds is 40 BPM');
assert.equal(flattened.ticksToSeconds(480), 1.5);
assert.equal(flattened.ticksToSeconds(4 * 480), 6, 'the piece keeps its overall length');

// --- Phone keybed: at least three octaves, widened below first ---

assert.deepEqual(atLeastOctaves([60, 83], 3), [48, 83]);
assert.deepEqual(atLeastOctaves([21, 44], 3), [21, 56], 'cannot go below A0, so it grows upward');
assert.deepEqual(atLeastOctaves([36, 95], 3), [36, 95], 'already wide enough');

// --- Zoom and pan ---

const WIDTH = 800;
const zoomed = new KeybedView(whiteKeyCount([36, 95]));
assert.equal(zoomed.maxZoom, 35 / 7, 'fully zoomed in shows one octave of white keys');
zoomed.zoomAround(2, 400, WIDTH, 0);
assert.equal(zoomed.zoom, 2);
assert.equal(zoomed.offset, 400, 'zooming keeps the point under the fingers in place');
zoomed.panBy(10_000, WIDTH, 0);
assert.equal(zoomed.offset, 0, 'cannot pan past the left end');
zoomed.panBy(-10_000, WIDTH, 0);
assert.equal(zoomed.offset, WIDTH, 'nor past the right end');
zoomed.zoomAround(0.01, 0, WIDTH, 0);
assert.equal(zoomed.zoom, 1, 'never zooms out past the whole range');

// The keybed scrolls with the view: zoomed 2x and scrolled half a screen, C2 is off the left
const shifted = buildKeybed([36, 95], WIDTH, { zoom: 2, offset: WIDTH / 2 });
assert.ok(shifted.get(36)!.x < 0);
assert.ok(Math.abs(shifted.get(36)!.width - (2 * WIDTH) / 35) < 1e-9);
assert.equal(keyAt(shifted, 1, SCREEN_H - 2, WIDTH, SCREEN_H) !== 36, true, 'an off-screen key is not under the finger');

// Following the music: eases toward notes off to the right, but not while the player steers
const following = new KeybedView(35);
following.zoomAround(3, 0, WIDTH, 0, false);
following.follow(1800, 1900, WIDTH, 0, 1);
assert.ok(following.offset > 900, 'moved toward the notes');
const steered = new KeybedView(35);
steered.zoomAround(3, 0, WIDTH, 0);
steered.follow(1800, 1900, WIDTH, 100, 1);
assert.equal(steered.offset, 0, 'a hand-set view is left alone for a while');

const fitted = new KeybedView(35);
fitted.fitKeysTo(38, WIDTH);
assert.ok(Math.abs(WIDTH * fitted.zoom / 35 - 38) < 1e-9, 'phones start with finger-sized keys');

// --- Free play: a bar per press, closed on release, gone once off screen ---

const free = new FreePlay();
assert.deepEqual(free.tick(0.1, [60, 64]), [60, 64], 'both keys of a chord are struck');
assert.deepEqual(free.tick(0.1, [60, 64]), [], 'holding is not striking again');
free.tick(0.1, [64]);
assert.equal(free.trails.find((trail) => trail.midi === 60)!.end, free.clock, 'released key closes its bar');
assert.equal(free.trails.find((trail) => trail.midi === 64)!.end, undefined, 'held key still growing');
free.tick(0.1, []);
assert.deepEqual(free.tick(0.1, [60]), [60], 'pressing again starts a new bar');
for (let second = 0; second < 20; second++) free.tick(1, []);
assert.equal(free.trails.length, 0, 'old bars are dropped');

// --- Wait mode: a repeated note must be played again, not just held ---

const repeated = new Game(buildTimeline('E E E', [track([64, 0], [64, 1], [64, 2])]), 'wait', 'right');
const holder = new FakeSource();
holder.playing.add(64);
tickFor(repeated, holder, 6);
assert.equal(repeated.hits, 1, 'holding one key does not play three notes');
holder.playing.delete(64);
repeated.tick(0.05, holder);
holder.playing.add(64);
repeated.tick(0.05, holder);
assert.equal(repeated.hits, 2, 'letting go and pressing again plays the next one');

// --- Lessons ---

assert.equal(midiOf('C4'), 60);
assert.equal(midiOf('F#3'), 54);
assert.equal(midiOf('Bb4'), 70);

const twoHands = exercise('turns', 60, 4, [[null, 1], ['C4', 1, 1]], [['C3', 1, 5]]);
assert.deepEqual(twoHands.notes.map((note) => [note.midi, note.time, note.hand, note.finger]), [
  [48, 0, 'left', 5],
  [60, 1, 'right', 1],
]);
assert.equal(twoHands.beats[4].bar, 2, 'four beats to the bar');

for (const chapter of CHAPTERS) {
  for (const step of chapter.steps) {
    const where = `chapter ${chapter.number}, "${step.title}"`;
    assert.ok(step.next || step.done, `${where} can never finish`);
    for (const midi of step.highlight ?? []) assert.ok(midi >= 21 && midi <= 108, `${where} lights a key off the piano`);
    if (!step.song) continue;
    const song = step.song();
    const played = song.notes.filter((note) => (step.hands ?? 'right') === 'both' || note.hand === (step.hands ?? 'right'));
    assert.ok(played.length > 0, `${where} has nothing for the chosen hand`);
    for (const note of song.notes) {
      assert.ok(!note.finger || (note.finger >= 1 && note.finger <= 5), `${where} has finger ${note.finger}`);
      assert.ok(note.midi >= 48, `${where} goes below C3, where the mic cannot tell notes apart`);
    }
  }
}
assert.ok(CHAPTERS.filter((chapter) => chapter.steps.length).length >= 3, 'three chapters are written');

// --- Sheet music ---

assert.equal(staffPosition(64, 'treble'), 0, 'E4 sits on the bottom line of the treble staff');
assert.equal(staffPosition(77, 'treble'), 8, 'F5 on the top line');
assert.equal(staffPosition(60, 'treble'), -2, 'middle C takes a ledger line below the treble');
assert.equal(staffPosition(60, 'bass'), 10, '...and one above the bass');
assert.equal(staffPosition(43, 'bass'), 0, 'G2 on the bottom line of the bass staff');
assert.equal(staffPosition(61, 'treble'), staffPosition(60, 'treble'), 'C#4 shares C4\'s place, with a sharp');
assert.ok(isSharp(61) && !isSharp(60));
assert.deepEqual([0.92, 1.4, 1.9, 2.8, 3.9, 0.45].map(noteValue), [1, 1.5, 2, 3, 4, 0.5]);

// The drill is one hand, so one staff, cut into lines of whole bars that cover every note
const drill = scaleDrill();
const drillSheet = layoutSheet(drill, 800, 300);
assert.deepEqual(drillSheet.staves, ['treble']);
assert.equal(drillSheet.beatsPerBar, 4);
assert.ok(drillSheet.lines.length >= 2, 'fifteen beats do not fit on one 800 px line');
assert.equal(
  drillSheet.lines.reduce((count, line) => count + line.chords.length, 0),
  drill.notes.length,
  'every note lands on exactly one line',
);
for (const line of drillSheet.lines) {
  for (const chord of line.chords) assert.ok(chord.time >= line.start - 1e-9 && chord.time < line.end, 'a note outside its line');
}
assert.equal(lineIndexAt(drillSheet.lines, 0), 0);
assert.equal(lineIndexAt(drillSheet.lines, drillSheet.lines[1].start), 1, 'reaching the end of a line moves focus to the next');

// Two hands: a grand staff, and a chord stays one chord
const handsTogether = exercise('both', 60, 4, [['C4', 1], ['E4', 1]], [['C3', 1], ['G3', 1]]);
const grand = layoutSheet(handsTogether, 800, 400);
assert.deepEqual(grand.staves, ['treble', 'bass']);
const opening = grand.lines[0].chords.filter((chord) => chord.time === 0);
assert.deepEqual(
  Object.fromEntries(opening.map((chord) => [chord.staff, chord.notes.map((note) => note.midi)])),
  { treble: [60], bass: [48] },
  'right hand on the treble staff, left hand on the bass',
);

// --- Hands: one-track files shared out the way a pianist would ---

const handsOf = (song: { notes: { midi: number; hand: string }[] }) =>
  Object.fromEntries(song.notes.map((note) => [note.midi, note.hand]));

// A chord too wide for one hand splits where it is easiest, not at middle C
const wideChord = buildTimeline('wide', [track([48, 0], [55, 0], [64, 0], [67, 0], [72, 0])]);
assert.deepEqual(handsOf(wideChord), { 48: 'left', 55: 'left', 64: 'right', 67: 'right', 72: 'right' });
assert.ok(wideChord.notes.every((note) => !note.optional), 'every note of it is playable');

// The split follows the music: a melody walking down below middle C stays in the right hand
// while the left keeps the bass
const walkingDown = buildTimeline('walk', [
  track([40, 0], [67, 0], [43, 1], [64, 1], [45, 2], [60, 2], [47, 3], [57, 3]),
]);
assert.deepEqual(
  walkingDown.notes.filter((note) => note.hand === 'right').map((note) => note.midi),
  [67, 64, 60, 57],
  'G3 is still the melody, so still the right hand',
);
assert.deepEqual(walkingDown.notes.filter((note) => note.hand === 'left').map((note) => note.midi), [40, 43, 45, 47]);

// Two tracks name their hands; a right-hand chord past an octave keeps its top and drops the rest
const crowded = buildTimeline('crowded', [track([60, 0], [64, 0], [67, 0], [72, 0], [76, 0], [79, 0], [84, 0]), track([36, 0])]);
assert.deepEqual(
  crowded.notes.filter((note) => note.optional).map((note) => note.midi),
  [60, 64, 67],
  'only what fits within an octave of the melody note stays required',
);
const doubled = buildTimeline('doubled', [track([72, 0], [72, 0]), track([48, 0])]);
assert.equal(doubled.notes.filter((note) => note.optional).length, 1, 'a note doubled at the same pitch is played once');

// Optional notes are drawn and heard but never waited on or scored
const reachable = new Game(crowded, 'wait', 'right');
assert.equal(reachable.notes.length, 7);
assert.equal(reachable.required.length, 4);
const fourFingers = new FakeSource();
for (const midi of [72, 76, 79, 84]) fourFingers.playing.add(midi);
tickFor(reachable, fourFingers, 3);
assert.equal(reachable.hits, 4, 'the reachable notes alone release the chord');
assert.ok(reachable.finished);

// Every lesson exercise is playable as written: nothing in them is out of reach
for (const chapter of CHAPTERS) {
  for (const step of chapter.steps) {
    if (step.song) assert.ok(step.song().notes.every((note) => !note.optional), `${step.title} has unplayable notes`);
  }
}

console.log('ok');
