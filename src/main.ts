import {
  grandPianoProgress,
  preloadGrandPiano,
  resumeAudio,
  Synth,
  useAudioSessionFor,
  type Voice,
} from './audio';
import { Game, type HandFilter, type Mode } from './game';
import {
  ComputerKeyboardSource,
  MicSource,
  MidiKeyboardSource,
  ScreenKeysSource,
  type NoteSource,
} from './input';
import { FREE_PLAY_RANGE, FreePlay } from './freeplay';
import {
  buildKeybed,
  draw,
  drawFreePlay,
  drawKeyboard,
  type DrawState,
  keyAt,
  keybedHeight,
  PIXELS_PER_SECOND,
  whiteKeyCount,
  type Keybed,
} from './piano';
import { startLanding, type HomeTheme, type Landing } from './landing';
import { CHAPTERS, openingSong, type Chapter } from './lessons';
import { parseMidiFile } from './midi-file';
import { MUSIC_FONT, drawSheet, SheetView } from './sheet';
import { atLeastOctaves, nearestNote, noteName, scaleDrill, type Note, type Song } from './song';
import { attachViewGestures, KeybedView } from './view';
import { inputChoices, Tutorial, type Probe, type SourceKind } from './tutorial';

/** Drop a .mid into songs/ and it shows up here. No manifest to maintain. */
const bundledSongs = import.meta.glob('/songs/*.mid', {
  query: '?url',
  import: 'default',
  eager: true,
}) as Record<string, string>;

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const canvas = element<HTMLCanvasElement>('canvas');
const context = canvas.getContext('2d')!;
const songSelect = element<HTMLSelectElement>('song');
const modeSelect = element<HTMLSelectElement>('mode');
const handsSelect = element<HTMLSelectElement>('hands');
const sourceSelect = element<HTMLSelectElement>('source');
const tempoSlider = element<HTMLInputElement>('tempo');
const sensitivitySlider = element<HTMLInputElement>('sensitivity');
const soundToggle = element<HTMLInputElement>('sound');
const startButton = element<HTMLButtonElement>('start');
const debugToggle = element<HTMLInputElement>('debugToggle');
const debugPanel = element<HTMLDivElement>('debug');
const dropOverlay = element<HTMLDivElement>('drop');
const statusLine = element<HTMLDivElement>('status');
const scoreLine = element<HTMLSpanElement>('score');
const nowPlaying = element<HTMLSpanElement>('nowPlaying');
const homeSongs = element<HTMLOListElement>('homeSongs');
const homeLessons = element<HTMLDivElement>('homeLessons');
const tutorialPanel = element<HTMLDivElement>('tutorial');
const tutorialNext = element<HTMLButtonElement>('tutorialNext');
const tutorialWaiting = element<HTMLSpanElement>('tutorialWaiting');
const stage = element<HTMLDivElement>('stage');
const timingSelect = element<HTMLSelectElement>('timing');
const timingLabel = element<HTMLElement>('timingLabel');

/** A phone or tablet: nothing to type on, so the screen itself becomes the instrument. */
const touchDevice =
  matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches;

type SongEntry = { name: string; load: () => Promise<Song> };

const songLibrary: SongEntry[] = [
  { name: scaleDrill().name, load: async () => scaleDrill() },
  ...Object.entries(bundledSongs).map(([path, url]) => {
    const name = path.split('/').pop()!.replace(/\.mid$/i, '');
    return { name, load: () => fetchSong(name, url) };
  }),
];

let synth: Synth | undefined;
let source: NoteSource = touchDevice ? screenKeys() : new ComputerKeyboardSource();
let game = newGame(scaleDrill());
let keybed: Keybed = new Map();
const view = new KeybedView();
/** The song as loaded, before the Timing choice picks its steady or performed version. */
let currentSong: Song = game.song;
let freePlay: FreePlay | undefined;
let lastScore = '';
const sheet = new SheetView();
/** The notes this run asks for, so the sheet can fade the other hand's. */
let playedNotes = new Set<Note>(game.required);
type Display = 'falling' | 'sheet';
let display: Display = savedDisplay();
let stage3d: Landing | undefined;
let paused = true;
let debugCountdown = 0;
let tutorial: Tutorial | undefined;
/** When the current tutorial step, already passed, moves on. Set so the green bar is seen. */
let tutorialAdvanceAt: number | undefined;
/** The last note the tutorial heard, held briefly so a quick tap still shows on the meter. */
let lastHeard: { midi: number; level: number; at: number } | undefined;

/** Songs are parsed once and reused, so the home cards and the picker agree. */
const loadedSongs = new Map<number, Song>();

/** C2 to C7: wide enough that an octave mistake shows up rather than reading as silence. */
const DEBUG_RANGE: [number, number] = [36, 96];
const DEBUG_INTERVAL = 0.1;
const SILENT_RMS = 0.0005;
const HEARD_HOLD_MS = 700;
const STEP_PASSED_PAUSE_MS = 700;
/** A white key narrower than this is hard to hit with a finger, so phones start zoomed in. */
const MIN_TOUCH_KEY_WIDTH = 46;
/** Fewer octaves than this across a phone and the keys turn into squat tiles. */
const PHONE_OCTAVES = 3;
/** Longer gaps than this (a background tab) are capped so the song does not leap ahead. */
const MAX_FRAME_SECONDS = 0.25;
/** Phones report 3x; 2x looks the same and is far cheaper to fill every frame. */
const MAX_PIXEL_RATIO = 2;

