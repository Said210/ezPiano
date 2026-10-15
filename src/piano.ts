import type { Trail } from './freeplay';
import { isBlackKey, noteName, type BeatLine, type Note, type Song } from './song';

export type KeyBox = { x: number; width: number; black: boolean };
export type Keybed = Map<number, KeyBox>;

export const PIXELS_PER_SECOND = 190;

/** Full size on a desktop; on a phone held sideways it gives up some height to the notes. */
export function keybedHeight(canvasHeight: number): number {
  return Math.round(Math.min(170, Math.max(96, canvasHeight * 0.45)));
}

const BLACK_KEY_WIDTH_RATIO = 0.62;
/** How far down the keybed the black keys reach. */
const BLACK_KEY_DEPTH = 0.62;
const COLORS = {
  background: '#11131a',
  white: '#f2f0ea',
  black: '#1b1d25',
  right: '#4fa3ff',
  left: '#ffb24f',
  hit: '#3ddc84',
  missed: '#5a2a33',
  awaited: '#2f6fb0',
  hitLine: '#ffffff',
  pressedWhite: '#9ecbff',
  finger: 'rgba(6,18,31,0.85)',
  pressedBlack: '#3d7fc4',
  keyLabel: '#7a808c',
  blackKeyLabel: '#c4c8d2',
  beatLine: 'rgba(255,255,255,0.06)',
  barLine: 'rgba(255,255,255,0.20)',
  barLabel: '#5b6170',
  noteEdge: 'rgba(0,0,0,0.55)',
};

export function whiteKeyCount(range: [number, number]): number {
  let count = 0;
  for (let midi = range[0]; midi <= range[1]; midi++) if (!isBlackKey(midi)) count++;
  return count;
}

/**
 * Key positions in screen pixels. Zoomed in, the keybed is `zoom` screens wide and `offset`
 * pixels of it are scrolled off to the left, so some keys sit partly or wholly off screen.
 */
export function buildKeybed(
  range: [number, number],
  width: number,
  view: { zoom: number; offset: number } = { zoom: 1, offset: 0 },
): Keybed {
  const whiteKeys: number[] = [];
  for (let midi = range[0]; midi <= range[1]; midi++) {
    if (!isBlackKey(midi)) whiteKeys.push(midi);
  }

  const whiteWidth = (width * view.zoom) / whiteKeys.length;
  const keybed: Keybed = new Map();
  whiteKeys.forEach((midi, index) => {
    keybed.set(midi, { x: index * whiteWidth - view.offset, width: whiteWidth, black: false });
  });

  // Every black key has a white key a semitone below it, already placed above.
  for (let midi = range[0]; midi <= range[1]; midi++) {
    if (!isBlackKey(midi)) continue;
    const whiteBelow = keybed.get(midi - 1);
    if (!whiteBelow) continue;
    const blackWidth = whiteWidth * BLACK_KEY_WIDTH_RATIO;
    keybed.set(midi, { x: whiteBelow.x + whiteWidth - blackWidth / 2, width: blackWidth, black: true });
  }
  return keybed;
}

export type DrawState = {
  song: Song;
  keybed: Keybed;
  clock: number;
  visibleNotes: Note[];
  statusOf: (note: Note) => 'pending' | 'hit' | 'missed';
  awaited: Note[];
  levelOf: (midi: number) => number;
  /** Keys being pressed right now, when the input knows (keyboard, MIDI, touch). */
  pressed?: Set<number>;
  /** Text to print on a key, such as the computer-keyboard letter that plays it. */
  keyLabel?: (midi: number) => string | undefined;
  /** Keys a lesson is pointing at, lit like the awaited ones. */
  highlight?: number[];
};

/** The key under a point on the canvas, black keys first because they sit on top. */
export function keyAt(keybed: Keybed, x: number, y: number, width: number, height: number): number | undefined {
  const hitLineY = height - keybedHeight(height);
  if (y < hitLineY || y > height || x < 0 || x > width) return undefined;

  const blackKeyBottom = hitLineY + (height - hitLineY) * BLACK_KEY_DEPTH;
  if (y <= blackKeyBottom) {
    for (const [midi, key] of keybed) {
      if (key.black && x >= key.x && x < key.x + key.width) return midi;
    }
  }
  for (const [midi, key] of keybed) {
    if (!key.black && x >= key.x && x < key.x + key.width) return midi;
  }
  return undefined;
}

