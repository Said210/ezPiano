/**
 * The home screen's stage: a grand piano that the page scrolls around.
 *
 * The canvas fills the window behind the page and the camera travels with the scroll, staying
 * close rather than backing away: the whole instrument with the opening words, then down to the
 * bass end of the keyboard and along the keys to the treble while the lessons are on screen,
 * then up over the whole piano for the songs. The opening view backs off exactly enough
 * for the piano's silhouette to fill its part of the screen (the right half on a wide screen, the top half on
 * an upright one), and so does the view from above; the close-ups are framed by how much
 * keyboard they show.
 * The app's falling notes drop into it in time to Ode to Joy, the tune from lesson 3, and a
 * tap on the stage plays a note.
 *
 * The look follows the home screen's theme: a matte, clay-like piano in the theme's colours,
 * soft shadows, flat notes in the accent colour.
 *
 * three.js loads from a CDN at a pinned version rather than from node_modules, so the page
 * works without an install step, and nothing here blocks the app: without WebGL or the
 * network the plain page is all anyone sees.
 *
 * The model is "Grand Piano" by Amatsukast on Sketchfab (CC BY-NC-SA 4.0). Downloading it needs
 * a Sketchfab account, so it is not in the repo: save it as public/models/grand-piano.glb (or
 * unzip the glTF into public/models/grand-piano/). Until then a piano built here stands in,
 * and its keys go down as the notes land.
 */

const THREE_VERSION = '0.169.0';
const CDN = `https://cdn.jsdelivr.net/npm/three@${THREE_VERSION}`;
const MODEL_URLS = ['/models/grand-piano.glb', '/models/grand-piano/scene.gltf'];

// Typed loosely on purpose: three's types would need an install this page avoids.
type Three = any;
const importFromCdn = (path: string): Promise<any> => import(/* @vite-ignore */ `${CDN}/${path}`);

export type HomeTheme = 'warm' | 'cold' | 'metal';

/** Colours per theme, matching the CSS custom properties of the same names. */
const PALETTES: Record<HomeTheme, {
  body: number; whiteKey: number; blackKey: number; plate: number;
  accent: number; second: number; sky: number; ground: number; shadow: number;
}> = {
  warm: { body: 0xe8e6e3, whiteKey: 0xfbfbfa, blackKey: 0x2e2e31, plate: 0xd6d2cc, accent: 0xf05a14, second: 0x2b2b2e, sky: 0xffffff, ground: 0xd9d4ce, shadow: 0.16 },
  cold: { body: 0xd6dbe6, whiteKey: 0xf4f5f9, blackKey: 0x3a3f4e, plate: 0xc5cbd9, accent: 0x7b6cf6, second: 0x363b4b, sky: 0xf4f6ff, ground: 0xc9cfdc, shadow: 0.16 },
  metal: { body: 0x55688a, whiteKey: 0xe6ecf5, blackKey: 0x222b39, plate: 0x485a78, accent: 0x3ce3f0, second: 0xf1f5fb, sky: 0xc9d8ee, ground: 0x2c374a, shadow: 0.32 },
};

export type Landing = {
  /** Pause rendering while the home screen is not showing. */
  setActive(active: boolean): void;
  setTheme(theme: HomeTheme): void;
  /** Play a note on the stage: it sounds, lights its key and floats up from it. */
  tap(): void;
};

export type LandingOptions = {
  reducedMotion: boolean;
  theme: HomeTheme;
  /** The element that scrolls, and the sections whose positions steer the camera. */
  scroller: HTMLElement;
  sections: HTMLElement[];
  /** Sound a tapped note; the page itself never makes a sound unasked. */
  onStrike?: (midi: number) => void;
  /** Whether the Sketchfab model was found, so its credit can be shown. */
  onModel?: (found: boolean) => void;
};