async function fetchSong(name: string, url: string): Promise<Song> {
  const response = await fetch(url);
  return parseMidiFile(name, await response.arrayBuffer());
}

async function songAt(index: number): Promise<Song> {
  const cached = loadedSongs.get(index);
  if (cached) return cached;

  const loaded = await songLibrary[index].load();
  loadedSongs.set(index, loaded);
  return loaded;
}

/** The keybed on the canvas as an input. It sounds every key it plays: it is the instrument. */
function screenKeys(): ScreenKeysSource {
  return new ScreenKeysSource(
    canvas,
    (x, y) => keyAt(keybed, x, y, canvas.clientWidth, canvas.clientHeight),
    // Sounded inside the tap itself: on a phone that is the only moment audio may start.
    soundKey,
  );
}

/** A key the player pressed, made audible. The lesson's own notes go through Game instead. */
function soundKey(midi: number) {
  void resumeAudio();
  synth ??= makeSynth();
  synth.strike(midi);
}

function sourceKind(): SourceKind {
  if (source instanceof MicSource) return 'mic';
  if (source instanceof MidiKeyboardSource) return 'midi';
  if (source instanceof ScreenKeysSource) return 'touch';
  return 'keys';
}

/**
 * On a phone the keybed needs every pixel: go fullscreen and hold landscape. Has to run inside
 * the tap that opens the player. Android Chrome honours both; iPhone Safari honours neither,
 * which is what the rotate prompt is for.
 */
function enterImmersive() {
  if (!touchDevice || document.fullscreenElement) return;
  const request = document.documentElement.requestFullscreen?.({ navigationUI: 'hide' });
  request
    ?.then(() => (screen.orientation as any)?.lock?.('landscape'))
    .catch(() => {
      // Refused or unsupported. The page still works; it just keeps the browser chrome.
    });
}

function showScreen(screen: 'home' | 'play') {
  document.body.dataset.screen = screen;
  stage3d?.setActive(screen === 'home');
  if (screen === 'home') setPaused(true);
  else resizeCanvas();
}

function formatDuration(song: Song): string {
  const end = song.notes.reduce((latest, note) => Math.max(latest, note.time + note.duration), 0);
  return `${Math.floor(end / 60)}:${String(Math.round(end % 60)).padStart(2, '0')}`;
}

function renderHome() {
  homeSongs.innerHTML = songLibrary
    .map(
      (entry, index) =>
        // Same shape as the lesson shelf (list items holding buttons), which Safari swipes reliably.
        `<li><button class="homeCard song" data-song="${index}"><b>${entry.name}</b>` +
        `<span class="meta" id="cardMeta${index}">leyendo…</span>` +
        `<span class="foot"><span class="hands" id="cardHands${index}"></span></span></button></li>`,
    )
    .join('');

  for (const card of homeSongs.querySelectorAll<HTMLButtonElement>('.song')) {
    card.onclick = () => openSong(Number(card.dataset.song));
  }
  element('jumpSongs').textContent = `${songLibrary.length} para tocar`;

  songLibrary.forEach(async (entry, index) => {
    const meta = element(`cardMeta${index}`);
    try {
      const song = await songAt(index);
      const right = song.notes.filter((note) => note.hand === 'right').length;
      const share = (right / Math.max(1, song.notes.length)) * 100;
      meta.textContent = `${song.notes.length} notas, ${formatDuration(song)}`;
      element(`cardHands${index}`).innerHTML =
        `<i class="r" style="width:${share.toFixed(1)}%"></i><i class="l" style="width:${(100 - share).toFixed(1)}%"></i>`;
    } catch (error) {
      meta.textContent = `No se pudo leer: ${(error as Error).message}`;
    }
  });
}

/** Every chapter is open; ones still being written show what they will cover. */
function renderLessons() {
  homeLessons.innerHTML = CHAPTERS.map((chapter, index) => {
    const head =
      `<span class="num">${chapter.number}</span><b>${chapter.title}</b>` +
      `<span class="what">${chapter.summary}</span>`;
    if (!chapter.steps.length) {
      return `<li><div class="homeCard soon">${head}<span class="foot ticks"><span>Próximamente</span></span></div></li>`;
    }
    // One mark per step; the ones you play are longer and in colour.
    const ticks = chapter.steps.map((step) => `<i class="${step.song ? 'play' : ''}"></i>`).join('');
    const exercises = chapter.steps.filter((step) => step.song).length;
    return (
      `<li><button class="homeCard" data-chapter="${index}">${head}` +
      `<span class="foot ticks" aria-label="${chapter.steps.length} pasos, ${exercises} ejercicios">${ticks}` +
      `<span>${chapter.steps.length} pasos</span></span></button></li>`
    );
  }).join('');

  for (const card of homeLessons.querySelectorAll<HTMLButtonElement>('button.homeCard')) {
    card.onclick = () => startLesson(CHAPTERS[Number(card.dataset.chapter)]);
  }
  const written = CHAPTERS.filter((chapter) => chapter.steps.length).length;
  element('jumpLessons').textContent = `${written} capítulos para empezar`;
}

function startLesson(chapter: Chapter) {
  // Load the chapter's first exercise up front, so its keys are on screen from page one.
  const opening = openingSong(chapter);
  if (opening) {
    modeSelect.value = 'wait';
    startSong(opening);
  }
  startTutorial(
    new Tutorial(chapter.steps, { label: `Capítulo ${chapter.number} · ${chapter.title}`, lang: 'es' }),
  );
}