export function draw(ctx: CanvasRenderingContext2D, width: number, height: number, state: DrawState) {
  const hitLineY = height - keybedHeight(height);

  ctx.fillStyle = COLORS.background;
  ctx.fillRect(0, 0, width, height);
  drawOctaveGuides(ctx, state.keybed, hitLineY);
  drawBeatGrid(ctx, width, hitLineY, state.clock, state.song.beats);

  for (const note of state.visibleNotes) {
    const key = state.keybed.get(note.midi);
    if (!key) continue;

    const bottom = hitLineY - (note.time - state.clock) * PIXELS_PER_SECOND;
    const noteHeight = Math.max(8, note.duration * PIXELS_PER_SECOND);
    const top = bottom - noteHeight;
    if (bottom < 0 || top > hitLineY) continue;

    const status = state.statusOf(note);
    ctx.fillStyle =
      status === 'hit' ? COLORS.hit : status === 'missed' ? COLORS.missed : note.hand === 'left' ? COLORS.left : COLORS.right;
    roundedRect(ctx, key.x + 2, top, key.width - 4, Math.min(noteHeight, bottom), 5);
    ctx.fill();
    // An outline so a run of repeated notes reads as separate blocks, not one long bar.
    ctx.strokeStyle = COLORS.noteEdge;
    ctx.lineWidth = 1;
    ctx.stroke();

    // Which finger plays it, at the leading edge where the eye is when the note arrives.
    if (note.finger && noteHeight >= 16 && key.width >= 14) {
      ctx.fillStyle = COLORS.finger;
      ctx.font = '700 12px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(String(note.finger), key.x + key.width / 2, bottom - 5);
      ctx.textAlign = 'start';
    }
  }

  drawHitLine(ctx, width, hitLineY);
  drawKeybed(ctx, state, hitLineY, height);
  drawLevelMeters(ctx, state, hitLineY);
}

/** Only the keybed, for views that draw their own picture above it, like the sheet music. */
export function drawKeyboard(ctx: CanvasRenderingContext2D, width: number, height: number, state: DrawState) {
  const hitLineY = height - keybedHeight(height);
  ctx.fillStyle = COLORS.background;
  ctx.fillRect(0, hitLineY, width, height - hitLineY);
  drawKeybed(ctx, state, hitLineY, height);
  drawHitLine(ctx, width, hitLineY);
}

export type FreePlayState = {
  keybed: Keybed;
  clock: number;
  trails: Trail[];
  pressed?: Set<number>;
  keyLabel?: (midi: number) => string | undefined;
};

/** Free play: bars rise from the keys you play instead of falling toward them. */
export function drawFreePlay(ctx: CanvasRenderingContext2D, width: number, height: number, state: FreePlayState) {
  const hitLineY = height - keybedHeight(height);

  ctx.fillStyle = COLORS.background;
  ctx.fillRect(0, 0, width, height);
  drawOctaveGuides(ctx, state.keybed, hitLineY);

  for (const trail of state.trails) {
    const key = state.keybed.get(trail.midi);
    if (!key) continue;
    const bottom = hitLineY - (state.clock - (trail.end ?? state.clock)) * PIXELS_PER_SECOND;
    const top = hitLineY - (state.clock - trail.start) * PIXELS_PER_SECOND;
    if (bottom < 0) continue;

    ctx.fillStyle = trail.end === undefined ? COLORS.hit : trail.midi < 60 ? COLORS.left : COLORS.right;
    roundedRect(ctx, key.x + 2, Math.max(0, top), key.width - 4, Math.max(6, bottom - Math.max(0, top)), 5);
    ctx.fill();
    ctx.strokeStyle = COLORS.noteEdge;
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  drawHitLine(ctx, width, hitLineY);
  drawKeybed(
    ctx,
    {
      song: { name: '', notes: [], range: [0, 0], beats: [] },
      keybed: state.keybed,
      clock: state.clock,
      visibleNotes: [],
      statusOf: () => 'pending',
      awaited: [],
      levelOf: () => 0,
      pressed: state.pressed,
      keyLabel: state.keyLabel,
    },
    hitLineY,
    height,
  );
}

/** The pulse made visible: you can see the speed and count notes against the bar. */
function drawBeatGrid(
  ctx: CanvasRenderingContext2D,
  width: number,
  hitLineY: number,
  clock: number,
  beats: BeatLine[],
) {
  const topOfScreen = clock + hitLineY / PIXELS_PER_SECOND;
  ctx.font = '10px ui-monospace, monospace';

  for (const line of beats) {
    if (line.time < clock || line.time > topOfScreen) continue;
    const y = hitLineY - (line.time - clock) * PIXELS_PER_SECOND;

    ctx.strokeStyle = line.bar ? COLORS.barLine : COLORS.beatLine;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(width, y + 0.5);
    ctx.stroke();

    if (line.bar) {
      ctx.fillStyle = COLORS.barLabel;
      ctx.fillText(String(line.bar), 4, y - 4);
    }
  }
}

function drawOctaveGuides(ctx: CanvasRenderingContext2D, keybed: Keybed, hitLineY: number) {
  ctx.strokeStyle = 'rgba(255,255,255,0.07)';
  ctx.lineWidth = 1;
  for (const [midi, key] of keybed) {
    if (midi % 12 !== 0) continue;
    ctx.beginPath();
    ctx.moveTo(key.x, 0);
    ctx.lineTo(key.x, hitLineY);
    ctx.stroke();
  }
}

function drawHitLine(ctx: CanvasRenderingContext2D, width: number, hitLineY: number) {
  ctx.strokeStyle = COLORS.hitLine;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, hitLineY);
  ctx.lineTo(width, hitLineY);
  ctx.stroke();
}