// Ode to Joy, right hand, then a long left-hand note under each bar.
const BPM = 84;
const MELODY: [string, number][] = [
  ['E4', 1], ['E4', 1], ['F4', 1], ['G4', 1], ['G4', 1], ['F4', 1], ['E4', 1], ['D4', 1],
  ['C4', 1], ['C4', 1], ['D4', 1], ['E4', 1], ['E4', 1.5], ['D4', 0.5], ['D4', 2],
  ['E4', 1], ['E4', 1], ['F4', 1], ['G4', 1], ['G4', 1], ['F4', 1], ['E4', 1], ['D4', 1],
  ['C4', 1], ['C4', 1], ['D4', 1], ['E4', 1], ['D4', 1.5], ['C4', 0.5], ['C4', 2],
];
const BASS = ['C3', 'G3', 'C3', 'G3', 'C3', 'G3', 'C3', 'C3'];
const PHRASE_BEATS = 32;
const REST_BETWEEN_LOOPS = 4;
const TAP_NOTES = ['C4', 'D4', 'E4', 'G4', 'A4', 'C5', 'D5', 'E5'];

const LETTER: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const midiOf = (name: string) => (Number(name.slice(-1)) + 1) * 12 + LETTER[name[0]];
const isBlack = (midi: number) => [1, 3, 6, 8, 10].includes(midi % 12);

/** Fit the longest side of the piano to this, whatever units the model came in. */
const PIANO_SIZE = 3.2;
const FALL_SPEED = 1.5;
const FALL_FROM = 3.4;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (x: number) => x * x * (3 - 2 * x);
const easeOut = (x: number) => 1 - (1 - clamp01(x)) ** 3;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Part of the canvas, as fractions of its width and height: left, top, width, height. */
type Region = [number, number, number, number];

/** A view: which way the camera faces, what it looks at, from how far, and where on screen. */
type Pose = {
  yaw: number;
  pitch: number;
  look: [number, number, number];
  distance: number;
  /** The part of the screen the subject is centred in. */
  region: Region;
  /**
   * Where on screen the look point goes, when that is not the region's centre: in perspective
   * the near end of a piano looms larger than the far one, so centring the silhouette means
   * aiming slightly off the middle.
   */
  aim?: [number, number];
};

/**
 * How much keyboard a close-up shows across its region, in the piano's units (a white key is
 * about 0.035): some sixteen white keys beside the text on a wide screen, twelve on a phone.
 */
const KEYS_CLOSE_UP_WIDE = 0.56;
const KEYS_CLOSE_UP_UPRIGHT = 0.42;
/** The stretch of keyboard the close-up travels along while the lessons are on screen: C3 to C6. */
const TRAVEL_FROM = 48;
const TRAVEL_TO = 84;

const FIELD_OF_VIEW = 30;
/** Wider than this and the text sits beside the piano; narrower and it sits below. */
const WIDE_ASPECT = 1.15;

type Bar = { mesh: any; glow: any; midi: number; at: number; length: number; rising: boolean; landed: boolean; left: boolean };

