/**
 * Sheet music view: the same lesson, drawn as a staff instead of falling blocks.
 *
 * The song is cut into lines of whole bars. The line being played is in focus at the top; the
 * next one waits below, dimmed, and slides up into focus as the music reaches the end of the
 * line. Notes light up the way the falling blocks do: the one to play now in blue, the ones
 * you landed in green, misses in red.
 *
 * Deliberately simple notation: notes sit where they fall in time, so chords line up and the
 * spacing matches the falling view. Stems, flags, dots and ledger lines are drawn; beams and
 * rests are not. Sharps are spelled as sharps.
 */
import type { Note, Song } from './song';

export type Staff = 'treble' | 'bass';

type Chord = { time: number; staff: Staff; notes: Note[] };
export type SheetLine = { start: number; end: number; bars: { time: number; number: number }[]; chords: Chord[] };

export type SheetLayout = {
  /** Staff space: the gap between two staff lines, in CSS pixels. Everything scales from it. */
  space: number;
  staves: Staff[];
  systemHeight: number;
  left: number;
  right: number;
  lines: SheetLine[];
  beatSeconds: number;
  beatsPerBar: number;
};

export const MUSIC_FONT = '"Noto Music", "Apple Symbols", "Segoe UI Symbol", serif';
const TREBLE_CLEF = '\u{1D11E}';
const BASS_CLEF = '\u{1D122}';
const SHARP = '♯';

/** Target width of one beat. Lines hold as many whole bars as fit at about this spacing. */
const PIXELS_PER_BEAT = 52;
const CHORD_WINDOW = 0.04;
const DURATIONS = [4, 3, 2, 1.5, 1, 0.75, 0.5, 0.25];

const COLORS = {
  background: '#11131a',
  staff: 'rgba(232,230,224,0.42)',
  ink: '#e8e6e0',
  awaited: '#4fa3ff',
  halo: 'rgba(79,163,255,0.28)',
  hit: '#3ddc84',
  missed: '#ff7a8a',
  muted: '#7a808c',
  playhead: 'rgba(79,163,255,0.55)',
};

// ---------- pitch to staff position ----------

const STEP_OF = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];
const IS_SHARP = [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0];

/** White-key index counted from C-1: C4 is 35, D4 is 36. Sharps share their natural's step. */
export function diatonic(midi: number): number {
  return (Math.floor(midi / 12) - 1) * 7 + STEP_OF[midi % 12];
}

export const isSharp = (midi: number) => IS_SHARP[midi % 12] === 1;

/** Half-spaces above the staff's bottom line: E4 on treble and G2 on bass are 0. */
export function staffPosition(midi: number, staff: Staff): number {
  return diatonic(midi) - (staff === 'treble' ? diatonic(64) : diatonic(43));
}

/** A length in beats, snapped to a value notation can show. */
export function noteValue(beats: number): number {
  return DURATIONS.reduce((best, value) => (Math.abs(value - beats) < Math.abs(best - beats) ? value : best));
}

// ---------- layout ----------