async function openSong(index: number) {
  enterImmersive();
  try {
    songSelect.value = String(index);
    startSong(await songAt(index));
    showScreen('play');
    play();
  } catch (error) {
    setStatus(`Could not read ${songLibrary[index].name}: ${(error as Error).message}`);
  }
}

function setStatus(message: string, warn = false) {
  statusLine.textContent = message;
  statusLine.classList.toggle('warn', warn);
}

function describeSource() {
  // Speakers + mic means the app hears its own synth and passes every note by itself.
  if (source instanceof MicSource && soundToggle.checked) {
    setStatus(
      'Listening: Microphone with Sound on — use headphones, or the mic hears the app and passes notes for you.',
      true,
    );
    return;
  }

  const hint =
    source instanceof ComputerKeyboardSource
      ? ' — the letter on each key plays it; [ and ] shift an octave'
      : source instanceof ScreenKeysSource
        ? touchDevice
          ? ' — tap the keys at the bottom; slide a finger to run across them'
          : ' — click the keys at the bottom'
        : source instanceof MicSource
          ? ' — play along; set sensitivity so the bar just crosses the tick when you play'
          : '';
  setStatus(`Listening: ${source.label}${hint}`);
}

async function switchSource(kind: string) {
  try {
    if (kind === 'mic') useAudioSessionFor('recording');
    const next =
      kind === 'mic'
        ? await MicSource.create()
        : kind === 'midi'
          ? await MidiKeyboardSource.create()
          : kind === 'touch'
            ? screenKeys()
            : new ComputerKeyboardSource();
    source.stop();
    source = next;
    applySensitivity();
    if (!(source instanceof MicSource)) useAudioSessionFor('playback');

    // Default to the trustworthy state; the warning in describeSource() covers turning it back on.
    if (source instanceof MicSource) {
      soundToggle.checked = false;
      if (synth) synth.enabled = false;
    }
    describeSource();
  } catch (error) {
    sourceSelect.value = sourceKind();
    if (!(source instanceof MicSource)) useAudioSessionFor('playback');
    setStatus(`Could not start that input: ${(error as Error).message}`);
  }
}

function applySensitivity() {
  if (source instanceof MicSource) source.sensitivity = Number(sensitivitySlider.value);
}

/** The only place a Game is built, so nothing can be constructed with the synth unwired. */
function newGame(song: Song): Game {
  const mode = (modeSelect.value === 'free' ? 'wait' : modeSelect.value) as Mode;
  const next = new Game(song, mode, handsSelect.value as HandFilter);
  next.tempo = Number(tempoSlider.value) / 100;
  next.onNoteReached = (note) => synth?.play(note.midi, note.duration, note.velocity);
  return next;
}

function startSong(song: Song) {
  leaveFreePlay();
  currentSong = song;
  timingLabel.hidden = !song.asPerformed;
  const timed = timingSelect.value === 'performed' && song.asPerformed ? song.asPerformed : song;
  game = newGame(timed);
  playedNotes = new Set(game.required);
  sheet.reset();
  layoutKeys(true);
  nowPlaying.textContent = song.name;
  const optional = game.notes.length - game.required.length;
  setStatus(
    `${song.name} — ${game.required.length} notes` +
      (optional ? `, plus ${optional} out of reach of one hand (shown hollow, not scored)` : ''),
  );
  setPaused(true);
}

function startFreePlay() {
  enterImmersive();
  freePlay = new FreePlay();
  modeSelect.value = 'free';
  document.body.classList.add('free-play');
  nowPlaying.textContent = 'Free play';
  timingLabel.hidden = true;
  setPaused(true);
  showScreen('play');
  layoutKeys(true);

  // Start around middle C rather than at the bottom of the range.
  const middleC = keybed.get(60);
  if (middleC) {
    view.centerOn(middleC.x + view.offset + middleC.width / 2, canvas.clientWidth);
    layoutKeys();
  }
  describeSource();
}

function leaveFreePlay() {
  if (!freePlay) return;
  freePlay = undefined;
  document.body.classList.remove('free-play');
  if (modeSelect.value === 'free') modeSelect.value = 'wait';
}

/** The keys to draw: the lesson's range, widened on a phone so the keys look like keys. */
function displayRange(): [number, number] {
  if (freePlay) return FREE_PLAY_RANGE;
  return touchDevice ? atLeastOctaves(game.song.range, PHONE_OCTAVES) : game.song.range;
}

/** Rebuild key positions. On a new range or screen size, re-fit the zoom for fingers too. */
function layoutKeys(refit = false) {
  const width = canvas.clientWidth;
  const range = displayRange();
  if (refit) {
    view.setRange(whiteKeyCount(range), width);
    if (touchDevice && width > 0) view.fitKeysTo(MIN_TOUCH_KEY_WIDTH, width);
  }
  keybed = buildKeybed(range, width, view);
}

