/**
 * Sideways swipes for turning pages, shared by the story pager and the e-book reader. A swipe
 * counts once the finger has moved a short way sideways, or less if it was a quick flick, like
 * other e-readers. Mostly-vertical movement is left alone (for scrolling and selecting text).
 */

/** How far (CSS px) a slow drag must go to turn the page. */
const TURN_PX = 30;
/** A quick flick turns the page after only this far... */
const FLICK_PX = 10;
/** ...if it moved at least this fast (px per ms). */
const FLICK_SPEED = 0.18;
/** Movement before deciding whether a gesture is sideways or up/down. */
const LOCK_PX = 8;

export class SwipeTracker {
  private x0 = 0;
  private y0 = 0;
  private t0 = 0;
  private lastX = 0;
  private lastT = 0;
  private axis: 'none' | 'x' | 'y' = 'none';
  private active = false;

  start(x: number, y: number, t = performance.now()): void {
    this.x0 = this.lastX = x;
    this.y0 = y;
    this.t0 = this.lastT = t;
    this.axis = 'none';
    this.active = true;
  }

  /** The sideways drag so far, or null while it isn't (yet) a sideways gesture. */
  move(x: number, y: number, t = performance.now()): number | null {
    if (!this.active) return null;
    const dx = x - this.x0;
    const dy = y - this.y0;
    if (this.axis === 'none' && Math.hypot(dx, dy) >= LOCK_PX) this.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
    // Speed is measured over the latest stretch of the gesture, so a pause then a flick counts.
    if (t - this.lastT > 80) {
      this.lastX = x;
      this.lastT = t;
    }
    return this.axis === 'x' ? dx : null;
  }

  /** Ends the gesture: 1 for the next page, -1 for the previous one, 0 for no turn. */
  end(x: number, y: number, t = performance.now()): 1 | -1 | 0 {
    if (!this.active) return 0;
    this.active = false;
    const dx = x - this.x0;
    const dy = y - this.y0;
    if (this.axis === 'y' || Math.abs(dx) <= Math.abs(dy)) return 0;
    const recent = Math.abs(x - this.lastX) / Math.max(1, t - this.lastT);
    const overall = Math.abs(dx) / Math.max(1, t - this.t0);
    const fast = Math.max(recent, overall) >= FLICK_SPEED;
    if (Math.abs(dx) >= TURN_PX || (fast && Math.abs(dx) >= FLICK_PX)) return dx < 0 ? 1 : -1;
    return 0;
  }

  cancel(): void {
    this.active = false;
  }

  get dragging(): boolean {
    return this.active && this.axis === 'x';
  }
}
