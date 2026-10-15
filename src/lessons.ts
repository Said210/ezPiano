/**
 * Lecciones 101: a beginner course in Spanish, in the order most method books use (Alfred,
 * Faber): find your way round the keyboard, then posture and fingers, then rhythm and the
 * first tunes, before hands together, reading, scales and chords.
 *
 * Every chapter can be opened at any time; nothing is locked behind another. Chapters still
 * being written are listed with what they will cover and no steps.
 */
import { beatLines, buildTimeline, type RawNote, type Song } from './song';
import type { Step } from './tutorial';

export type Chapter = {
  number: number;
  title: string;
  summary: string;
  /** Empty while the chapter is still being written. */
  steps: Step[];
};

const LETTER: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** "C4" is middle C (60), "F#3" is 54. */
export function midiOf(name: string): number {
  const match = /^([A-G])([#b]?)(\d)$/.exec(name);
  if (!match) throw new Error(`not a note: ${name}`);
  const [, letter, accidental, octave] = match;
  const shift = accidental === '#' ? 1 : accidental === 'b' ? -1 : 0;
  return (Number(octave) + 1) * 12 + LETTER[letter] + shift;
}

/** One hand's part: note (or null for a rest), length in beats, and the finger to use. */
type Part = [note: string | null, beats: number, finger?: number][];

/**
 * A short exercise built from beats rather than a file. With two parts, the first is the right
 * hand and the second the left; a single part is split at middle C like any one-track file.
 */
export function exercise(name: string, bpm: number, beatsPerBar: number, ...parts: Part[]): Song {
  const secondsPerBeat = 60 / bpm;
  const tracks = parts.map((part) => {
    const notes: RawNote[] = [];
    let beat = 0;
    for (const [note, beats, finger] of part) {
      if (note) {
        notes.push({
          midi: midiOf(note),
          time: beat * secondsPerBeat,
          // A hair short of the full length, so repeated notes read as separate blocks.
          duration: beats * secondsPerBeat * 0.92,
          finger,
        });
      }
      beat += beats;
    }
    return notes;
  });
  const totalBeats = Math.max(...parts.map((part) => part.reduce((sum, [, beats]) => sum + beats, 0)));
  const grid = beatLines((beat) => beat * secondsPerBeat, 1, beatsPerBar, (totalBeats + 2) * secondsPerBeat);
  return buildTimeline(name, tracks, grid);
}

const quarters = (notes: string, fingers: number[] = []): Part =>
  notes.split(' ').map((note, index) => [note, 1, fingers[index]]);

const isNote = (pitchClass: number) => (probe: { loudest?: { midi: number; level: number } }) =>
  !!probe.loudest && probe.loudest.level >= 1 && probe.loudest.midi % 12 === pitchClass;

const finished = (probe: { finished: boolean }) => probe.finished;

// ---------- Capítulo 1 ----------

const keyboard: Step[] = [
  {
    title: 'Las teclas negras son tu mapa',
    body:
      'Mira las teclas negras: vienen en grupos de dos y de tres, una y otra vez a lo largo de ' +
      'todo el piano. Así te orientas en cualquier teclado, grande o pequeño. Arriba están ' +
      'iluminados un grupo de dos y uno de tres.',
    highlight: [61, 63, 66, 68, 70],
    next: 'Siguiente',
  },
  {
    title: 'Encuentra Do',
    body:
      'La tecla blanca justo a la izquierda de cada grupo de DOS teclas negras se llama Do ' +
      '(en inglés, C). Hay un Do en cada grupo, así que hay varios. Toca cualquiera.',
    highlight: [48, 60, 72],
    extras: ['heard'],
    done: isNote(0),
  },
  {
    title: 'Do central',
    body:
      'El Do más cercano al centro del piano es el Do central (C4). Es tu punto de partida para ' +
      'casi todo lo que viene: las dos manos se acomodan alrededor de él. Tócalo.',
    highlight: [60],
    extras: ['heard'],
    done: (probe) => !!probe.loudest && probe.loudest.level >= 1 && probe.loudest.midi === 60,
  },
  {
    title: 'Los nombres de las notas',
    body:
      'Las teclas blancas se llaman Do, Re, Mi, Fa, Sol, La, Si, y después vuelve a empezar en ' +
      'Do. En inglés son C, D, E, F, G, A, B; verás las dos formas, así que vale la pena ' +
      'aprenderlas juntas: Do = C, Re = D, Mi = E, Fa = F, Sol = G, La = A, Si = B.',
    highlight: [60, 62, 64, 65, 67, 69, 71],
    next: 'Siguiente',
  },
  {
    title: 'De Do a Do',
    body:
      'Toca las teclas blancas una por una, del Do central hasta el siguiente Do, y di el nombre ' +
      'de cada nota en voz alta. La música espera a que toques cada una.',
    song: () => exercise('De Do a Do', 70, 4, quarters('C4 D4 E4 F4 G4 A4 B4 C5')),
    done: finished,
  },
  {
    title: 'Encuentra Fa',
    body:
      'Fa (F) está justo a la izquierda de cada grupo de TRES teclas negras. Con Do y Fa ya ' +
      'puedes ubicar cualquier nota contando desde ahí. Toca cualquier Fa.',
    highlight: [53, 65, 77],
    extras: ['heard'],
    done: isNote(5),
  },
  {
    title: 'Saltos entre Do y Fa',
    body: 'Ahora brinca entre Do y Fa en distintas partes del teclado. Busca los grupos de negras antes de tocar.',
    song: () => exercise('Do y Fa', 60, 4, quarters('C4 F4 C5 F5 C5 F4 C4')),
    done: finished,
  },
  {
    title: '¡Capítulo 1 completo!',
    body:
      'Ya sabes orientarte: grupos de dos y de tres negras, Do a la izquierda del grupo de dos, ' +
      'Fa a la izquierda del de tres, y los siete nombres de las notas. En el siguiente capítulo ' +
      'pones la mano encima del teclado.',
    next: 'Terminar',
  },
];

// ---------- Capítulo 2 ----------

const fingers: Step[] = [
  {
    title: 'Siéntate bien',
    body:
      'Ajusta la banca para que tus antebrazos queden paralelos al piso cuando tus dedos tocan ' +
      'las teclas. Espalda recta pero relajada, pies apoyados, y siéntate en la mitad delantera ' +
      'de la banca, con el Do central frente a tu ombligo.',
    next: 'Siguiente',
  },
  {
    title: 'La mano curva',
    body:
      'Deja caer los brazos a los lados y luego súbelos al teclado sin cambiar la forma de la ' +
      'mano: queda curva, como si sostuvieras una pelota pequeña. Toca con la punta de los dedos ' +
      'y el pulgar con su costado. Hombros y muñecas sueltos.',
    next: 'Siguiente',
  },
  {
    title: 'Los dedos tienen número',
    body:
      'Pulgar = 1, índice = 2, medio = 3, anular = 4, meñique = 5. Es igual en las dos manos. ' +
      'A partir de ahora verás ese número sobre cada nota que cae: es el dedo con el que se toca.',
    next: 'Siguiente',
  },
  {
    title: 'Posición de Do, mano derecha',
    body:
      'Pon el pulgar (1) en Do central y deja un dedo en cada tecla blanca: 2 en Re, 3 en Mi, ' +
      '4 en Fa y 5 en Sol. Esta es la posición de Do. La mano no se mueve: cada dedo ya está ' +
      'sobre su nota.',
    highlight: [60, 62, 64, 65, 67],
    next: 'Siguiente',
  },
  {
    title: 'Cinco dedos, ida y vuelta',
    body: 'Sube de Do a Sol y regresa, un dedo por nota. Fíjate en el número de cada nota.',
    song: () =>
      exercise('Cinco dedos', 70, 4, [
        ...quarters('C4 D4 E4 F4 G4 F4 E4 D4', [1, 2, 3, 4, 5, 4, 3, 2]),
        ['C4', 2, 1],
      ]),
    hands: 'right',
    done: finished,
  },
  {
    title: 'Saltar dedos',
    body:
      'Ahora sin pasar por todas las teclas: 1-3-5, saltando una tecla cada vez. La mano sigue ' +
      'quieta en la posición de Do; solo cambian los dedos.',
    song: () =>
      exercise('Saltos', 70, 4, [
        ...quarters('C4 E4 G4 E4', [1, 3, 5, 3]),
        ...quarters('D4 F4 D4 F4', [2, 4, 2, 4]),
        ...quarters('E4 G4 E4 D4', [3, 5, 3, 2]),
        ['C4', 2, 1],
      ]),
    hands: 'right',
    done: finished,
  },
  {
    title: 'Posición de Do, mano izquierda',
    body:
      'La izquierda va una octava abajo, empezando en el Do que está a la izquierda del Do ' +
      'central. Aquí empieza el meñique: 5 en Do, 4 en Re, 3 en Mi, 2 en Fa y el pulgar (1) en Sol.',
    highlight: [48, 50, 52, 53, 55],
    next: 'Siguiente',
  },
  {
    title: 'Cinco dedos, mano izquierda',
    body: 'El mismo ejercicio con la izquierda. Los números van al revés: de 5 a 1 y de regreso.',
    song: () =>
      exercise('Cinco dedos (izquierda)', 70, 4, [
        ...quarters('C3 D3 E3 F3 G3 F3 E3 D3', [5, 4, 3, 2, 1, 2, 3, 4]),
        ['C3', 2, 5],
      ]),
    hands: 'left',
    done: finished,
  },
  {
    title: 'Una mano y luego la otra',
    body:
      'Las dos manos en posición de Do, por turnos: la izquierda toca Do-Mi-Sol y la derecha le ' +
      'contesta. Naranja es la mano izquierda, azul la derecha.',
    song: () =>
      exercise(
        'Por turnos',
        70,
        4,
        [[null, 3], ...quarters('C4 E4 G4', [1, 3, 5]), [null, 3], ...quarters('G4 E4', [5, 3]), ['C4', 2, 1]],
        [...quarters('C3 E3 G3', [5, 3, 1]), [null, 3], ...quarters('G3 E3 C3', [1, 3, 5])],
      ),
    hands: 'both',
    done: finished,
  },
  {
    title: '¡Capítulo 2 completo!',
    body:
      'Ya tienes postura, mano curva, números de dedos y la posición de Do con las dos manos. ' +
      'Con eso alcanza para tocar melodías de verdad, que es lo que sigue.',
    next: 'Terminar',
  },
];

// ---------- Capítulo 3 ----------

const odeToJoy: Part = [
  ...quarters('E4 E4 F4 G4 G4 F4 E4 D4 C4 C4 D4 E4', [3, 3, 4, 5, 5, 4, 3, 2, 1, 1, 2, 3]),
  ['E4', 1.5, 3],
  ['D4', 0.5, 2],
  ['D4', 2, 2],
  ...quarters('E4 E4 F4 G4 G4 F4 E4 D4 C4 C4 D4 E4', [3, 3, 4, 5, 5, 4, 3, 2, 1, 1, 2, 3]),
  ['D4', 1.5, 2],
  ['C4', 0.5, 1],
  ['C4', 2, 1],
];

const maryHadALittleLamb: Part = [
  ...quarters('E4 D4 C4 D4 E4 E4', [3, 2, 1, 2, 3, 3]),
  ['E4', 2, 3],
  ...quarters('D4 D4', [2, 2]),
  ['D4', 2, 2],
  ...quarters('E4 G4', [3, 5]),
  ['G4', 2, 5],
  ...quarters('E4 D4 C4 D4 E4 E4 E4 E4 D4 D4 E4 D4', [3, 2, 1, 2, 3, 3, 3, 3, 2, 2, 3, 2]),
  ['C4', 4, 1],
];

const melodies: Step[] = [
  {
    title: 'El pulso',
    body:
      'La música tiene un pulso constante, como un reloj. Las líneas tenues que bajan con las ' +
      'notas marcan cada pulso; las más brillantes, con número, marcan el inicio de cada compás. ' +
      'En un compás de 4 se cuenta "1, 2, 3, 4" y se vuelve a empezar.',
    next: 'Siguiente',
  },
  {
    title: 'Cuánto dura cada nota',
    body:
      'La negra dura 1 pulso, la blanca 2 y la redonda 4. En la pantalla, una nota más larga es ' +
      'una barra más alta: mantén la tecla presionada todo lo que dura la barra. Cuenta en voz ' +
      'alta mientras tocas.',
    next: 'Siguiente',
  },
  {
    title: 'Negras, blancas y redondas',
    body:
      'Este ejercicio no te espera: corre al pulso, más despacio de lo normal, y te califica. ' +
      'Toca cada nota cuando llegue a la línea. Cuatro negras, dos blancas y una redonda.',
    song: () =>
      exercise('Negras, blancas y redondas', 60, 4, [
        ...quarters('C4 C4 C4 C4', [1, 1, 1, 1]),
        ['E4', 2, 3],
        ['E4', 2, 3],
        ['G4', 4, 5],
        ...quarters('C4 C4', [1, 1]),
        ['E4', 2, 3],
        ['C4', 4, 1],
      ]),
    hands: 'right',
    mode: 'flow',
    tempo: 0.8,
    done: finished,
  },
  {
    title: 'María tenía un corderito',
    body:
      'Tu primera canción, toda en posición de Do con la mano derecha. Esta vez la música espera ' +
      'por ti: concéntrate en los dedos. Cuando una nota se repite, levanta el dedo y vuelve a tocarla.',
    song: () => exercise('María tenía un corderito', 90, 4, maryHadALittleLamb),
    hands: 'right',
    done: finished,
  },
  {
    title: 'Oda a la alegría',
    body:
      'De Beethoven, también en posición de Do. Ojo con el final de cada frase: "Mi" se alarga ' +
      'un poco y "Re" llega rápido, antes de la blanca.',
    song: () => exercise('Oda a la alegría', 90, 4, odeToJoy),
    hands: 'right',
    done: finished,
  },
  {
    title: 'Oda a la alegría, a tempo',
    body:
      'La misma melodía, pero ahora la música no se detiene. Va al 70 % de la velocidad; si se ' +
      'te escapan notas, repítela desde Restart o baja el Tempo.',
    song: () => exercise('Oda a la alegría', 90, 4, odeToJoy),
    hands: 'right',
    mode: 'flow',
    tempo: 0.7,
    done: finished,
  },
  {
    title: '¡Capítulo 3 completo!',
    body:
      'Pulso, negras, blancas y redondas, y dos canciones completas. Repite las que quieras desde ' +
      'aquí; el modo "Keep playing" con más tempo es el siguiente reto.',
    next: 'Terminar',
  },
];

export const CHAPTERS: Chapter[] = [
  {
    number: 1,
    title: 'Conoce el teclado',
    summary: 'Grupos de teclas negras, Do central y los nombres de las notas.',
    steps: keyboard,
  },
  {
    number: 2,
    title: 'Postura y dedos',
    summary: 'Cómo sentarte, la mano curva, números de dedos y la posición de Do.',
    steps: fingers,
  },
  {
    number: 3,
    title: 'Ritmo y primeras melodías',
    summary: 'Pulso, negras, blancas y redondas. Oda a la alegría.',
    steps: melodies,
  },
  {
    number: 4,
    title: 'Las dos manos juntas',
    summary: 'Melodía en la derecha con notas largas en la izquierda, y luego al mismo tiempo.',
    steps: [],
  },
  {
    number: 5,
    title: 'Leer el pentagrama',
    summary: 'Clave de sol y de fa, el Do central en las dos, líneas y espacios.',
    steps: [],
  },
  {
    number: 6,
    title: 'Teclas negras',
    summary: 'Sostenidos y bemoles, tonos y semitonos.',
    steps: [],
  },
  {
    number: 7,
    title: 'La escala de Do mayor',
    summary: 'Ocho notas con el paso del pulgar, con cada mano.',
    steps: [],
  },
  {
    number: 8,
    title: 'Tus primeros acordes',
    summary: 'Do, Fa y Sol mayor, y cómo acompañar una melodía con ellos.',
    steps: [],
  },
  {
    number: 9,
    title: 'Expresión',
    summary: 'Fuerte y suave, legato y staccato, y una introducción al pedal.',
    steps: [],
  },
];

/** The first exercise of a chapter, so its keys are on screen from the opening page. */
export function openingSong(chapter: Chapter): Song | undefined {
  return chapter.steps.find((step) => step.song)?.song?.();
}
