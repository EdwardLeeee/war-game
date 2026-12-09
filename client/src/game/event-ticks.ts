// The simulation's events, each tick's once. A snapshot carries the events of the tick it was made after, and the
// simulation's 暫停 sends the last snapshot again with that tick's events again (sim/src/worker.ts: sendSnapshot on
// "pause"; a game's events are cleared only by its next step). Paused, let go and paused again before a tick ran (走一遍
// between its steps on the app's slow simulator; a player's 暫停, or the app sent to the background, just after something
// happened), they came twice: 攻下小鎮 opened its dialog again, its 留守 back to the least under the finger (walk part 5,
// mobile's run 48259378260: 2 → 0 with one tap on −; 治理 with nobody kept, and the town revolted once the army left).
//
// Again means the same tick and the same events. The real simulation has no other: its events come from its steps only.
// The fake one (mock-port.ts) answers a command at once, and its 暫停's snapshot carries those answers, new, at the tick
// already handled. Its limit: two new batches alike at one tick (the same 交易 twice between two steps) count as one.

export class EventTicks {
  /** The last tick whose events were handled; -1 before the first snapshot. */
  private last = -1;
  /** Its events, as handled (compared only when a snapshot comes at that tick again). */
  private handled: readonly unknown[] = [];

  /** A start (the simulation's `ready`: a new game, or one restored): the next snapshot's events are new, whatever its tick. */
  reset(): void {
    this.last = -1;
    this.handled = [];
  }

  /** The events of a snapshot after tick `tick` to handle: none when they are the ones handled at that tick already. */
  take<T>(tick: number, events: readonly T[]): readonly T[] {
    if (tick === this.last && JSON.stringify(events) === JSON.stringify(this.handled)) return [];
    this.last = tick;
    this.handled = events;
    return events;
  }
}