/** Zoomed in, keep the coming notes on screen, unless the player is steering the view. */
function followMusic(width: number, now: number, deltaSeconds: number) {
  if (view.zoom <= 1) return;
  const targets = game.awaited.length
    ? game.awaited
    : game.notesNear(2).filter((note) => note.time >= game.clock).slice(0, 8);

  let left = Infinity;
  let right = -Infinity;
  for (const note of targets) {
    const key = keybed.get(note.midi);
    if (!key) continue;
    left = Math.min(left, key.x + view.offset);
    right = Math.max(right, key.x + key.width + view.offset);
  }
  if (left >= right) return;

  const before = view.offset;
  view.follow(left, right, width, now, deltaSeconds);
  if (view.offset !== before) layoutKeys();
}

/** What is down right now. The microphone has no key list, so it is asked note by note. */
function keysDown(): number[] {
  const held = source.heldKeys?.();
  if (held) return held;
  const down: number[] = [];
  for (let midi = FREE_PLAY_RANGE[0]; midi <= FREE_PLAY_RANGE[1]; midi++) {
    if (source.level(midi) >= 1) down.push(midi);
  }
  return down;
}

/** Only touch the DOM when the text changes: rewriting it every frame costs a layout pass. */
function setScore(html: string) {
  if (html === lastScore) return;
  lastScore = html;
  scoreLine.innerHTML = html;
}

function setPaused(next: boolean) {
  paused = next;
  startButton.textContent = paused ? '▶ Start' : '❚❚ Pause';
}

/** The synth cannot exist before a gesture, so it is built on the first Start. */
async function play() {
  await resumeAudio();
  synth ??= makeSynth();
  synth.enabled = soundToggle.checked;
  setPaused(false);
  describeSource();
}

async function loadSelectedSong() {
  const index = Number(songSelect.value);
  try {
    startSong(await songAt(index));
  } catch (error) {
    setStatus(`Could not read ${songLibrary[index].name}: ${(error as Error).message}`);
  }
}

function meterRow(label: string, level: number): string {
  const filled = Math.min(100, (level / 1.4) * 100);
  return `<div class="row"><span>${label}</span><div class="meter tick${level >= 1 ? ' over' : ''}">` +
    `<i style="width:${filled.toFixed(0)}%"></i></div><b>${level.toFixed(2)}</b></div>`;
}

/** Separates "no audio is arriving" from "audio is arriving but reads as the wrong note". */
function updateDebugPanel() {
  const rms = source.inputLevel();
  const decibels = rms > 0 ? 20 * Math.log10(rms) : -Infinity;
  const filled = Math.max(0, Math.min(1, (decibels + 70) / 70)) * 100;

  element('dbInputMeter').querySelector('i')!.style.width = `${filled.toFixed(0)}%`;
  element('dbInput').textContent = Number.isFinite(decibels) ? `${decibels.toFixed(0)} dB` : '—';

  const loudest = source instanceof MicSource ? source.loudestFrequency() : undefined;
  if (loudest) {
    const { midi, cents } = nearestNote(loudest.frequency);
    const drift = cents > 0 ? `+${cents}` : `${cents}`;
    element('dbPeak').textContent =
      `loudest: ${loudest.frequency.toFixed(1)} Hz ≈ ${noteName(midi)} ${drift}c`;
  } else {
    element('dbPeak').textContent = source instanceof MicSource ? 'loudest: —' : '';
  }

  const heard: { midi: number; level: number }[] = [];
  for (let midi = DEBUG_RANGE[0]; midi <= DEBUG_RANGE[1]; midi++) {
    const level = source.level(midi);
    if (level > 0.15) heard.push({ midi, level });
  }
  heard.sort((a, b) => b.level - a.level);

  element('dbHeard').innerHTML =
    heard.slice(0, 4).map((note) => meterRow(noteName(note.midi), note.level)).join('') ||
    '<div class="row"><span>—</span></div>';

  element('dbAwaited').innerHTML =
    game.awaited.map((note) => meterRow(noteName(note.midi), source.level(note.midi))).join('') ||
    '<div class="row"><span>—</span></div>';

  element('dbHint').textContent = debugHint(rms, heard);
}

function debugHint(rms: number, heard: { midi: number; level: number }[]): string {
  if (source instanceof MicSource && rms < SILENT_RMS) {
    return 'No audio arriving. Check the browser mic permission and which input device is selected.';
  }
  const waiting = game.awaited[0];
  if (!waiting || !heard.length) return '';
  if (source.level(waiting.midi) >= 1) return '';

  const loudestNote = heard[0];
  if (loudestNote.midi === waiting.midi) return 'Right note, too quiet — lower Mic sensitivity.';
  if (loudestNote.midi % 12 === waiting.midi % 12) {
    return `Hearing ${noteName(loudestNote.midi)}: right note, wrong octave.`;
  }
  return `Hearing ${noteName(loudestNote.midi)}, waiting for ${noteName(waiting.midi)}.`;
}

// ---------- tutorial ----------

function probe(): Probe {
  // Exact inputs say which key is down, whatever octave it is in; only the mic needs a search.
  const held = source.heldKeys?.();
  if (held) {
    return {
      inputLevel: source.inputLevel(),
      loudest: held.length ? { midi: held[0], level: 1 } : undefined,
      hits: game.hits,
      finished: game.finished,
      listeningThroughMic: false,
    };
  }

  const heard: { midi: number; level: number }[] = [];
  for (let midi = DEBUG_RANGE[0]; midi <= DEBUG_RANGE[1]; midi++) {
    const level = source.level(midi);
    if (level > 0.15) heard.push({ midi, level });
  }
  heard.sort((a, b) => b.level - a.level);

  return {
    inputLevel: source.inputLevel(),
    loudest: heard[0],
    hits: game.hits,
    finished: game.finished,
    listeningThroughMic: source instanceof MicSource,
  };
}