function median(values: number[], fallback: number): number {
  if (!values.length) return fallback;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

export function layoutSheet(song: Song, width: number, areaHeight: number): SheetLayout {
  const staves: Staff[] = [];
  if (song.notes.some((note) => note.hand === 'right')) staves.push('treble');
  if (song.notes.some((note) => note.hand === 'left')) staves.push('bass');
  if (!staves.length) staves.push('treble');

  // Room above and below each staff for ledger lines, and a gap between the two.
  const units = staves.length === 2 ? 22 : 12;
  const space = Math.max(6, Math.min(11, areaHeight / (units * 1.45)));
  const systemHeight = units * space;
  const left = 10 + space * 8;
  const right = width - 12;

  const gaps = song.beats.slice(1).map((line, index) => line.time - song.beats[index].time).filter((gap) => gap > 0);
  const beatSeconds = median(gaps, 0.5);
  const barIndexes = song.beats.flatMap((line, index) => (line.bar ? [index] : []));
  const beatsPerBar = barIndexes.length > 1 ? barIndexes[1] - barIndexes[0] : 4;

  const songEnd = song.notes.reduce((end, note) => Math.max(end, note.time + note.duration), 0);
  let bars = song.beats.filter((line) => line.bar).map((line) => ({ time: line.time, number: line.bar }));
  if (bars.length < 2) {
    bars = [];
    for (let time = 0, number = 1; time < songEnd + beatSeconds; time += beatSeconds * 4, number++) {
      bars.push({ time, number });
    }
  }
  // Bars that end before the first note are lead-in, not music.
  const firstNote = song.notes[0]?.time ?? 0;
  while (bars.length > 1 && bars[1].time <= firstNote) bars.shift();

  const barsPerLine = Math.max(1, Math.floor((right - left) / (beatsPerBar * PIXELS_PER_BEAT)));
  const barSeconds = beatSeconds * beatsPerBar;

  const lines: SheetLine[] = [];
  for (let index = 0; index < bars.length && bars[index].time < songEnd; index += barsPerLine) {
    const start = bars[index].time;
    const end = bars[index + barsPerLine]?.time ?? start + barsPerLine * barSeconds;
    lines.push({ start, end, bars: bars.slice(index, index + barsPerLine), chords: [] });
  }
  if (!lines.length) lines.push({ start: 0, end: Math.max(songEnd, barSeconds), bars: [{ time: 0, number: 1 }], chords: [] });

  for (const note of song.notes) {
    const line = lines[lineIndexAt(lines, note.time)];
    const staff: Staff = staves.length === 1 ? staves[0] : note.hand === 'left' ? 'bass' : 'treble';
    const chord = line.chords.find((c) => c.staff === staff && Math.abs(c.time - note.time) <= CHORD_WINDOW);
    if (chord) chord.notes.push(note);
    else line.chords.push({ time: note.time, staff, notes: [note] });
  }

  return { space, staves, systemHeight, left, right, lines, beatSeconds, beatsPerBar };
}

export function lineIndexAt(lines: SheetLine[], time: number): number {
  let index = 0;
  while (index + 1 < lines.length && lines[index + 1].start <= time + 1e-6) index++;
  return index;
}

/** Which line is in focus, eased so a new line slides up rather than snapping. */
export class SheetView {
  scroll = 0;
  private layout?: SheetLayout;
  private layoutKey = '';
  private layoutSong?: Song;

  layoutFor(song: Song, width: number, areaHeight: number): SheetLayout {
    const key = `${Math.round(width)}x${Math.round(areaHeight)}`;
    if (!this.layout || song !== this.layoutSong || key !== this.layoutKey) {
      this.layout = layoutSheet(song, width, areaHeight);
      this.layoutSong = song;
      this.layoutKey = key;
    }
    return this.layout;
  }

  update(layout: SheetLayout, clock: number, deltaSeconds: number) {
    const target = lineIndexAt(layout.lines, Math.max(0, clock));
    const step = 1 - Math.exp(-7 * deltaSeconds);
    this.scroll += (target - this.scroll) * step;
    if (Math.abs(target - this.scroll) < 0.002) this.scroll = target;
  }

  reset() {
    this.scroll = 0;
  }
}

// ---------- drawing ----------

export type SheetState = {
  layout: SheetLayout;
  scroll: number;
  clock: number;
  /** Notes the player is asked for; the other hand's notes are shown faded. */
  played: Set<Note>;
  statusOf: (note: Note) => 'pending' | 'hit' | 'missed';
  awaited: Note[];
};

export function drawSheet(ctx: CanvasRenderingContext2D, width: number, areaHeight: number, state: SheetState) {
  const { layout } = state;
  ctx.save();
  ctx.fillStyle = COLORS.background;
  ctx.fillRect(0, 0, width, areaHeight);
  ctx.beginPath();
  ctx.rect(0, 0, width, areaHeight);
  ctx.clip();

  const awaited = new Set(state.awaited);
  const topPadding = layout.space * 0.5;
  const first = Math.max(0, Math.floor(state.scroll) - 1);

  for (let index = first; index < layout.lines.length; index++) {
    const y = topPadding + (index - state.scroll) * layout.systemHeight;
    if (y > areaHeight) break;
    if (y + layout.systemHeight < 0) continue;

    // The focused line is solid; the next waits half-lit; the rest fade further.
    const distance = Math.abs(index - state.scroll);
    ctx.globalAlpha = Math.max(0.14, 1 - distance * 0.58);
    drawSystem(ctx, layout, layout.lines[index], index, y, state, awaited);
  }
  ctx.restore();
}

function drawSystem(
  ctx: CanvasRenderingContext2D,
  layout: SheetLayout,
  line: SheetLine,
  index: number,
  y: number,
  state: SheetState,
  awaited: Set<Note>,
) {
  const { space: s, left, right } = layout;
  const tops = new Map<Staff, number>();
  layout.staves.forEach((staff, order) => tops.set(staff, y + 4 * s + order * 10 * s));
  const systemTop = y + 4 * s;
  const systemBottom = systemTop + (layout.staves.length === 2 ? 14 : 4) * s;

  const pad = s * 1.6;
  const xOf = (time: number) => left + pad + ((time - line.start) / (line.end - line.start)) * (right - left - 2 * pad);

  // Staff lines, clefs, and on the first line the time signature.
  ctx.strokeStyle = COLORS.staff;
  ctx.lineWidth = 1;
  for (const [staff, top] of tops) {
    for (let row = 0; row < 5; row++) {
      ctx.beginPath();
      ctx.moveTo(8, top + row * s + 0.5);
      ctx.lineTo(right, top + row * s + 0.5);
      ctx.stroke();
    }
    ctx.fillStyle = COLORS.ink;
    if (staff === 'treble') drawGlyph(ctx, TREBLE_CLEF, MUSIC_FONT, 12, top - 1.7 * s, 7.4 * s);
    else drawGlyph(ctx, BASS_CLEF, MUSIC_FONT, 12, top + 0.05 * s, 3.3 * s);
    if (index === 0) {
      ctx.font = `700 ${2.3 * s}px Georgia, "Times New Roman", serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(layout.beatsPerBar), 10 + s * 6.4, top + s);
      ctx.fillText('4', 10 + s * 6.4, top + 3 * s);
      ctx.textAlign = 'start';
      ctx.textBaseline = 'alphabetic';
    }
  }

  // Bar lines, the system's opening line, and bar numbers.
  ctx.strokeStyle = COLORS.staff;
  const barLine = (x: number, weight = 1) => {
    ctx.lineWidth = weight;
    ctx.beginPath();
    ctx.moveTo(x, systemTop);
    ctx.lineTo(x, systemBottom);
    ctx.stroke();
  };
  barLine(8, 1.5);
  ctx.font = `${Math.max(9, s * 1.1)}px ui-monospace, monospace`;
  ctx.fillStyle = COLORS.muted;
  line.bars.forEach((bar, order) => {
    const x = order === 0 ? left : xOf(bar.time) - pad * 0.55;
    if (order > 0) barLine(x);
    ctx.fillText(String(bar.number), x + 2, systemTop - 1.2 * s);
  });
  barLine(right, index === layout.lines.length - 1 ? 3 : 1);

  // Where the music is now, on the line being played.
  if (state.clock >= line.start && state.clock < line.end) {
    ctx.strokeStyle = COLORS.playhead;
    ctx.lineWidth = 2;
    ctx.beginPath();
    const x = xOf(state.clock);
    ctx.moveTo(x, systemTop - 2 * s);
    ctx.lineTo(x, systemBottom + 2 * s);
    ctx.stroke();
  }

  for (const chord of line.chords) {
    drawChord(ctx, layout, chord, xOf(chord.time), tops.get(chord.staff)!, state, awaited);
  }
}

function colorOf(note: Note, state: SheetState, awaited: Set<Note>): string {
  if (awaited.has(note)) return COLORS.awaited;
  const status = state.statusOf(note);
  if (status === 'hit') return COLORS.hit;
  if (status === 'missed') return COLORS.missed;
  return COLORS.ink;
}

function drawChord(
  ctx: CanvasRenderingContext2D,
  layout: SheetLayout,
  chord: Chord,
  x: number,
  top: number,
  state: SheetState,
  awaited: Set<Note>,
) {
  const s = layout.space;
  const bottomLine = top + 4 * s;
  const yOf = (position: number) => bottomLine - (position * s) / 2;
  const notes = [...chord.notes].sort((a, b) => a.midi - b.midi);
  const positions = notes.map((note) => staffPosition(note.midi, chord.staff));
  const value = noteValue(notes[0].duration / layout.beatSeconds);
  const stemUp = positions.reduce((sum, p) => sum + p, 0) / positions.length < 4;
  const headWidth = 1.3 * s;

  const baseAlpha = ctx.globalAlpha;
  const faded = notes.every((note) => !state.played.has(note));
  if (faded) ctx.globalAlpha = baseAlpha * 0.35;

  // Ledger lines for anything above or below the staff.
  ctx.strokeStyle = COLORS.ink;
  ctx.lineWidth = 1;
  const low = Math.min(...positions);
  const high = Math.max(...positions);
  for (let p = -2; p >= low; p -= 2) ledger(ctx, x, yOf(p), headWidth);
  for (let p = 10; p <= high; p += 2) ledger(ctx, x, yOf(p), headWidth);

  // Seconds (C and D together) cannot share a column: the upper one steps aside.
  const shifted = positions.map((p, i) => i > 0 && p - positions[i - 1] === 1);
  for (let i = 1; i < shifted.length; i++) if (shifted[i - 1]) shifted[i] = false;

  notes.forEach((note, i) => {
    const headX = x + (shifted[i] ? (stemUp ? headWidth * 0.95 : -headWidth * 0.95) : 0);
    const headY = yOf(positions[i]);
    const color = colorOf(note, state, awaited);

    if (awaited.has(note)) {
      ctx.fillStyle = COLORS.halo;
      ctx.beginPath();
      ctx.arc(headX, headY, s * 1.25, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.beginPath();
    ctx.ellipse(headX, headY, 0.64 * s, 0.46 * s, -0.35, 0, Math.PI * 2);
    if (value >= 2) {
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1.2, s * 0.18);
      ctx.stroke();
    } else {
      ctx.fillStyle = color;
      ctx.fill();
    }

    if (isSharp(note.midi)) {
      ctx.fillStyle = color;
      drawGlyph(ctx, SHARP, 'system-ui, sans-serif', headX - 1.9 * s, headY - 1.3 * s, 2.6 * s);
    }
    if (value === 3 || value === 1.5 || value === 0.75) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(headX + 1.05 * s, headY - (positions[i] % 2 === 0 ? s * 0.5 : 0), s * 0.17, 0, Math.PI * 2);
      ctx.fill();
    }
  });

  // Finger numbers: above the treble staff and below the bass, clear of the stem.
  const fingered = notes.filter((note) => note.finger);
  if (fingered.length) {
    ctx.font = `600 ${Math.max(9, s * 1.15)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    const above = chord.staff === 'treble';
    const anchor = above
      ? Math.min(top - 0.8 * s, yOf(high) - (stemUp && value < 4 ? 4.4 : 1.5) * s)
      : Math.max(bottomLine + 2 * s, yOf(low) + (!stemUp && value < 4 ? 5 : 2.2) * s);
    // Highest note's finger on top in both cases, so the stack reads like the chord.
    [...fingered].reverse().forEach((note, order) => {
      const color = colorOf(note, state, awaited);
      ctx.fillStyle = color === COLORS.ink ? COLORS.muted : color;
      const offset = above ? -(fingered.length - 1 - order) : order;
      ctx.fillText(String(note.finger), x, anchor + offset * s * 1.25);
    });
    ctx.textAlign = 'start';
  }

  // One stem for the whole chord, with flags for eighths and sixteenths.
  if (value < 4) {
    const chordColor = notes.some((note) => awaited.has(note))
      ? COLORS.awaited
      : notes.every((note) => state.statusOf(note) === 'hit')
        ? COLORS.hit
        : COLORS.ink;
    const stemX = stemUp ? x + 0.6 * s : x - 0.6 * s;
    const from = stemUp ? yOf(low) : yOf(high);
    const tip = stemUp ? yOf(high) - 3.5 * s : yOf(low) + 3.5 * s;
    ctx.strokeStyle = chordColor;
    ctx.lineWidth = Math.max(1, s * 0.13);
    ctx.beginPath();
    ctx.moveTo(stemX, from);
    ctx.lineTo(stemX, tip);
    ctx.stroke();

    const flags = value <= 0.25 ? 2 : value <= 0.75 ? 1 : 0;
    for (let flag = 0; flag < flags; flag++) {
      const startY = tip + (stemUp ? 1 : -1) * flag * s * 0.9;
      ctx.beginPath();
      ctx.moveTo(stemX, startY);
      ctx.quadraticCurveTo(stemX + s * 1.3, startY + (stemUp ? 1.3 : -1.3) * s, stemX + s * 0.9, startY + (stemUp ? 2.6 : -2.6) * s);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = baseAlpha;
}

function ledger(ctx: CanvasRenderingContext2D, x: number, y: number, headWidth: number) {
  ctx.beginPath();
  ctx.moveTo(x - headWidth * 0.95, y + 0.5);
  ctx.lineTo(x + headWidth * 0.95, y + 0.5);
  ctx.stroke();
}

/**
 * Draw a glyph scaled to fill a box, whatever the font's own metrics are. Music fonts disagree
 * wildly about where a clef sits on its baseline, so measuring is the only reliable placement.
 */
const glyphScale = new Map<string, { ascent: number; height: number }>();
function drawGlyph(ctx: CanvasRenderingContext2D, glyph: string, font: string, x: number, boxTop: number, boxHeight: number) {
  const key = `${glyph}|${font}`;
  let metrics = glyphScale.get(key);
  if (!metrics) {
    ctx.font = `100px ${font}`;
    const measured = ctx.measureText(glyph);
    metrics = {
      ascent: measured.actualBoundingBoxAscent,
      height: measured.actualBoundingBoxAscent + measured.actualBoundingBoxDescent,
    };
    // Only remember real measurements: the music font may still be loading.
    if (metrics.height > 0 && document.fonts?.check?.(`20px ${font}`)) glyphScale.set(key, metrics);
  }
  if (metrics.height <= 0) return;
  const size = (100 * boxHeight) / metrics.height;
  ctx.font = `${size}px ${font}`;
  ctx.fillText(glyph, x, boxTop + (metrics.ascent * size) / 100);
}
