// A wait's time counted only while the page is in front (main.ts: 準備地圖's limit, ceo 2026-12-06). Hidden (another tab,
// the app away), the page draws no frames and its load stops with them: that is no load stuck. A page frozen meanwhile
// (iOS) comes back with one long step: counted as one step at most.

export class FrontClock {
  /** The time counted so far, ms. */
  waited = 0;
  private last: number;
  private readonly maxStep: number;

  constructor(now: number, maxStep: number) {
    this.last = now;
    this.maxStep = maxStep;
  }

  /** A step at `now`, the page in front or not; returns the time counted so far. */
  step(now: number, front: boolean): number {
    if (front) this.waited += Math.min(Math.max(now - this.last, 0), this.maxStep);
    this.last = now;
    return this.waited;
  }
}
