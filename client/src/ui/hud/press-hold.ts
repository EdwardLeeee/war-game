// A finger (or the mouse) on the selection panel or the command area, or what scrolls in them still scrolling: those
// panels are not built again meanwhile (ceo 2026-12-06, A). Built again under a finger, the button pressed is taken out
// and WebKit sends no click for it; built again while scrolled, the panel went back to its top. Seen on 走一遍's part 4
// (932 × 430, 1.5 CPUs, 4 runs in 4): ⌄'s click came, then the main city's panel was built again 22–275 ms after (its
// key: the queue, 暫停…) and its scroll went back to 0, the 召回 line under its foot again.

/**
 * What the hold covers: the selection panel, its bar and ？, the command area (its 更多 inside), and any button. On a
 * button: what else is drawn holds still too (enter-layer.ts, the alert arrows). iOS's WebKit takes a tap during which
 * new content showed for a hover, and sends no click (its content change observer: from touchstart to the tap; not in
 * Playwright's WebKit, not verified): mobile's run 47536927748, 取消進駐 pressed, 進駐's edge arrows (buttons) taken out
 * and made again under the finger, no click.
 */
const ROOTS = ".sel-info, .sel-bar, .sel-help, .cmds, button, [role=button]";
/** After the finger lifts, the click comes at most this late (a busy page); none after a drag or a scroll. */
const CLICK_WAIT_MS = 500;
/** Scrolling (a fling, ⌄'s smooth scroll) still, while scroll events came this recently. */
const SCROLL_QUIET_MS = 250;
/**
 * A press held longer than this holds no more: a press that never ends (the mouse let go outside the window, no pointerup)
 * must not keep the panels as they are for good. A long press on a button past it: built again as before the hold.
 */
const HOLD_MAX_MS = 4000;
let holdMaxMs = HOLD_MAX_MS;

/**
 * Tests: a press holds this long at most (HOLD_MAX_MS otherwise). A test holding while the game changes what is under
 * the finger, on a machine whose WebKit draws a frame in seconds (2 s for the first, 1.5 CPUs and another test beside it),
 * would reach HOLD_MAX_MS before the change is drawn (held-fall.spec).
 */
export function holdMaxForTest(ms: number): void {
  holdMaxMs = ms;
}

/** Made once for the page (pressHeld); its listeners stay as long as it does. */
class PressHold {
  /** Pointers down that went down on a panel. */
  private readonly pointers = new Set<number>();
  /** Fingers on the screen that went down on a panel (a pan the browser took: its pointer cancelled, the finger still on). */
  private touching = false;
  /** Held till then (after a lift: its click on its way). */
  private until = 0;
  /** When the first pointer or finger of this press went down. */
  private downAt = 0;
  private scrolledAt = Number.NEGATIVE_INFINITY;

  constructor() {
    const onPanel = (t: EventTarget | null) => t instanceof Element && t.closest(ROOTS) !== null;
    const down = (e: PointerEvent) => {
      if (!onPanel(e.target)) return;
      if (this.pointers.size === 0 && !this.touching) this.downAt = performance.now();
      this.pointers.add(e.pointerId);
    };
    // A mouse let go outside the window: no pointerup, but its next move here has no button down.
    const moved = (e: PointerEvent) => {
      if (e.pointerType === "mouse" && e.buttons === 0 && this.pointers.delete(e.pointerId) && this.pointers.size === 0) this.until = 0;
    };
    // The page left (another app, a dialog of the system): whatever was down is not any more.
    const left = () => {
      this.pointers.clear();
      this.touching = false;
      this.until = 0;
    };
    const up = (e: PointerEvent) => {
      if (!this.pointers.delete(e.pointerId)) return;
      if (this.pointers.size === 0) this.until = performance.now() + CLICK_WAIT_MS;
    };
    // The click after the lift went out (its listeners have run: the panels build again on a later frame).
    const clicked = () => {
      if (this.pointers.size === 0 && !this.touching) this.until = 0;
    };
    const touchStart = (e: TouchEvent) => {
      if (!onPanel(e.target)) return;
      if (this.pointers.size === 0 && !this.touching) this.downAt = performance.now();
      this.touching = true;
    };
    const touchEnd = (e: TouchEvent) => {
      if (!this.touching || e.touches.length > 0) return;
      this.touching = false;
      this.until = Math.max(this.until, performance.now() + CLICK_WAIT_MS);
    };
    // Scroll events do not bubble: caught going down to what scrolls.
    const scrolled = (e: Event) => {
      if (onPanel(e.target)) this.scrolledAt = performance.now();
    };
    const opts = { capture: true, passive: true };
    document.addEventListener("pointerdown", down, opts);
    document.addEventListener("pointermove", moved, opts);
    addEventListener("blur", left);
    document.addEventListener("pointerup", up, opts);
    document.addEventListener("pointercancel", up, opts);
    document.addEventListener("click", clicked, opts);
    document.addEventListener("touchstart", touchStart, opts);
    document.addEventListener("touchend", touchEnd, opts);
    document.addEventListener("touchcancel", touchEnd, opts);
    document.addEventListener("scroll", scrolled, opts);
  }

  /** A finger or the mouse on the panels, their click still to come, or a scroll in them going on. */
  held(): boolean {
    const now = performance.now();
    const pressed = (this.pointers.size > 0 || this.touching) && now - this.downAt < holdMaxMs;
    return pressed || now < this.until || now - this.scrolledAt < SCROLL_QUIET_MS;
  }
}

/** The page's one hold, made at its first use (the panels', enter-layer.ts', the alert arrows'). */
let shared: PressHold | null = null;

/** A finger or the mouse on the panels or a button, its click still to come, or a scroll in the panels going on. */
export function pressHeld(): boolean {
  shared ??= new PressHold();
  return shared.held();
}
