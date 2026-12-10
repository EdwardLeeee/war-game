// 開局提示 after the battlefield has settled (ceo 2026-12-10, A′): 載入中 stays up, the game paused under it, until the
// first frames' costs are paid; then the loading screen goes and the hint opens in the same frame. Those costs, measured
// (WebKit in a container, 3 倍 art, main c10a02bc): 地面快取's first picture (ground-cache.ts, 1.0–1.2 s) and the next
// frame or two drawn with new state (0.34 s each), then frames of 3–4 ms. Under 載入中 only 2 frames with the ground
// came before it went, the camera still for one of them only, so the picture was taken in the frame after the hint
// opened: a 知道了 tapped then reached the page 1.28 s late and was cancelled (mobile's runs 48481557234, 48349503741).

/** The longest 載入中 waits for it (ceo 2026-12-10); then the hint opens as it did. */
export const SETTLE_MAX_MS = 3000;
/**
 * Settled: SETTLE_FRAMES frames in a row, each with the screen as it will stay, their gaps (one frame's end-of-render to
 * the next's) all under SETTLE_GAP_MS and the longest at most SETTLE_SPREAD times the shortest: the frames cost what
 * they will cost from now on, whatever the device (ceo 2026-12-10: not under 50 ms, which a slow phone never reaches and
 * would pay the whole SETTLE_MAX_MS for on every start; Chromium in a container drew a frame every 150–300 ms).
 */
export const SETTLE_FRAMES = 3;
export const SETTLE_GAP_MS = 250;
export const SETTLE_SPREAD = 1.25;

/** How the wait ended: settled, at SETTLE_MAX_MS, or the game gone first; its time, frames and 地面快取's pictures. */
export interface Settled {
  reason: "settled" | "cap" | "gone";
  ms: number;
  frames: number;
  taken: number;
}

/** The frames' run: `frame` for each, with whether the screen is as it will stay; true once settled. */
export class SettleWatch {
  private last = -1;
  /** The gaps before the frames of the run now (still ones, under SETTLE_GAP_MS), the last SETTLE_FRAMES. */
  private run: number[] = [];
  frames = 0;

  frame(now: number, still: boolean): boolean {
    this.frames++;
    const gap = this.last < 0 ? Number.POSITIVE_INFINITY : now - this.last;
    this.last = now;
    if (!still || !(gap < SETTLE_GAP_MS)) {
      this.run = [];
      return false;
    }
    this.run.push(gap);
    if (this.run.length > SETTLE_FRAMES) this.run.shift();
    return this.run.length === SETTLE_FRAMES && Math.max(...this.run) <= SETTLE_SPREAD * Math.min(...this.run);
  }
}
