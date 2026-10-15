/**
 * Horizontal zoom and pan for the keybed.
 *
 * On a phone a song's whole range squeezes each key to a sliver too thin to hit. Zooming in
 * makes the keys a playable size, and while nobody is dragging, the view follows the music so
 * the next notes stay on screen.
 */

/** At full zoom, this many white keys fill the screen: an octave. */
const WHITE_KEYS_AT_MAX_ZOOM = 7;
/** After the player pans or zooms by hand, the view leaves them alone this long. */
const MANUAL_HOLD_MS = 4000;
/** Keep followed notes this far in from the edge, as a share of the screen width. */
const FOLLOW_MARGIN = 0.12;
/** How quickly the view catches up with the music, per second. */
const FOLLOW_RATE = 6;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

export class KeybedView {
  zoom = 1;
  /** CSS pixels of the zoomed keybed scrolled off the left edge. */
  offset = 0;
  private manualUntil = 0;

  constructor(private whiteKeyCount = 14) {}

  get maxZoom(): number {
    return Math.max(1, this.whiteKeyCount / WHITE_KEYS_AT_MAX_ZOOM);
  }

  /** A new song or free play: different range, same zoom where it still fits. */
  setRange(whiteKeyCount: number, width: number) {
    this.whiteKeyCount = whiteKeyCount;
    this.clamp(width);
  }

  /** Zoom so a white key is at least this wide, for fingers; never zooms out. */
  fitKeysTo(minKeyWidth: number, width: number) {
    const wanted = (minKeyWidth * this.whiteKeyCount) / Math.max(1, width);
    if (wanted > this.zoom) this.zoom = wanted;
    this.clamp(width);
  }

  /** Scale by `factor`, keeping the point under `focusX` where it is. */
  zoomAround(factor: number, focusX: number, width: number, now: number, holdView = true) {
    const before = this.zoom;
    this.zoom = clamp(before * factor, 1, this.maxZoom);
    this.offset = (this.offset + focusX) * (this.zoom / before) - focusX;
    this.clamp(width);
    if (holdView) this.manualUntil = now + MANUAL_HOLD_MS;
  }

  panBy(deltaX: number, width: number, now: number) {
    this.offset -= deltaX;
    this.clamp(width);
    this.manualUntil = now + MANUAL_HOLD_MS;
  }

  /** Scroll so `x`, in zoomed keybed pixels from its left end, sits mid-screen. */
  centerOn(x: number, width: number) {
    this.offset = x - width / 2;
    this.clamp(width);
  }

  reset(width: number) {
    this.zoom = 1;
    this.clamp(width);
  }

  /**
   * Ease toward keeping [left, right] on screen. Both are in zoomed keybed pixels, measured
   * from the keybed's left end rather than the screen's.
   */
  follow(left: number, right: number, width: number, now: number, deltaSeconds: number) {
    if (this.zoom <= 1 || now < this.manualUntil) return;

    const margin = width * FOLLOW_MARGIN;
    let target = this.offset;
    if (right - left > width - 2 * margin) target = (left + right) / 2 - width / 2;
    else if (left < this.offset + margin) target = left - margin;
    else if (right > this.offset + width - margin) target = right - width + margin;
    if (target === this.offset) return;

    const step = 1 - Math.exp(-FOLLOW_RATE * deltaSeconds);
    this.offset += (target - this.offset) * step;
    this.clamp(width);
  }

  private clamp(width: number) {
    this.zoom = clamp(this.zoom, 1, this.maxZoom);
    this.offset = clamp(this.offset, 0, width * (this.zoom - 1));
  }
}

type Point = { x: number; y: number };

/**
 * Pinch to zoom and drag to pan, for pointers that start above the keys. The keybed itself is
 * left alone so playing it never scrolls it. On a desktop, a trackpad pinch (ctrl + wheel)
 * zooms and a sideways scroll pans.
 */
export function attachViewGestures(
  surface: HTMLElement,
  view: KeybedView,
  isAboveKeys: (y: number) => boolean,
  onChange: () => void,
) {
  const pointers = new Map<number, Point>();
  const local = (event: { clientX: number; clientY: number }): Point => {
    const box = surface.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  const width = () => surface.clientWidth;

  surface.addEventListener('pointerdown', (event) => {
    const point = local(event);
    if (!isAboveKeys(point.y)) return;
    pointers.set(event.pointerId, point);
    try {
      surface.setPointerCapture(event.pointerId);
    } catch {
      // Without capture a drag that leaves the canvas just ends early.
    }
  });

  surface.addEventListener('pointermove', (event) => {
    const before = pointers.get(event.pointerId);
    if (!before) return;
    const after = local(event);
    const now = performance.now();

    const others = [...pointers].filter(([id]) => id !== event.pointerId).map(([, point]) => point);
    pointers.set(event.pointerId, after);

    if (!others.length) {
      view.panBy(after.x - before.x, width(), now);
    } else {
      const anchor = others[0];
      const spanBefore = Math.max(20, Math.abs(before.x - anchor.x));
      const spanAfter = Math.max(20, Math.abs(after.x - anchor.x));
      const middleBefore = (before.x + anchor.x) / 2;
      const middleAfter = (after.x + anchor.x) / 2;
      view.zoomAround(spanAfter / spanBefore, middleAfter, width(), now);
      view.panBy(middleAfter - middleBefore, width(), now);
    }
    onChange();
  });

  const release = (event: PointerEvent) => pointers.delete(event.pointerId);
  surface.addEventListener('pointerup', release);
  surface.addEventListener('pointercancel', release);
  surface.addEventListener('lostpointercapture', release);

  surface.addEventListener(
    'wheel',
    (event) => {
      const now = performance.now();
      if (event.ctrlKey) {
        event.preventDefault();
        view.zoomAround(Math.exp(-event.deltaY * 0.01), local(event).x, width(), now);
      } else if (Math.abs(event.deltaX) > Math.abs(event.deltaY) || event.shiftKey) {
        event.preventDefault();
        view.panBy(-(event.deltaX || event.deltaY), width(), now);
      } else {
        return;
      }
      onChange();
    },
    { passive: false },
  );
}