export async function startLanding(host: HTMLElement, options: LandingOptions): Promise<Landing | undefined> {
  const probe = document.createElement('canvas');
  if (!probe.getContext('webgl2') && !probe.getContext('webgl')) return undefined;

  const THREE: Three = await importFromCdn('+esm');
  let palette = PALETTES[options.theme];

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.className = 'stageCanvas';
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FIELD_OF_VIEW, 1, 0.1, 100);

  // ---------- flat studio light: a broad sky, one soft key light, a gentle fill ----------
  const sky = new THREE.HemisphereLight(palette.sky, palette.ground, 2.1);
  scene.add(sky);
  const key = new THREE.DirectionalLight(0xffffff, 1.9);
  key.position.set(3, 8, 4.5);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.radius = 6;
  key.shadow.bias = -0.0004;
  Object.assign(key.shadow.camera, { left: -3.5, right: 3.5, top: 3.5, bottom: -3.5, near: 1, far: 20 });
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xffffff, 0.55);
  fill.position.set(-4, 3, -2);
  scene.add(fill);

  const floorMaterial = new THREE.ShadowMaterial({ opacity: palette.shadow });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), floorMaterial);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  // ---------- the piano ----------
  const stand = new THREE.Group();
  scene.add(stand);
  const keys = new Map<number, any>();
  const clay = makeClay(THREE, palette);
  let piano = await loadModel();
  options.onModel?.(!!piano);
  if (!piano) piano = buildPiano(THREE, keys, clay);
  piano.traverse((part: any) => {
    if (part.isMesh) {
      part.castShadow = true;
      part.receiveShadow = true;
    }
  });
  stand.add(piano);

  // Same footing for either piano: centred, standing on the floor, a known size.
  const box = new THREE.Box3().setFromObject(piano);
  const size = box.getSize(new THREE.Vector3());
  piano.scale.multiplyScalar(PIANO_SIZE / Math.max(size.x, size.z));
  box.setFromObject(piano);
  const center = box.getCenter(new THREE.Vector3());
  piano.position.x -= center.x;
  piano.position.z -= center.z;
  piano.position.y -= box.min.y;
  box.setFromObject(piano);
  scene.updateMatrixWorld(true);

  // Where the keyboard is: exact for the built piano, the front of the case for a model.
  const keyboard = keys.size
    ? keys.get(64).getWorldPosition(new THREE.Vector3())
    : new THREE.Vector3(0, box.max.y * 0.62, box.max.z * 0.75);

  // Where each note lands: on its own key when we built the piano, inside the lid otherwise.
  const landing = (midi: number) => {
    const target = keys.get(midi);
    if (target) {
      const at = target.getWorldPosition(new THREE.Vector3());
      return { x: at.x, y: at.y + 0.02, z: at.z, width: target.userData.width as number };
    }
    const across = (midi - 60) / 24;
    return { x: across * (box.max.x - box.min.x) * 0.55, y: box.max.y * 0.82, z: 0, width: 0.06 };
  };

  // ---------- falling notes, flat and in the theme's accent ----------
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const glowTexture = radialTexture(THREE);
  const bars: Bar[] = [];
  const pressedUntil = new Map<number, number>();

  const makeBar = (midi: number, left: boolean, at: number, length: number, rising: boolean) => {
    const place = landing(midi);
    const color = left ? palette.second : palette.accent;
    const mesh = new THREE.Mesh(unitBox, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.94 }));
    mesh.scale.set(place.width * 0.82, length, place.width * 0.82);
    mesh.position.set(place.x, place.y + FALL_FROM, place.z);
    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: glowTexture, color, transparent: true, opacity: 0, depthWrite: false }),
    );
    glow.scale.setScalar(0.3);
    scene.add(mesh, glow);
    bars.push({ mesh, glow, midi, at, length, rising, landed: false, left });
  };

  /** Hold a key down, lit in its hand's colour, until `until`. */
  const press = (midi: number, until: number, left: boolean) => {
    pressedUntil.set(midi, Math.max(until, pressedUntil.get(midi) ?? 0));
    const target = keys.get(midi);
    if (target) {
      target.position.y = target.userData.restY - 0.008;
      target.material = left ? clay.pressedLeft : clay.pressed;
    }
  };

  const updateBars = (now: number) => {
    for (const [midi, until] of pressedUntil) {
      if (now < until) continue;
      pressedUntil.delete(midi);
      const target = keys.get(midi);
      if (target) {
        target.position.y = target.userData.restY;
        target.material = isBlack(midi) ? clay.blackKey : clay.whiteKey;
      }
    }

    for (let index = bars.length - 1; index >= 0; index--) {
      const bar = bars[index];
      const target = landing(bar.midi);
      let bottom: number;
      if (bar.rising) {
        // A tapped note floats up out of its key, the way free play draws it.
        bottom = target.y + (now - bar.at) * FALL_SPEED;
        bar.mesh.material.opacity = Math.max(0, 0.94 - (now - bar.at) * 0.45);
      } else {
        bottom = Math.max(target.y, target.y + (bar.at - now) * FALL_SPEED);
      }
      const top = bar.rising ? bottom + bar.length : target.y + (bar.at - now) * FALL_SPEED + bar.length;
      if (!bar.landed && (bar.rising || now >= bar.at)) {
        bar.landed = true;
        // The key stays down for as long as the note lasts: until the bar has drained into it.
        press(bar.midi, bar.rising ? now + 0.3 : bar.at + bar.length / FALL_SPEED, bar.left);
      }

      const sinceLanding = Math.max(0, now - bar.at);
      bar.glow.position.set(target.x, target.y + 0.02, target.z);
      bar.glow.material.opacity = bar.landed ? Math.max(0, 0.6 - sinceLanding * 1.3) : 0;
      bar.glow.scale.setScalar(0.22 + sinceLanding * 0.5);

      const height = top - bottom;
      const gone = bar.rising
        ? bar.mesh.material.opacity <= 0
        : height <= 0.001 && bar.glow.material.opacity <= 0;
      if (gone) {
        scene.remove(bar.mesh, bar.glow);
        bar.mesh.material.dispose();
        bar.glow.material.dispose();
        bars.splice(index, 1);
        continue;
      }
      bar.mesh.visible = height > 0.001;
      bar.mesh.scale.y = Math.max(0.001, height);
      bar.mesh.position.set(target.x, (bottom + top) / 2, target.z);
    }
  };

  // The tune, scheduled ahead so each bar lands exactly on its beat.
  const beat = 60 / BPM;
  const loopSeconds = (PHRASE_BEATS + REST_BETWEEN_LOOPS) * beat;
  const schedule: { midi: number; offset: number; beats: number; left: boolean }[] = [];
  let position = 0;
  for (const [name, beats] of MELODY) {
    schedule.push({ midi: midiOf(name), offset: position * beat, beats, left: false });
    position += beats;
  }
  BASS.forEach((name, bar) => schedule.push({ midi: midiOf(name), offset: bar * 4 * beat, beats: 4, left: true }));
  schedule.sort((a, b) => a.offset - b.offset);

  const tuneStart = 1.8;
  let loopIndex = 0;
  let nextIndex = 0;
  const scheduleTune = (now: number) => {
    if (options.reducedMotion) return;
    const leadTime = FALL_FROM / FALL_SPEED;
    for (;;) {
      const item = schedule[nextIndex];
      const at = tuneStart + loopIndex * loopSeconds + item.offset;
      if (at - leadTime > now) return;
      makeBar(item.midi, item.left, at, item.beats * beat * FALL_SPEED * 0.86, false);
      nextIndex++;
      if (nextIndex >= schedule.length) {
        nextIndex = 0;
        loopIndex++;
      }
    }
  };

  // ---------- tap to play ----------
  let clock = 0;
  const tap = () => {
    const midi = midiOf(TAP_NOTES[Math.floor(Math.random() * TAP_NOTES.length)]);
    options.onStrike?.(midi);
    makeBar(midi, false, clock, 0.5, true);
  };
  renderer.domElement.addEventListener('click', tap);

  // ---------- camera: one view per section, fitted to its part of the screen ----------
  let width = 1;
  let height = 1;

  const tanHalf = Math.tan(((FIELD_OF_VIEW / 2) * Math.PI) / 180);

  /** Where a key is, exactly on the built piano and estimated along the front of a model. */
  const keyPosition = (midi: number): [number, number, number] => {
    const key = keys.get(midi);
    if (key) {
      const at = key.getWorldPosition(new THREE.Vector3());
      return [at.x, at.y, at.z];
    }
    const across = (midi - 21) / 87 - 0.5;
    return [across * (box.max.x - box.min.x) * 0.8, keyboard.y, keyboard.z];
  };

  /**
   * The shortest distance at which the piano itself, not its bounding box, still lands inside
   * the region, seen from this angle. A box or a sphere is mostly empty air round a grand piano
   * (there is nothing above the keys at lid height), so fitting one leaves the piano floating
   * small. Instead a few thousand of its real vertices are tested. Remembered per screen size.
   */
  const silhouette: [number, number, number][] = [];
  {
    let total = 0;
    piano.traverse((part: any) => {
      if (part.isMesh) total += part.geometry.attributes.position.count;
    });
    const stride = Math.max(1, Math.ceil(total / 3000));
    const point = new THREE.Vector3();
    piano.traverse((part: any) => {
      if (!part.isMesh) return;
      const positions = part.geometry.attributes.position;
      for (let index = 0; index < positions.count; index += stride) {
        point.fromBufferAttribute(positions, index).applyMatrix4(part.matrixWorld);
        silhouette.push([point.x, point.y, point.z]);
      }
    });
  }
  const fitted = new Map<string, { distance: number; aim: [number, number] }>();
  const fitPiano = (yaw: number, pitch: number, look: [number, number, number], region: Region) => {
    const key = `${width}x${height}|${yaw}|${pitch}|${region.join(',')}`;
    const known = fitted.get(key);
    if (known) return known;

    const aspect = width / height;
    const margin = 0.03;
    const back = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
    const forward = back.map((v) => -v);
    const rightLength = Math.hypot(forward[2], forward[0]);
    const right = [-forward[2] / rightLength, 0, forward[0] / rightLength];
    const up = [
      right[1] * forward[2] - right[2] * forward[1],
      right[2] * forward[0] - right[0] * forward[2],
      right[0] * forward[1] - right[1] * forward[0],
    ];

    /** The silhouette's extent on screen, as offsets from wherever the look point lands. */
    const extent = (distance: number) => {
      let left = Infinity;
      let rightmost = -Infinity;
      let top = Infinity;
      let bottom = -Infinity;
      for (const vertex of silhouette) {
        const v = vertex.map((value, i) => value - (look[i] + back[i] * distance));
        const depth = v[0] * forward[0] + v[1] * forward[1] + v[2] * forward[2];
        if (depth <= 0.1) return undefined;
        const x = (v[0] * right[0] + v[1] * right[1] + v[2] * right[2]) / (depth * tanHalf * aspect) / 2;
        const y = -(v[0] * up[0] + v[1] * up[1] + v[2] * up[2]) / (depth * tanHalf) / 2;
        left = Math.min(left, x);
        rightmost = Math.max(rightmost, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
      return { left, right: rightmost, top, bottom };
    };
    const fits = (distance: number) => {
      const span = extent(distance);
      return !!span && span.right - span.left <= region[2] - 2 * margin && span.bottom - span.top <= region[3] - 2 * margin;
    };

    let near = 0.5;
    let far = 80;
    for (let step = 0; step < 28; step++) {
      const middle = (near + far) / 2;
      if (fits(middle)) far = middle;
      else near = middle;
    }
    // Aim so the silhouette, not the look point, sits in the middle of the region.
    const span = extent(far)!;
    const aim: [number, number] = [
      region[0] + region[2] / 2 - (span.left + span.right) / 2,
      region[1] + region[3] / 2 - (span.top + span.bottom) / 2,
    ];
    const result = { distance: far, aim };
    fitted.set(key, result);
    return result;
  };

  /** Come in until this much width spans the region: a close-up, meant to run off the edges. */
  const closeDistance = (span: number, region: Region) => span / (2 * tanHalf * (width / height) * region[2]);

  /** The four views the scroll passes through, in order. */
  const poses = (): Pose[] => {
    const wide = width / height > WIDE_ASPECT;
    const right: Region = [0.47, 0.1, 0.5, 0.78];
    const left: Region = [0.03, 0.1, 0.5, 0.78];
    // Upright: the top half, below the header, above where the words and cards begin.
    const top: Region = [0.04, 0.08, 0.92, 0.42];
    const opening = wide ? right : top;
    const lessons = wide ? left : top;
    const songs = wide ? right : top;
    const keysSpan = wide ? KEYS_CLOSE_UP_WIDE : KEYS_CLOSE_UP_UPRIGHT;
    const middle: [number, number, number] = [0, box.max.y * 0.42, 0];
    return [
      { yaw: 0.62, pitch: 0.32, look: middle, ...fitPiano(0.62, 0.32, middle, opening), region: opening },
      { yaw: 0.38, pitch: 0.42, look: keyPosition(TRAVEL_FROM), distance: closeDistance(keysSpan, lessons), region: lessons },
      { yaw: 0.38, pitch: 0.42, look: keyPosition(TRAVEL_TO), distance: closeDistance(keysSpan, lessons), region: lessons },
      { yaw: -0.5, pitch: 1.25, look: middle, ...fitPiano(-0.5, 1.25, middle, songs), region: songs },
    ];
  };

  /** Where a section starts within the scroller's content. */
  const sectionTop = (section: HTMLElement) =>
    section.getBoundingClientRect().top - options.scroller.getBoundingClientRect().top + options.scroller.scrollTop;

  /**
   * Where along the four views the page is. The swoops in and out of the keyboard are eased;
   * the run along the keys is steady, so the keys pass at the speed of the scroll.
   */
  const scrollProgress = () => {
    const scroller = options.scroller;
    const view = scroller.clientHeight;
    const [, lessons, songs] = options.sections;
    const lessonsTop = sectionTop(lessons);
    const anchors = [0, lessonsTop, Math.max(lessonsTop + 1, lessonsTop + lessons.offsetHeight - view), sectionTop(songs)];
    const y = scroller.scrollTop;
    for (let segment = 0; segment < anchors.length - 1; segment++) {
      if (y >= anchors[segment + 1]) continue;
      const t = clamp01((y - anchors[segment]) / Math.max(1, anchors[segment + 1] - anchors[segment]));
      return segment + (segment === 1 ? t : smooth(t));
    }
    return anchors.length - 1;
  };

  let shown = 0;
  const pointer = { x: 0, y: 0, easedX: 0, easedY: 0 };
  window.addEventListener('pointermove', (event) => {
    pointer.x = event.clientX / window.innerWidth - 0.5;
    pointer.y = event.clientY / window.innerHeight - 0.5;
  });

  const lookAt = new THREE.Vector3();
  const placeCamera = (delta: number) => {
    const all = poses();
    const raw = scrollProgress();
    const target = options.reducedMotion ? Math.round(raw) : raw;
    shown = options.reducedMotion ? target : shown + (target - shown) * (1 - Math.exp(-7 * delta));
    if (Math.abs(target - shown) < 0.0005) shown = target;
    const from = all[Math.min(all.length - 1, Math.floor(shown))];
    const to = all[Math.min(all.length - 1, Math.floor(shown) + 1)];
    const t = shown - Math.floor(shown);
    const mix = (a: number, b: number) => lerp(a, b, t);

    pointer.easedX += (pointer.x - pointer.easedX) * 0.05;
    pointer.easedY += (pointer.y - pointer.easedY) * 0.05;
    const nudge = options.reducedMotion ? 0 : 1;
    const yaw = mix(from.yaw, to.yaw) + pointer.easedX * 0.12 * nudge;
    const pitch = mix(from.pitch, to.pitch) - pointer.easedY * 0.05 * nudge;
    const aimOf = (pose: Pose): [number, number] =>
      pose.aim ?? [pose.region[0] + pose.region[2] / 2, pose.region[1] + pose.region[3] / 2];
    const aim = [mix(aimOf(from)[0], aimOf(to)[0]), mix(aimOf(from)[1], aimOf(to)[1])];
    // Distances run from metres to centimetres: blend them on a log scale so the swoop is even.
    const distance = Math.exp(mix(Math.log(from.distance), Math.log(to.distance)));

    lookAt.set(mix(from.look[0], to.look[0]), mix(from.look[1], to.look[1]), mix(from.look[2], to.look[2]));
    camera.position.set(
      lookAt.x + Math.sin(yaw) * Math.cos(pitch) * distance,
      lookAt.y + Math.sin(pitch) * distance,
      lookAt.z + Math.cos(yaw) * Math.cos(pitch) * distance,
    );
    camera.lookAt(lookAt);
    // Slide the picture so the look point lands on its aim rather than the screen's centre.
    camera.setViewOffset(width, height, (0.5 - aim[0]) * width, (0.5 - aim[1]) * height, width, height);
  };

  const resize = () => {
    width = Math.max(1, host.clientWidth);
    height = Math.max(1, host.clientHeight);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };
  new ResizeObserver(resize).observe(host);
  resize();

  // ---------- the loop: only while the home screen is on show ----------
  let wanted = true;
  let frame = 0;
  let last: number | undefined;

  const render = (timestamp: number) => {
    frame = 0;
    const delta = last === undefined ? 0 : Math.min(0.1, (timestamp - last) / 1000);
    last = timestamp;
    clock += delta;

    // One opening moment: the piano turns into place as the page fades it in.
    const intro = options.reducedMotion ? 1 : easeOut(clock / 2);
    stand.position.y = (1 - intro) * -0.2;
    stand.rotation.y = (1 - intro) * -0.4;

    scheduleTune(clock);
    updateBars(clock);
    placeCamera(delta);
    renderer.render(scene, camera);
    host.classList.add('ready');
    run();
  };

  const run = () => {
    if (wanted && !document.hidden && !frame) frame = requestAnimationFrame(render);
  };
  const halt = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    last = undefined;
  };
  document.addEventListener('visibilitychange', () => (document.hidden ? halt() : run()));
  run();

  return {
    setActive(active: boolean) {
      wanted = active;
      if (active) run();
      else halt();
    },
    setTheme(theme: HomeTheme) {
      palette = PALETTES[theme];
      recolorClay(clay, palette);
      sky.color.set(palette.sky);
      sky.groundColor.set(palette.ground);
      floorMaterial.opacity = palette.shadow;
    },
    tap,
  };
}

