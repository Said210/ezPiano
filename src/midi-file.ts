import { Midi } from '@tonejs/midi';
import { beatLines, buildTimeline, steadyTempo, type BeatLine, type Song } from './song';

type TicksToSeconds = (ticks: number) => number;

/**
 * The only place the MIDI file format is understood. Everything else works on a timeline.
 *
 * A file whose tempo map changes comes back laid out at one steady tempo, with the original
 * timing kept alongside as `asPerformed`. A file with a single tempo is the same either way.
 */
export function parseMidiFile(name: string, data: ArrayBuffer): Song {
  const file = new Midi(data);
  const performed = timeline(file, name, (ticks) => file.header.ticksToSeconds(ticks));

  const distinctTempos = new Set(file.header.tempos.map((tempo) => Math.round(tempo.bpm * 10)));
  if (distinctTempos.size <= 1 || !file.durationTicks || !file.duration) return performed;

  const steady = steadyTempo(file.durationTicks, file.duration, file.header.ppq);
  return { ...timeline(file, name, steady.ticksToSeconds), asPerformed: performed };
}

function timeline(file: Midi, name: string, toSeconds: TicksToSeconds): Song {
  const tracks = file.tracks.map((track) =>
    track.notes.map((note) => {
      const start = toSeconds(note.ticks);
      return {
        midi: note.midi,
        time: start,
        duration: toSeconds(note.ticks + note.durationTicks) - start,
        velocity: note.velocity,
      };
    }),
  );
  return buildTimeline(name, tracks, beatLinesOf(file, toSeconds));
}

// ponytail: first time signature only. A piece that changes metre keeps the original bar
// length; carry the full signature list if that ever comes up.
function beatLinesOf(file: Midi, toSeconds: TicksToSeconds): BeatLine[] {
  const [count, unit] = file.header.timeSignatures[0]?.timeSignature ?? [4, 4];
  // Beats here are quarter notes, so 6/8 is three of them to the bar, not six.
  const beatsPerBar = Math.max(1, Math.round((count * 4) / unit));
  return beatLines(toSeconds, file.header.ppq, beatsPerBar, toSeconds(file.durationTicks) + 2);
}
