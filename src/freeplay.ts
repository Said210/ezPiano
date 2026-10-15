/**
 * Free play: no lesson, just the piano. Every note you play leaves a bar that rises from its
 * key and drifts up the screen, so you can see what you just played.
 */

/** C2 to C7: wider than any lesson, zoom in to play. */
export const FREE_PLAY_RANGE: [number, number] = [36, 96];
/** Bars older than this have left the top of any screen. */
const TRAIL_LIFETIME = 12;

export type Trail = { midi: number; start: number; end?: number };

export class FreePlay {
  clock = 0;
  trails: Trail[] = [];
  private readonly sounding = new Map<number, Trail>();

  /** Advance the clock and follow the keys. Returns the notes struck this frame. */
  tick(deltaSeconds: number, down: Iterable<number>): number[] {
    this.clock += deltaSeconds;
    const now = new Set(down);
    const struck: number[] = [];

    for (const midi of now) {
      if (this.sounding.has(midi)) continue;
      const trail: Trail = { midi, start: this.clock };
      this.trails.push(trail);
      this.sounding.set(midi, trail);
      struck.push(midi);
    }
    for (const [midi, trail] of this.sounding) {
      if (now.has(midi)) continue;
      trail.end = this.clock;
      this.sounding.delete(midi);
    }

    this.trails = this.trails.filter(
      (trail) => trail.end === undefined || this.clock - trail.end < TRAIL_LIFETIME,
    );
    return struck;
  }
}
