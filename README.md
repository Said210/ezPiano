# ezPiano

Falling-notes piano trainer that listens through your microphone. Pick a song, pick one hand
or both, and either play at tempo or let the app wait for you.

Try it at [piano.pelaez.app](https://piano.pelaez.app). To run it yourself:

```
npm install
npm run dev
```

## The home screen

A soft, flat page in three themes, *Cálido*, *Azul frío* and *Metal*, picked with the dots at
the top right and remembered. Lessons and songs are shelves of cards that scroll sideways. A
grand piano built with three.js fills the window behind them, and the camera travels with the
scroll, staying close rather than backing away:
- **The opening words:** the whole instrument in a three-quarter view.
- **Lecciones 101:** down to the bass end of the keyboard, then along the keys from C3 to C6 at
  the speed you scroll. The lessons section is almost two screens tall and its cards stay put
  while the camera travels.
- **Canciones:** up from the treble to the whole piano seen from above.

Each view is centred in its own part of the screen: on a wide screen the right or left half,
swapping sides so the piano is never under the text; on an upright one the top half, with the
words and cards in the bottom half. The opening and overhead views come in as close as
the piano's real silhouette allows, measured from a few thousand of its vertices rather than a
bounding box (mostly empty air round a grand piano), and centred on that silhouette. The close-ups are set by how many keys they show, about sixteen white keys
on a wide screen and twelve on a phone. A
bar at the bottom shows which section is in view and jumps between them.

The app's falling notes drop into it
in time to *Oda a la alegría* (the lesson 3 tune), and the keys go down in the theme's accent
colour as they land. Tap the piano to play a note. With a mouse, arrows beside each shelf scroll
it.

Each chapter shows one mark per step; the longer, coloured marks are the exercises. Each song
has a bar showing how its notes split between the hands.

The stage pauses whenever the home screen is not showing. When the system asks for reduced
motion, the stage keeps still and cuts between views instead of gliding. three.js loads
from jsDelivr at a pinned version (0.169.0), so there is nothing extra to install. Without
WebGL or a connection, the flat page is what shows.

**The piano model** is ["Grand Piano" by Amatsukast](https://sketchfab.com/3d-models/grand-piano-159b0bd1ef114b32888d9d39885cac68)
on Sketchfab, licensed **CC BY-NC-SA 4.0**: credit the author (the page does, once the model is
loaded), no commercial use, and share changes under the same licence. Downloading it needs a
Sketchfab account, so it is not in the repo:

1. On the model page, **Download 3D Model** and pick the **GLB** format.
2. Save it as `public/models/grand-piano.glb`. An unzipped glTF works too:
   `public/models/grand-piano/scene.gltf`.
3. Reload.

Until then a piano built from primitives stands in, in the theme's colours, and its keys go
down as the notes land. The model keeps its own materials.
`public/models/` is gitignored, like the songs.

## Getting around

The **library** is the home screen: a card per song with its length and how the notes split
between hands, plus the tutorial. Pick one and it opens the player; **← Library** goes back.

**The tutorial is the place to start.** It is six steps and it exists to prove the chain works
before you start doubting yourself: choose an input, play one note and watch the app name it,
read the display, then play a few notes of a scale in wait mode. Every step can be finished
with whichever input you picked, and the instructions change to match it: on the computer
keyboard it tells you Z is middle C, on a phone it says to tap the keys. Steps that wait for a
note also have **Skip step**, so a microphone that will not cooperate cannot trap you. The
microphone step carries its own sensitivity slider, because calibrating while you can see
what is heard is the only part of the setup that genuinely needs doing.

Press **Start** (or space) to begin. Everything else lives in **⚙ Ajustes**, a window with
a sidebar of categories and a search box (accent-blind: "microfono" finds "micrófono"), where
each setting says what it does:
- **Práctica:** song, mode, hands, tempo, and timing for files whose tempo wanders.
- **Entrada:** what to listen to, and the microphone's sensitivity.
- **Sonido:** the instrument, and whether the lesson's notes play.
- **Vista:** falling notes or sheet music.
- **Avanzado:** the debug panel.

The instrument is a **grand piano** by default: real recordings of a Yamaha C5, the
[Salamander Grand Piano](https://github.com/sfzinstruments/SalamanderGrandPiano) by Alexander
Holm (CC BY 3.0), loaded from the Tone.js project's copy. That is 30 samples, one every minor
third, about 2.5 MB, downloaded once. Notes in between are their nearest sample retuned. Soft
notes are darker as well as quieter, and the damper stops the string when the note ends. The
synthesised **electric piano** needs no download, and plays while the samples load. The
choice is remembered. MIDI velocity is played through, so a file with real dynamics stays
quiet where it was written quiet.

> **On a real piano, use headphones.** Through speakers the microphone hears the app's own
> synth and passes every note for you, so selecting Microphone turns Sound off. Turn it back
> on once you are on headphones.

## Lecciones 101

A beginner course in Spanish on the home screen, in the order most method books use (Alfred,
Faber). Any chapter can be opened at any time; nothing is locked.

| # | Capítulo | Status |
| --- | --- | --- |
| 1 | Conoce el teclado: grupos de teclas negras, Do central, nombres de las notas | written |
| 2 | Postura y dedos: la mano curva, números de dedos, posición de Do con cada mano | written |
| 3 | Ritmo y primeras melodías: pulso, negras/blancas/redondas, *María tenía un corderito*, *Oda a la alegría* | written |
| 4 | Las dos manos juntas | outline |
| 5 | Leer el pentagrama | outline |
| 6 | Teclas negras: sostenidos y bemoles | outline |
| 7 | La escala de Do mayor, paso del pulgar | outline |
| 8 | Primeros acordes: Do, Fa, Sol | outline |
| 9 | Expresión: dinámica, legato/staccato, pedal | outline |

A chapter is a list of steps in `src/lessons.ts`, run by the same engine as the setup
tutorial. A step is one of three kinds:
- **A page to read**, which waits for Siguiente.
- **Find a key**, which lights keys and waits until you play one, e.g. any Do.
- **An exercise**, which loads a short piece and waits until it is played through.

Exercises are written as beats rather than MIDI, with the finger for each note, and the finger
numbers are drawn on the falling notes. To write a chapter, fill in its `steps`. `npm test`
checks every step can finish and every exercise stays at C3 or above, where the microphone
can tell notes apart.

In "Wait for me", a repeated note has to be played again: holding E no longer passes "E E E".

## Sheet music

**♫ Sheet** in the top bar swaps the falling notes for a staff. It is the same lesson, scored
and waited on the same way, and the keybed stays underneath. The song is cut into lines of
whole bars. The line you are playing sits in focus at the top with a playhead moving through
it. The next line waits below, dimmed, and slides up into focus when the music reaches the end
of the line. The note to play is lit blue, notes you land turn green, and misses turn red.
Lesson finger numbers sit above the treble staff and below the bass. The choice is remembered.

The notation is deliberately simple. Right hand goes on the treble staff and left on the bass
(one staff if the piece only uses one hand). Notes are placed by time, so chords line up and
spacing matches the falling view. Stems, flags, dots, ledger lines and sharps are drawn; beams,
rests and flats are not. The clefs come from the Noto Music web font (just those two glyphs
are downloaded); offline, the staff still works without them.

## Free play

**Free play** on the home screen (or Mode → Free play) is just the piano: five octaves, no
lesson, nothing to score. Every note you play leaves a bar that rises off its key, green while
held, so you can see what you just played. Keys sound with any input except the microphone,
where the real piano is already making the sound.

## Zoom

Pinch, or drag sideways, above the keys to zoom and scroll the keybed. Use **− / +** in the
corner, or a trackpad pinch on a desktop. The keys themselves stay playable: touching them
plays, it never scrolls. Zoomed in during a lesson, the view follows the music so the next
notes stay on screen; after you steer it by hand it leaves you alone for a few seconds. Phones
show at least three octaves and start zoomed so a white key is finger-sized.

## Timing

Some MIDI files are recorded performances: a quantized score plus a tempo map full of rubato.
The La La Land file swings between 18 and 118 BPM, so a beat lasts anywhere from 0.6 s to over
a second, and the notes seem to fall at a lurching speed. Such files load at **Steady beat**,
one constant tempo that keeps the piece's overall length. Every beat is the same height and
the written rhythm is intact. **Timing → As performed** brings the original back. The control
only appears for files whose tempo changes. FKJ's file is a live take at one tempo, so it
plays as it was recorded either way.

## On a phone

Hold it sideways. The keys at the bottom of the screen become the instrument: tap them, use
several fingers for a chord, or slide one finger to run across them. Every key you press
sounds, whatever the **Sound** checkbox says. That box only controls the notes the lesson plays
for you. On a short screen the settings row folds into the **⚙** button, and the tutorial
and debug panels move up so they never cover the keys.

To try it from your phone, run the dev server on your network and open the address it prints:

```
npm run dev:phone
```

Android Chrome goes fullscreen and locks landscape when you open a lesson. iPhone Safari
allows neither, so it shows a prompt to turn the phone sideways. For true fullscreen there, use
**Share → Add to Home Screen**. The iPhone silent switch no longer mutes the synth.

**The microphone needs https.** Browsers only expose it on `localhost` or over https, so on a
phone at `http://192.168.x.x` the Microphone option fails with a message saying so. The
on-screen keys work over plain http.

## How the listening works

Identifying arbitrary piano audio polyphonically is hard. We sidestep it: the game always
knows which notes it is waiting for, so it never asks "what did you play?" — only "is note N
sounding right now?" That is an FFT check in `src/input.ts`, and chords and
two-handed passages work for free because every expected note is checked independently.

What it measures is **prominence**: how far the note's bins stand above the bins immediately
around them, with its 2nd harmonic as corroboration. It deliberately does *not* compare
against an overall noise floor — microphone noise is pink, so a 260 Hz bin sits tens of dB
above the quiet treble even in a silent room, and a whole-spectrum floor scores a perfect run
against an empty room. Only the local neighbourhood distinguishes a tone from noise.

That makes the input interface query-shaped rather than event-shaped, which is why the
microphone, a MIDI keyboard, and your computer keyboard all sit behind the same `NoteSource`.

### Calibrate it

Set **Listen** to Microphone and play. Each awaited note gets a level bar with a tick on it;
move the **Mic sensitivity** slider so the bar just crosses the tick when you play the note
and stays short when you don't. The number is how many dB the note must stand above its
neighbouring frequencies. Expect to redo this in a different room or on a different
machine — the noise floor is measured, not assumed, but the margin above it is yours to set.

### Debug panel

Tick **Debug** to see what the microphone is actually receiving. It answers the two failures
separately, which matters because they look identical from the outside:

- **Input** — raw loudness in dB, before any pitch analysis. If this bar is dead while you
  play, no audio is arriving at all and nothing below it means anything: check the browser's
  microphone permission and which input device is selected.
- **loudest** — the strongest frequency in the piano range, as Hz, the nearest note, and how
  many cents off it is. This is the one that explains a note that will not register: `C3`
  when you expect `C4` is an octave mistake, and `-40c` means the detector's quarter-tone
  tolerance is being missed because the piano is out of tune.
- **Heard** — the notes scoring highest right now, whether or not the lesson wants them.
- **Waiting for** — the same reading for the note the lesson is actually asking for.

The line at the bottom reads those together: right note too quiet, right note wrong octave,
or hearing something else entirely.

### Known limits

- **Reliable from C3 up.** Below that, semitones are closer together than one FFT bin and
  cannot be told apart. The 2nd-harmonic check helps but does not fix it.
- **371 ms analysis window**, which floors timing tolerance in *Keep playing* mode at 350 ms.
  Fine for a lesson, not good enough to grade a performance.
- **Re-struck notes on a ringing string** are detected by a jump in level, which is
  best-effort. Fast repeated notes on the same key may not register.
- Use a **MIDI keyboard** when you want to know whether a problem is you, the detector, or a
  bug. It is exact.

## Hands

A two-track file says which hand is which: the first track is the right hand, the rest the
left. A one-track file is shared out the way a pianist would, in `src/hands.ts`. At each moment
the lowest notes go to the left hand and the rest to the right, split wherever is easiest:
- Each hand covers at most an octave with five fingers.
- Each hand moves as little as it can from where it last played.
- Each hand keeps to its own side of the keyboard unless the music insists.

So the split follows the music: a melody walking down to G3 stays in the right hand while the
left keeps the bass.

Some arrangements still hold more than two hands can play: an eleven-note chord over four
octaves, a doubled note. The note that carries the part stays required: the top of the right
hand (usually the melody) and the bottom of the left (usually the bass), plus whatever fits
within an octave of it. Everything else is **optional**, drawn hollow and still heard, but
never waited on or scored. The status line says how many there are.

## Seeing notes arrive

Notes are at least 14 px tall, with a bright leading edge: that edge reaching the line is the
moment to play.
- **The last 1.2 seconds:** a faint lane ties each note to its key.
- **The last 0.7 seconds:** the key warms up in its hand's colour.
- **The moment to play:** the note glows, and the key it wants turns solid, blue for the right
  hand and amber for the left.
- **The line itself:** a lit band sits just above it, so the target reads at a glance.

## Modes

- **Wait for me** — the scroll freezes at the hit line until every note of the next chord is
  sounding at the same time. Two-handed chords genuinely have to be played together.
- **Keep playing** — the clock keeps going at the tempo you set; notes are scored hit or
  missed. Drop the tempo to 60% before blaming yourself.

## Songs

**To add a song, drop the `.mid` into [`songs/`](songs/README.md) and reload.** The picker is
built from whatever is in that folder, so there is no manifest or index to update. Dragging a
`.mid` onto the canvas plays it once without saving it. A C major scale drill ships in code so
there is always something to launch into and calibrate against.

## The grid

Beat lines scroll with the music, brighter at each bar and numbered down the left, so you can
feel the pulse and see where a note sits in the bar. The lines come from the same clock as the
notes, so they never drift: evenly spaced at Steady beat, and bunching and spreading with the
rubato when Timing is As performed.

## Layout

| File | Does |
| --- | --- |
| `src/song.ts` | note timeline, hand split, chord grouping, keybed range |
| `src/midi-file.ts` | the only place the MIDI file format is understood |
| `src/input.ts` | `NoteSource`: mic FFT detector, Web MIDI, computer keyboard, on-screen keys |
| `src/hands.ts` | splitting one-track files between the hands; marking notes out of reach |
| `src/game.ts` | clock, wait/flow logic, hit matching, scoring |
| `src/piano.ts` | canvas rendering, and which key sits under a finger |
| `src/tutorial.ts` | tutorial steps and their per-input wording |
| `src/view.ts` | keybed zoom and pan, pinch/drag gestures, following the music |
| `src/sheet.ts` | sheet music: lines of bars, staff positions, drawing and focus |
| `src/freeplay.ts` | free play: which keys are down, the rising bars |
| `src/lessons.ts` | Lecciones 101: chapters, steps and exercises |
| `src/landing.ts` | the 3D stage on the home screen |
| `src/main.ts` | controls, song library, drag-and-drop, frame loop |
| `song.test.ts` | `npm test` — pitch maths, detector resolution, timeline building, tap latching, key hit-testing |

Computer keyboard layout: `z s x d c v g b h n j m` then `q 2 w 3 e r 5 t 6 y 7 u` for two
chromatic octaves; `[` and `]` shift the octave. Each key on screen shows its letter, so there
is nothing to memorise.

**Inputs:** the computer keyboard, the on-screen keys (tap on a phone, click on a desktop),
the microphone and Web MIDI all sit behind `NoteSource`. The three exact inputs latch every
press until the next frame, so a tap that goes down and up between two frames still counts.

## Not in here yet

Beams, rests and flats in the sheet view, progress tracking, velocity and pedal.

## Deploying

The site is static files on Cloudflare. **Build from a clean clone, never from a folder with
songs in it:** the build bundles every `.mid` in `songs/`, so a normal build would publish them.

```
git clone . /tmp/ezpiano && cd /tmp/ezpiano && npm ci && npm run build && npx wrangler deploy
```