type Clay = { body: any; whiteKey: any; blackKey: any; plate: any; pressed: any; pressedLeft: any };

/** Matte materials for the built piano, recoloured whenever the theme changes. */
function makeClay(THREE: Three, palette: (typeof PALETTES)[HomeTheme]): Clay {
  const matte = (roughness: number) => new THREE.MeshStandardMaterial({ roughness, metalness: 0 });
  const clay = {
    body: matte(0.78),
    whiteKey: matte(0.6),
    blackKey: matte(0.55),
    plate: matte(0.85),
    pressed: matte(0.5),
    pressedLeft: matte(0.5),
  };
  recolorClay(clay, palette);
  return clay;
}

function recolorClay(clay: Clay, palette: (typeof PALETTES)[HomeTheme]) {
  clay.body.color.set(palette.body);
  clay.whiteKey.color.set(palette.whiteKey);
  clay.blackKey.color.set(palette.blackKey);
  clay.plate.color.set(palette.plate);
  clay.pressed.color.set(palette.accent);
  clay.pressedLeft.color.set(palette.second);
}

async function loadModel(): Promise<any | undefined> {
  for (const url of MODEL_URLS) {
    try {
      // Vite answers unknown paths with index.html, so a 200 alone proves nothing.
      const head = await fetch(url, { method: 'HEAD' });
      if (!head.ok || (head.headers.get('content-type') ?? '').includes('text/html')) continue;
      const { GLTFLoader } = await importFromCdn('examples/jsm/loaders/GLTFLoader.js/+esm');
      const gltf = await new GLTFLoader().loadAsync(url);
      return gltf.scene;
    } catch {
      // A broken or missing file falls through to the next candidate, then to the built piano.
    }
  }
  return undefined;
}

