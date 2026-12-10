// 開局提示 after the battlefield has settled (ceo 2026-12-10, A′): 載入中 stays up, the game paused under it, until the
// first frames' costs are paid; then the loading screen goes and the hint opens in the same frame. Those costs, measured
// (WebKit in a container, 3 倍 art, main c10a02bc): 地面快取's first picture (ground-cache.ts, 1.0–1.2 s) and the next
// frame or two drawn with new state (0.34 s each), then frames of 3–4 ms. Under 載入中 only 2 frames with the ground
// came before it went, the camera still for one of them only, so the picture was taken in the frame after the hint
// opened: a 知道了 tapped then reached the page 1.28 s late and was cancelled (mobile's runs 48481557234, 48349503741).

/** The longest 載入中 waits for it (ceo 2026-12-10); then the hint opens as it did. */
export const SETTLE_MAX_MS = 3000;
/** Frames this close together are cheap ones (ms, from one frame's end-of-render to the next's). */
export const SETTLE_FRAME_MS = 50;
/** This many such frames in a row, each with the game paused and the ground's picture in use. */
export const SETTLE_FRAMES = 3;

/** How the wait ended: settled, at SETTLE_MAX_MS, or the game gone first; its time, frames and 地面快取's pictures. */
export interface Settled {
  reason: "settled" | "cap" | "gone";
  ms: number;
  frames: number;
  taken: number;
}

/** The frames' streak: `frame` for each, with whether the screen is as it will stay; true once settled. */
export class SettleWatch {
  private last = -1;
  private streak = 0;
  private readonly frameMs: number;
  private readonly need: number;
  frames = 0;

  constructor(frameMs = SETTLE_FRAME_MS, need = SETTLE_FRAMES) {
    this.frameMs = frameMs;
    this.need = need;
  }

  frame(now: number, still: boolean): boolean {
    this.frames++;
    const gap = this.last < 0 ? Number.POSITIVE_INFINITY : now - this.last;
    this.last = now;
    this.streak = still && gap < this.frameMs ? this.streak + 1 : 0;
    return this.streak >= this.need;
  }
}