function startTutorial(guide: Tutorial = new Tutorial()) {
  enterImmersive();
  if (freePlay) startSong(currentSong);
  tutorial = guide;
  tutorialPanel.hidden = false;
  debugToggle.checked = false;
  debugPanel.hidden = true;
  showScreen('play');
  openTutorialStep();
}

function endTutorial() {
  tutorial = undefined;
  tutorialPanel.hidden = true;
  showScreen('home');
}

function openTutorialStep() {
  const step = tutorial?.step;
  if (!step) {
    endTutorial();
    return;
  }

  if (step.song) {
    modeSelect.value = step.mode ?? 'wait';
    handsSelect.value = step.hands ?? 'right';
    tempoSlider.value = String(Math.round((step.tempo ?? 1) * 100));
    element('tempoValue').textContent = `${tempoSlider.value}%`;
    startSong(step.song());
    play();
  }

  tutorialAdvanceAt = undefined;
  lastHeard = undefined;
  const words = tutorial!.words;
  element('tutorialEyebrow').textContent = tutorial!.options.label ?? '';
  element('tutorialSkip').textContent = words.exit;
  element('tutorialTitle').textContent = step.title;
  element('tutorialBody').textContent = tutorial!.bodyFor({ source: sourceKind(), touchDevice });
  // A step that waits for a note can always be skipped: a microphone that will not cooperate
  // must not trap anyone in here.
  tutorialNext.textContent = step.next ?? words.skip;
  tutorialNext.classList.toggle('secondary', !step.next);
  tutorialWaiting.textContent = words.listening;
  tutorialWaiting.hidden = !!step.next;

  element('tutorialDots').innerHTML = tutorial!.steps.map(
    (_, index) => `<i class="${index <= tutorial!.index ? 'on' : ''}"></i>`,
  ).join('');

  renderTutorialExtras();
}

function renderTutorialExtras() {
  const step = tutorial?.step;
  const extras = element('tutorialExtras');
  if (!step?.extras) {
    extras.innerHTML = '';
    return;
  }

  const wantsSensitivity = step.extras.includes('sensitivity') && source instanceof MicSource;
  extras.innerHTML =
    (step.extras.includes('inputChoices')
      ? `<div class="choices">` +
        inputChoices(touchDevice)
          .map(
            ([kind, label]) =>
              `<button data-kind="${kind}" aria-pressed="${sourceKind() === kind}">${label}</button>`,
          )
          .join('') +
        `</div>`
      : '') +
    (step.extras.includes('heard') ? `<div id="tutorialHeard"></div>` : '') +
    (wantsSensitivity
      ? `<div class="slider">Sensitivity <input id="tutorialSensitivity" type="range" min="4" max="30" ` +
        `step="1" value="${sensitivitySlider.value}" /><span id="tutorialSensitivityValue">${sensitivitySlider.value} dB</span></div>`
      : '');

  for (const button of extras.querySelectorAll<HTMLButtonElement>('.choices button')) {
    button.onclick = async () => {
      sourceSelect.value = button.dataset.kind!;
      await switchSource(button.dataset.kind!);
      renderTutorialExtras();
    };
  }

  const slider = document.getElementById('tutorialSensitivity') as HTMLInputElement | null;
  if (slider) {
    slider.oninput = () => {
      sensitivitySlider.value = slider.value;
      applySensitivity();
      element('sensitivityValue').textContent = `${slider.value} dB`;
      element('tutorialSensitivityValue').textContent = `${slider.value} dB`;
    };
  }
}

/**
 * Runs every frame rather than on the panel's 10 Hz refresh: a quick tap on a key is only
 * visible for a frame or two, and sampling slower missed it — the step just sat there.
 */
function checkTutorial(now: number) {
  const step = tutorial?.step;
  if (!step) return;

  if (tutorialAdvanceAt !== undefined) {
    if (now >= tutorialAdvanceAt) advanceTutorial();
    return;
  }
  if (step.next) return;

  const reading = probe();
  if (reading.loudest) lastHeard = { ...reading.loudest, at: now };

  if (tutorial!.satisfied(reading)) {
    tutorialAdvanceAt = now + STEP_PASSED_PAUSE_MS;
    tutorialWaiting.textContent = tutorial!.words.passed;
  }
}

function renderTutorialHeard(now: number) {
  const heard = document.getElementById('tutorialHeard');
  if (!heard) return;
  const recent = lastHeard && now - lastHeard.at < HEARD_HOLD_MS ? lastHeard : undefined;
  heard.innerHTML = recent ? meterRow(noteName(recent.midi), recent.level) : meterRow('—', 0);
}

function advanceTutorial() {
  if (!tutorial) return;
  tutorial.index++;
  openTutorialStep();
}

function resizeCanvas() {
  const ratio = Math.min(MAX_PIXEL_RATIO, window.devicePixelRatio || 1);
  canvas.width = canvas.clientWidth * ratio;
  canvas.height = canvas.clientHeight * ratio;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  layoutKeys(true);
  // Overlays on a short screen size themselves to stay clear of the keys.
  stage.style.setProperty('--keybed', `${keybedHeight(canvas.clientHeight)}px`);
}