/** A soft round spot, for the flash where a note lands. */
function radialTexture(THREE: Three) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const context = canvas.getContext('2d')!;
  const gradient = context.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 128, 128);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * A grand piano from primitives: case, plate, raised lid, music desk, legs, and all 88 keys as
 * separate meshes so they can go down when a note lands. Metres, with the keyboard facing +z.
 */
function buildPiano(THREE: Three, keys: Map<number, any>, clay: Clay) {
  const piano = new THREE.Group();

  // Top view of the case: straight bass side on the left, the curved bentside on the right.
  const outline = new THREE.Shape();
  outline.moveTo(-0.75, 0);
  outline.lineTo(0.75, 0);
  outline.lineTo(0.75, 0.55);
  outline.bezierCurveTo(0.75, 1.0, 0.15, 0.95, 0.05, 1.45);
  outline.bezierCurveTo(-0.02, 1.85, -0.25, 2.05, -0.5, 2.05);
  outline.quadraticCurveTo(-0.75, 2.05, -0.75, 1.8);
  outline.lineTo(-0.75, 0);

  const slab = (depth: number, material: any, inset = 1) => {
    const geometry = new THREE.ExtrudeGeometry(outline, {
      depth,
      bevelEnabled: depth > 0.05,
      bevelThickness: 0.02,
      bevelSize: 0.02,
      bevelSegments: 4,
      curveSegments: 40,
    });
    // Shape space is the floor plan; lay it flat with the keyboard edge toward +z.
    geometry.rotateX(-Math.PI / 2);
    geometry.scale(inset, 1, inset);
    return new THREE.Mesh(geometry, material);
  };

  const body = slab(0.3, clay.body);
  body.position.y = 0.62;
  piano.add(body);

  const plate = slab(0.004, clay.plate, 0.9);
  plate.position.set(-0.01, 0.935, -0.06);
  piano.add(plate);

  // The lid hinges on the straight side and props open.
  const hinge = new THREE.Group();
  hinge.position.set(-0.75, 0.95, 0);
  const lid = slab(0.018, clay.body);
  lid.position.x = 0.75;
  hinge.add(lid);
  hinge.rotation.z = 0.52;
  piano.add(hinge);

  const desk = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.24, 0.015), clay.body);
  desk.position.set(0, 1.07, -0.14);
  desk.rotation.x = -0.28;
  piano.add(desk);

  const keybed = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.09, 0.2), clay.body);
  keybed.position.set(0, 0.67, 0.09);
  piano.add(keybed);
  for (const side of [-1, 1]) {
    const cheek = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.1, 0.22), clay.body);
    cheek.position.set(side * 0.675, 0.75, 0.09);
    piano.add(cheek);
  }

  for (const [x, z] of [[-0.62, -0.02], [0.62, -0.02], [-0.5, -1.85]]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.04, 0.62, 24), clay.body);
    leg.position.set(x, 0.31, z);
    piano.add(leg);
  }
  const lyre = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.5, 0.05), clay.body);
  lyre.position.set(0, 0.36, -0.12);
  piano.add(lyre);

  // 88 keys, A0 to C8.
  const whiteCount = 52;
  const keyboardWidth = 1.28;
  const whiteWidth = keyboardWidth / whiteCount;
  const whiteGeometry = new THREE.BoxGeometry(whiteWidth * 0.94, 0.022, 0.15);
  const blackGeometry = new THREE.BoxGeometry(whiteWidth * 0.56, 0.024, 0.095);
  let whiteIndex = 0;
  for (let midi = 21; midi <= 108; midi++) {
    const black = isBlack(midi);
    const keyMesh = new THREE.Mesh(black ? blackGeometry : whiteGeometry, black ? clay.blackKey : clay.whiteKey);
    const x = black
      ? -keyboardWidth / 2 + whiteIndex * whiteWidth
      : -keyboardWidth / 2 + (whiteIndex + 0.5) * whiteWidth;
    const y = black ? 0.745 : 0.73;
    keyMesh.position.set(x, y, black ? 0.05 : 0.1);
    keyMesh.userData = { restY: y, width: black ? whiteWidth * 0.56 : whiteWidth * 0.94 };
    keys.set(midi, keyMesh);
    piano.add(keyMesh);
    if (!black) whiteIndex++;
  }
  return piano;
}