function drawKeybed(ctx: CanvasRenderingContext2D, state: DrawState, hitLineY: number, height: number) {
  const awaitedKeys = new Set([...state.awaited.map((note) => note.midi), ...(state.highlight ?? [])]);
  const keyHeight = height - hitLineY;

  const fillFor = (midi: number, black: boolean) => {
    const pressed = state.pressed?.has(midi);
    if (pressed && awaitedKeys.has(midi)) return COLORS.hit;
    if (pressed) return black ? COLORS.pressedBlack : COLORS.pressedWhite;
    if (awaitedKeys.has(midi)) return COLORS.awaited;
    return black ? COLORS.black : COLORS.white;
  };

  for (const [midi, key] of state.keybed) {
    if (key.black) continue;
    ctx.fillStyle = fillFor(midi, false);
    ctx.fillRect(key.x, hitLineY, key.width - 1, keyHeight);
    if (midi % 12 === 0) {
      ctx.fillStyle = '#9aa0ad';
      ctx.font = '10px system-ui, sans-serif';
      ctx.fillText(noteName(midi), key.x + 3, height - 6);
    }
  }

  for (const [midi, key] of state.keybed) {
    if (!key.black) continue;
    ctx.fillStyle = fillFor(midi, true);
    ctx.fillRect(key.x, hitLineY, key.width, keyHeight * BLACK_KEY_DEPTH);
  }

  if (state.keyLabel) drawKeyLabels(ctx, state, hitLineY, height);
}

/** The letter to type, printed on each key it plays, so nobody has to memorise the layout. */
function drawKeyLabels(ctx: CanvasRenderingContext2D, state: DrawState, hitLineY: number, height: number) {
  ctx.textAlign = 'center';
  ctx.font = '600 11px system-ui, sans-serif';
  const blackKeyBottom = hitLineY + (height - hitLineY) * BLACK_KEY_DEPTH;

  for (const [midi, key] of state.keybed) {
    const label = state.keyLabel!(midi);
    if (!label || key.width < 12) continue;
    ctx.fillStyle = key.black ? COLORS.blackKeyLabel : COLORS.keyLabel;
    ctx.fillText(label, key.x + key.width / 2, key.black ? blackKeyBottom - 7 : height - 22);
  }
  ctx.textAlign = 'start';
}

/** Without this, every mic false negative is unexplainable. */
function drawLevelMeters(ctx: CanvasRenderingContext2D, state: DrawState, hitLineY: number) {
  const barWidth = 54;
  const barHeight = 8;
  state.awaited.forEach((note, index) => {
    const y = hitLineY - 24 - index * (barHeight + 12);
    const level = Math.min(1.4, state.levelOf(note.midi));

    ctx.fillStyle = '#e8e6e0';
    ctx.font = '11px ui-monospace, monospace';
    ctx.fillText(noteName(note.midi).padEnd(4), 10, y + barHeight);

    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(44, y, barWidth, barHeight);
    ctx.fillStyle = level >= 1 ? COLORS.hit : COLORS.awaited;
    ctx.fillRect(44, y, (barWidth * level) / 1.4, barHeight);

    // The threshold tick: bar past this line means the note counts as played.
    ctx.fillStyle = COLORS.hitLine;
    ctx.fillRect(44 + barWidth / 1.4, y - 2, 1, barHeight + 4);
  });
}

function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, Math.max(h, 1), r);
}