function frame(timestamp: number) {
  // Ordinary hitches are not capped: capping them made the music run slow every time a phone
  // dropped a frame, which reads as notes falling at an uneven speed.
  const deltaSeconds =
    lastTimestamp === undefined
      ? 0
      : Math.min(MAX_FRAME_SECONDS, Math.max(0, (timestamp - lastTimestamp) / 1000));
  lastTimestamp = timestamp;

  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const keyLabel = source.keyLabel ? (midi: number) => source.keyLabel!(midi) : undefined;

  if (freePlay) {
    source.refresh();
    const down = keysDown();
    const struck = freePlay.tick(deltaSeconds, down);
    // On-screen keys sounded inside the tap already, and a real piano needs no help.
    if (!(source instanceof ScreenKeysSource) && !(source instanceof MicSource)) struck.forEach(soundKey);
    drawFreePlay(context, width, height, {
      keybed,
      clock: freePlay.clock,
      trails: freePlay.trails,
      pressed: new Set(down),
      keyLabel,
    });
    setScore('');
  } else {
    if (paused || game.finished) source.refresh();
    else game.tick(deltaSeconds, source);
    followMusic(width, timestamp, deltaSeconds);

    const keysTop = height - keybedHeight(height);
    const state: DrawState = {
      song: game.song,
      keybed,
      clock: game.clock,
      // The sheet draws its own notes; the keybed still wants the next second, to warm its keys.
      visibleNotes: game.notesNear(display === 'falling' ? keysTop / PIXELS_PER_SECOND : 1),
      statusOf: game.statusOf,
      awaited: game.awaited,
      levelOf: (midi) => source.level(midi),
      pressed: source.heldKeys ? new Set(source.heldKeys()) : undefined,
      keyLabel,
      highlight: tutorial?.step?.highlight,
    };

    if (display === 'sheet') {
      const layout = sheet.layoutFor(game.song, width, keysTop);
      sheet.update(layout, game.clock, deltaSeconds);
      drawSheet(context, width, keysTop, {
        layout,
        scroll: sheet.scroll,
        clock: game.clock,
        played: playedNotes,
        statusOf: game.statusOf,
        awaited: game.awaited,
      });
      drawKeyboard(context, width, height, state);
    } else {
      draw(context, width, height, state);
    }

    const total = game.required.length;
    setScore(
      game.finished
        ? `done — <b>${game.hits}</b> hit, <i>${game.misses}</i> missed`
        : `<b>${game.hits}</b> / ${total}${game.misses ? ` &nbsp;<i>${game.misses} missed</i>` : ''}`,
    );
  }

  if (tutorial) checkTutorial(timestamp);

  debugCountdown -= deltaSeconds;
  if (debugCountdown <= 0 && (!debugPanel.hidden || tutorial)) {
    debugCountdown = DEBUG_INTERVAL;
    if (!debugPanel.hidden) updateDebugPanel();
    if (tutorial) renderTutorialHeard(timestamp);
  }

  requestAnimationFrame(frame);
}

songLibrary.forEach((entry, index) => {
  songSelect.add(new Option(entry.name, String(index)));
});

element('back').onclick = () => {
  if (tutorial) endTutorial();
  else showScreen('home');
};
element('tutorialCard').onclick = () => startTutorial();
tutorialNext.onclick = advanceTutorial;
element('tutorialSkip').onclick = endTutorial;

songSelect.onchange = loadSelectedSong;
modeSelect.onchange = () => (modeSelect.value === 'free' ? startFreePlay() : startSong(currentSong));
handsSelect.onchange = timingSelect.onchange = () => startSong(currentSong);
element('restart').onclick = () => {
  startSong(currentSong);
  play();
};
element('freePlayCard').onclick = startFreePlay;
element('startCourse').onclick = () => startLesson(CHAPTERS[0]);

// ---------- settings ----------

const settingsDialog = element<HTMLDialogElement>('settings');
const settingsBody = element<HTMLDivElement>('settingsBody');
const settingsSearch = element<HTMLInputElement>('settingsSearch');
const voiceSelect = element<HTMLSelectElement>('voice');
const displaySelect = element<HTMLSelectElement>('display');
const settingsLinks = [...document.querySelectorAll<HTMLButtonElement>('.settingsNav button')];
const settingsSections = [...settingsBody.querySelectorAll<HTMLElement>('section')];

function remembered(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private mode: the choice just lasts this visit.
  }
}

function makeSynth(): Synth {
  const made = new Synth();
  made.voice = voiceSelect.value as Voice;
  return made;
}

function showVoiceStatus() {
  const status = element('voiceStatus');
  if (voiceSelect.value !== 'grand') {
    status.textContent = '';
    return;
  }
  const { loaded, total, failed } = grandPianoProgress();
  status.textContent =
    loaded === total
      ? 'Muestras listas.'
      : failed
        ? `Se cargaron ${loaded} de ${total} muestras; las que faltan suenan con la más cercana.`
        : `Cargando muestras: ${loaded} de ${total}. Mientras tanto suena el piano eléctrico.`;
}

function setVoice(voice: Voice) {
  voiceSelect.value = voice;
  if (synth) synth.voice = voice;
  remember('ezpiano.voice', voice);
  if (voice === 'grand') void preloadGrandPiano().then(showVoiceStatus);
  showVoiceStatus();
}

