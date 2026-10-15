import { isSounding, type NoteSource } from './input';
import { chordGroups, type Note, type Song } from './song';

export type Mode = 'wait' | 'flow';
export type HandFilter = 'both' | 'right' | 'left';
export type NoteStatus = 'pending' | 'hit' | 'missed';

/** Floored by the detector's 371 ms analysis window. Generous on purpose: this is a lesson. */
const HIT_WINDOW = 0.35;
const LEAD_IN = 2;
/** A key re-struck on a still-ringing string shows up as a jump in level, not a fresh onset. */
const RESTRIKE_RISE = 0.35;

export class Game {
  clock = -LEAD_IN;
  tempo = 1;
  hits = 0;
  misses = 0;
  /** Every note of the chosen hands, optional ones included: what is drawn and heard. */
  notes: Note[] = [];
  /** The notes the player is asked for: what wait mode holds on and the score counts. */
  required: Note[] = [];

  private status = new Map<Note, NoteStatus>();
  private groups: Note[][] = [];
  private groupIndex = 0;
  private firstUnresolved = 0;
  private soundedUpTo = 0;
  private previousLevel = new Map<number, number>();
  /**
   * Keys of the chord just played. Each has to be let go, or audibly struck again, before it
   * counts for the next chord; otherwise holding E passes "E E E" in one press.
   */
  private needsRestrike = new Set<number>();

  /** Fires as the clock crosses each note, so the player hears the target. */
  onNoteReached: (note: Note) => void = () => {};

  constructor(
    public song: Song,
    public mode: Mode,
    public handFilter: HandFilter,
  ) {
    this.reset();
  }

  reset() {
    this.notes = this.song.notes.filter(
      (note) => this.handFilter === 'both' || note.hand === this.handFilter,
    );
    this.required = this.notes.filter((note) => !note.optional);
    this.groups = chordGroups(this.required);
    this.groupIndex = 0;
    this.firstUnresolved = 0;
    this.soundedUpTo = 0;
    this.clock = -LEAD_IN;
    this.hits = 0;
    this.misses = 0;
    this.status.clear();
    this.previousLevel.clear();
    this.needsRestrike.clear();
  }

  statusOf = (note: Note): NoteStatus => this.status.get(note) ?? 'pending';

  get finished(): boolean {
    return this.mode === 'wait'
      ? this.groupIndex >= this.groups.length
      : this.required.length > 0 && this.hits + this.misses >= this.required.length;
  }

  /** What the player is being asked for right now: drives key highlights and level meters. */
  get awaited(): Note[] {
    if (this.mode === 'wait') return this.groups[this.groupIndex] ?? [];
    return this.required.filter(
      (note) => this.statusOf(note) === 'pending' && Math.abs(note.time - this.clock) <= HIT_WINDOW,
    );
  }

  notesNear(secondsAhead: number): Note[] {
    return this.notes.filter(
      (note) => note.time + note.duration > this.clock - 0.5 && note.time < this.clock + secondsAhead,
    );
  }

  tick(deltaSeconds: number, source: NoteSource) {
    source.refresh();
    const scaledDelta = deltaSeconds * this.tempo;
    if (this.mode === 'wait') this.advanceWaitMode(scaledDelta, source);
    else this.advanceFlowMode(scaledDelta, source);
    this.soundNotesReached();
    this.rememberLevels(source);
  }

  /** The clock stops dead at the next chord until every note in it is sounding together. */
  private advanceWaitMode(delta: number, source: NoteSource) {
    for (const midi of [...this.needsRestrike]) {
      const level = source.level(midi);
      const previous = this.previousLevel.get(midi) ?? 0;
      if (level < 1 || level > previous + RESTRIKE_RISE) this.needsRestrike.delete(midi);
    }

    const group = this.groups[this.groupIndex];
    if (!group) {
      this.clock += delta;
      return;
    }

    if (this.clock < group[0].time) {
      this.clock = Math.min(group[0].time, this.clock + delta);
      return;
    }

    if (group.every((note) => isSounding(source, note.midi) && !this.needsRestrike.has(note.midi))) {
      for (const note of group) {
        this.status.set(note, 'hit');
        this.hits++;
      }
      this.needsRestrike = new Set(group.map((note) => note.midi));
      this.groupIndex++;
    }
  }

  private advanceFlowMode(delta: number, source: NoteSource) {
    this.clock += delta;

    for (let index = this.firstUnresolved; index < this.required.length; index++) {
      const note = this.required[index];
      if (note.time - this.clock > HIT_WINDOW) break;

      if (this.statusOf(note) !== 'pending') {
        if (index === this.firstUnresolved) this.firstUnresolved++;
        continue;
      }

      if (this.clock - note.time > HIT_WINDOW) {
        this.status.set(note, 'missed');
        this.misses++;
        if (index === this.firstUnresolved) this.firstUnresolved++;
        continue;
      }

      if (this.isOnset(note.midi, source)) {
        this.status.set(note, 'hit');
        this.hits++;
      }
    }
  }

  private soundNotesReached() {
    while (this.soundedUpTo < this.notes.length && this.notes[this.soundedUpTo].time <= this.clock) {
      const note = this.notes[this.soundedUpTo++];
      this.onNoteReached(note);
    }
  }

  private isOnset(midi: number, source: NoteSource): boolean {
    const level = source.level(midi);
    if (level < 1) return false;
    const previous = this.previousLevel.get(midi) ?? 0;
    return previous < 1 || level > previous + RESTRIKE_RISE;
  }

  /** Kept fresh for notes near the clock so a decaying string does not look like a held key. */
  private rememberLevels(source: NoteSource) {
    for (const note of this.notes) {
      if (Math.abs(note.time - this.clock) > 1) continue;
      this.previousLevel.set(note.midi, source.level(note.midi));
    }
  }
}