voiceSelect.onchange = async () => {
  setVoice(voiceSelect.value as Voice);
  // Choosing is a gesture: play a chord so the new instrument can be heard straight away.
  await resumeAudio();
  synth ??= makeSynth();
  for (const midi of [60, 64, 67]) synth.strike(midi);
};
setVoice(remembered('ezpiano.voice') === 'electric' ? 'electric' : 'grand');

displaySelect.onchange = () => setDisplay(displaySelect.value as Display);

function openSettings() {
  settingsSearch.value = '';
  filterSettings('');
  showVoiceStatus();
  settingsDialog.showModal();
  // Positions only exist once the dialog is showing, so the current category is worked out now.
  settingsBody.scrollTop = 0;
  chosenUntil = 0;
  markCurrentCategory();
}
element('settingsToggle').onclick = openSettings;
element('settingsClose').onclick = () => settingsDialog.close();
// A click on the dimmed backdrop lands on the dialog itself, outside its content.
settingsDialog.addEventListener('click', (event) => {
  if (event.target === settingsDialog) settingsDialog.close();
});

/** While a clicked category scrolls into place, the scroll should not argue about which is current. */
let chosenUntil = 0;
const markCategory = (id: string | undefined) => {
  for (const link of settingsLinks) link.setAttribute('aria-current', String(link.dataset.section === id));
};

for (const link of settingsLinks) {
  link.onclick = () => {
    const section = element(link.dataset.section!);
    markCategory(section.id);
    chosenUntil = performance.now() + 800;
    settingsBody.scrollTo({ top: section.offsetTop - 8, behavior: reducedMotion ? 'auto' : 'smooth' });
  };
}

/**
 * The category whose heading has reached the top of the list is the current one; at the very
 * bottom it is the last, which is too short to ever reach the top.
 */
function markCurrentCategory() {
  if (performance.now() < chosenUntil) return;
  const visible = settingsSections.filter((section) => !section.hidden);
  let current = visible[0];
  for (const section of visible) {
    if (section.offsetTop - 40 <= settingsBody.scrollTop) current = section;
  }
  const atBottom = settingsBody.scrollTop + settingsBody.clientHeight >= settingsBody.scrollHeight - 2;
  if (atBottom && settingsBody.scrollTop > 0) current = visible[visible.length - 1];
  markCategory(current?.id);
}
settingsBody.addEventListener('scroll', markCurrentCategory, { passive: true });

/** Accent-blind and case-blind: "musica" finds "música". */
const plain = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function filterSettings(query: string) {
  const wanted = plain(query.trim());
  for (const section of settingsSections) {
    let shown = 0;
    for (const row of section.querySelectorAll<HTMLElement>('.setting')) {
      // The timing row stays hidden when the song has nothing for it to do.
      if (row === timingLabel && !currentSong.asPerformed) continue;
      const match = !wanted || plain(row.textContent ?? '').includes(wanted);
      row.hidden = !match;
      if (match) shown++;
    }
    section.hidden = shown === 0;
    const link = settingsLinks.find((candidate) => candidate.dataset.section === section.id);
    if (link) link.hidden = section.hidden;
  }
  element('settingsEmpty').hidden = settingsSections.some((section) => !section.hidden);
  markCurrentCategory();
}
settingsSearch.addEventListener('input', () => filterSettings(settingsSearch.value));

/** Falling notes or sheet music: the same game, drawn two ways. Remembered per browser. */
function savedDisplay(): Display {
  try {
    return localStorage.getItem('ezpiano.display') === 'sheet' ? 'sheet' : 'falling';
  } catch {
    return 'falling';
  }
}

function setDisplay(next: Display) {
  display = next;
  displaySelect.value = next;
  sheetToggle.textContent = display === 'sheet' ? '▼ Falling' : '♫ Sheet';
  try {
    localStorage.setItem('ezpiano.display', display);
  } catch {
    // Private mode: the choice just lasts this visit.
  }
}

const sheetToggle = element<HTMLButtonElement>('sheetToggle');
sheetToggle.onclick = () => setDisplay(display === 'sheet' ? 'falling' : 'sheet');
setDisplay(display);
// The clefs come from a web font; ask for it now so the first sheet draws with it.
document.fonts?.load?.(`24px ${MUSIC_FONT}`, '\u{1D11E}\u{1D122}').catch(() => {});

attachViewGestures(
  canvas,
  view,
  (y) => y < canvas.clientHeight - keybedHeight(canvas.clientHeight),
  () => layoutKeys(),
);
const zoomBy = (factor: number) => {
  view.zoomAround(factor, canvas.clientWidth / 2, canvas.clientWidth, performance.now(), false);
  layoutKeys();
};
element('zoomIn').onclick = () => zoomBy(1.4);
// Safari zooms the whole page on a pinch unless its own gesture events are refused.
for (const type of ['gesturestart', 'gesturechange']) {
  document.addEventListener(type, (event) => event.preventDefault(), { passive: false });
}
element('zoomOut').onclick = () => zoomBy(1 / 1.4);
startButton.onclick = () => (paused ? play() : setPaused(true));
debugToggle.onchange = () => {
  debugPanel.hidden = !debugToggle.checked;
  debugCountdown = 0;
};
soundToggle.onchange = async () => {
  // Ticking the box is itself a gesture, so the synth can prove it works right now.
  await resumeAudio();
  synth ??= makeSynth();
  synth.enabled = soundToggle.checked;
  if (soundToggle.checked) synth.play(72, 0.6, 0.5);
  describeSource();
};
sourceSelect.onchange = () => switchSource(sourceSelect.value);

// A select left focused eats the next letters as type-ahead, and those letters are notes.
for (const select of document.querySelectorAll('select')) {
  select.addEventListener('change', () => select.blur());
}


tempoSlider.oninput = () => {
  game.tempo = Number(tempoSlider.value) / 100;
  element('tempoValue').textContent = `${tempoSlider.value}%`;
};
sensitivitySlider.oninput = () => {
  applySensitivity();
  element('sensitivityValue').textContent = `${sensitivitySlider.value} dB`;
};

/** A dropped file joins the library, so it shows on the home screen and in the picker too. */
function addDroppedSong(song: Song) {
  const index = songLibrary.length;
  songLibrary.push({ name: song.name, load: async () => song });
  loadedSongs.set(index, song);
  songSelect.add(new Option(song.name, String(index)));
  songSelect.value = String(index);
  renderHome();

  startSong(song);
  showScreen('play');
  play();
}

document.body.addEventListener('dragover', (event) => {
  event.preventDefault();
  if (document.body.dataset.screen === 'play') dropOverlay.classList.add('active');
});
document.body.addEventListener('dragleave', () => dropOverlay.classList.remove('active'));
document.body.addEventListener('drop', async (event) => {
  event.preventDefault();
  dropOverlay.classList.remove('active');

  const file = event.dataTransfer?.files[0];
  if (!file) return;
  try {
    addDroppedSong(parseMidiFile(file.name.replace(/\.mid$/i, ''), await file.arrayBuffer()));
  } catch (error) {
    setStatus(`Could not read ${file.name}: ${(error as Error).message}`);
  }
});

window.addEventListener('keydown', (event) => {
  if (event.code !== 'Space' || settingsDialog.open) return;
  event.preventDefault();
  if (paused) play();
  else setPaused(true);
});

document.body.classList.toggle('touch', touchDevice);
if (touchDevice) sourceSelect.querySelector('option[value="keys"]')?.remove();
sourceSelect.value = sourceKind();
useAudioSessionFor('playback');

new ResizeObserver(resizeCanvas).observe(canvas);
resizeCanvas();
renderHome();
renderLessons();

// ---------- home: theme, section links, and the 3D stage ----------

const homeElement = element<HTMLElement>('home');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const homeSections = ['inicio', 'lecciones', 'canciones'].map((id) => element<HTMLElement>(id));
const themeButtons = [...document.querySelectorAll<HTMLButtonElement>('.themes button')];

function savedTheme(): HomeTheme {
  try {
    const saved = localStorage.getItem('ezpiano.theme');
    return saved === 'cold' || saved === 'metal' ? saved : 'warm';
  } catch {
    return 'warm';
  }
}

function setTheme(theme: HomeTheme) {
  homeElement.dataset.theme = theme;
  for (const button of themeButtons) button.setAttribute('aria-checked', String(button.dataset.theme === theme));
  stage3d?.setTheme(theme);
  try {
    localStorage.setItem('ezpiano.theme', theme);
  } catch {
    // Private mode: the theme just lasts this visit.
  }
}

for (const button of themeButtons) button.onclick = () => setTheme(button.dataset.theme as HomeTheme);
setTheme(savedTheme());

// Links to each section, and a bar that shows which one is in view.
const navButtons = [...document.querySelectorAll<HTMLButtonElement>('.sectionNav button')];
for (const link of document.querySelectorAll<HTMLButtonElement>('#home [data-target]')) {
  link.onclick = () =>
    element(link.dataset.target!).scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' });
}
function updateSectionNav() {
  const middle = homeElement.getBoundingClientRect().top + homeElement.clientHeight / 2;
  let current = 0;
  homeSections.forEach((section, index) => {
    if (section.getBoundingClientRect().top <= middle) current = index;
  });
  navButtons.forEach((button, index) => button.setAttribute('aria-current', String(index === current)));
}
homeElement.addEventListener('scroll', updateSectionNav, { passive: true });

// A tap on empty page, anywhere the piano shows through, plays a note on it.
homeElement.addEventListener('click', (event) => {
  const target = event.target as Element;
  if (target.matches('.homeContent, .homeContent > section, .sceneBody')) stage3d?.tap();
});

// Arrows for a mouse, which cannot swipe a row sideways.
for (const arrow of document.querySelectorAll<HTMLButtonElement>('[data-scroll]')) {
  arrow.onclick = () => {
    const row = element(arrow.dataset.scroll!);
    row.scrollBy({ left: Number(arrow.dataset.direction) * row.clientWidth * 0.8, behavior: reducedMotion ? 'auto' : 'smooth' });
  };
}

// The 3D stage is decoration: it loads after everything else and failing costs nothing.
startLanding(element('stage3d'), {
  reducedMotion,
  theme: savedTheme(),
  scroller: homeElement,
  sections: homeSections,
  onStrike: soundKey,
  onModel: (found) => (element('modelCredit').hidden = !found),
})
  .then((landing) => {
    stage3d = landing;
    landing?.setActive(document.body.dataset.screen === 'home');
  })
  .catch((error) => console.warn('3D stage unavailable:', error));
setStatus(
  touchDevice
    ? 'Press Start and tap the keys. Set Listen to Microphone to play on a real piano.'
    : 'Press Start. Set Listen to Microphone to play on a real piano.',
);

let lastTimestamp: number | undefined;
requestAnimationFrame(frame);
