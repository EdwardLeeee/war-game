// Bottom of the screen (GDD §10 草稿): selection info in the middle, the command area on the
// right. Both rebuild their buttons only when what is selected changes (a button must not
// be replaced under a finger); numbers that tick (health, progress) update in place.

import { loadHintSeen, MARKET_HINT_KEY, saveHintSeen } from "../../hint-pref.ts";
import { GROUP_TYPES, isSoldier } from "../../game/army.ts";
import { DEPOT_WORD } from "../../game/depot.ts";
import { DISPATCH_SHARES, type DispatchPool, dispatchCount, NODE_RESOURCE, RESOURCE_WORD } from "../../game/dispatch.ts";
import { autoTrainBuildings, buildable, features, garrisonTypes, hasCrystal, holdsOf, missingFor, outpostSlots } from "../../game/features.ts";
import { MARKET_RESOURCES, marketOn, marketRules, buyPrice, sellGain, tradeBlock, tradeOne } from "../../game/market.ts";
import { enterOn } from "../../game/enter.ts";
import { outpostModeText, POST_TYPE } from "../../game/outpost.ts";
import type { PendingOrders } from "../../game/pending.ts";
import { allIn, orderCounts, orderState, type OrderState } from "../../game/orders.ts";
import { costText as costLine } from "../../game/govern-wait.ts";
import { counterShort } from "../../game/counters.ts";
import { siegeReachText } from "../../game/siege.ts";
import type { Mode } from "../../input/intent.ts";
import {
  BuildingField as B,
  BuildingFlag,
  BuildingType,
  CANNON,
  type CommandBody,
  type Cost,
  HeaderField as H,
  NEUTRAL,
  NO_OWNER,
  NodeField as N,
  Order,
  type Resource,
  Stance,
  TICKS_PER_SECOND,
  TownChoice,
  TownField as T,
  TownSize,
  TownState,
  UnitField as U,
  UnitFlag,
  UnitType,
} from "../../sim.ts";
import type { GameView } from "../../view/view.ts";
import { formalUi } from "../formal.ts";
import { dress, icon, type IconName } from "../icons.ts";
import { ORDER_TONE } from "../overlays.ts";
import { ACTION_NAME, BUILDABLE, BUILDING_NAME, buildingName, CALL_WORD, clock, costText, NODE_NAME, resourceLine, TOWN_STATE_NAME, UNIT_NAME } from "./names.ts";
import { keyOn, placeCellKeys, pressByKey, reachable } from "./keys.ts";
import { buildingTip, orderTip, unitTip } from "./tip-text.ts";


/** What the bottom panels ask of the game. */
export interface PanelHost {
  view(): GameView | null;
  /** Orders sent and not in the snapshot yet (game/pending.ts): the queue one longer, 自動訓練 as sent. */
  pending(): PendingOrders;
  /** The game is paused (orders wait for 繼續). */
  paused(): boolean;
  /** A finger or the mouse on these panels, its click still to come, or a scroll in them going on (press-hold.ts). */
  pressHeld(): boolean;
  mode(): Mode;
  command(cmd: CommandBody): void;
  setMode(mode: Mode): void;
  startPlacement(type: BuildingType): void;
  openEconomy(): void;
  chooseTown(town: number, choice: TownChoice): void;
  /** 牆上 (D-096): our units on a town's wall and its cells (null: not ours). */
  wallCount(town: number): { on: number; capacity: number } | null;
  /**
   * 等錢治理 (ceo 2026-10-21): 治理's cost for the town (null when not known), what is missing
   * now, whether the town waits for it, and 取消.
   */
  governCost(town: number): Cost | null;
  governShortfall(town: number): Cost | null;
  governWaiting(town: number): boolean;
  cancelGovernWait(town: number): void;
  /** The reserve raised for a waiting 治理 (預留's button says so). */
  reserveRaised(): boolean;
  /**
   * 自動訓練 by the screen (D-098): a building paused or not, why it trains or not; the main
   * city's villagers, their target (−／+) and pause.
   */
  autoPaused(building: number): boolean;
  toggleAutoPaused(building: number): void;
  trainingLine(building: number): string;
  villagerLine(): string;
  villagerTarget(): number;
  stepVillagers(by: number): void;
  villagersPaused(): boolean;
  toggleVillagers(): void;
  /** 駐軍 (2026-10-25): we hold some town (the button shows then). */
  holdsTown(): boolean;
  /** 自動蓋民居 (2026-10-25) on, and a tap turning it off or on. */
  autoHouseOn(): boolean;
  toggleAutoHouse(): void;
  selectOnly(units: number[]): void;
  /** Nothing selected (tapping the ground would order the selected units to go there). */
  clearSelection(): void;
  /** 留守 (D-026): how many soldiers are stationed in the town, and one more or one fewer. */
  garrison(town: number): number;
  garrisonMore(town: number): void;
  garrisonLess(town: number): void;
  /** The town's 留守 by group (null: in no group), and 歸隊／解除留守 for one of them or 全部帶走 ("all") (the user 2026-10-26). */
  garrisonGroups(town: number): { group: number | null; n: number }[];
  townOut(town: number, group: number | null | "all"): void;
  /** 哨所 (D-080): its spearmen by group (null: in no group), and 歸隊 for one group's (ceo 2026-10-26). */
  outpostGroups(building: number): { group: number | null; n: number }[];
  outpostOut(building: number, group: number): void;
  /** 轉向 (R27 section 4): our outpost 45 degrees clockwise, at once. */
  turnOutpost(building: number): void;
  /** A line in the message strip. */
  notify(text: string): void;
  /** 撤退 with units selected: pick where to (D-059). */
  retreat(): void;
  /** 整理隊形 (D-095): the selected soldiers re-form where they are. */
  reform(): void;
  /** 派村民 (D-061): whom a tap on this node can send, and sending a share of them. */
  dispatchPool(node: number): DispatchPool | null;
  dispatch(node: number, share: number): void;
  /** 點存放建築派村民 (D-066): the resources this building of ours takes, how many gather each for it, and one more. */
  depotResources(building: number): Resource[];
  depotWorkers(building: number, resource: Resource): number;
  depotSend(building: number, resource: Resource): void;
  depotTake(building: number, resource: Resource): void;
  /** ＋遠程／＋法師 (D-080): our soldiers on their way to hide in this building, and calling one more of a type in. */
  hidingComing(building: number): number;
  callToHide(building: number, type: number): void;
  /** The places it keeps for new soldiers (D-138 B): 「等新兵：遠程 1」, or "". */
  callWaiting(building: number): string;
  /** 進駐's squares (R13-01 B 7a, 7b): who is inside a building of ours by kind, on their way, by group. */
  buildingSeats(building: number): { kinds: number[]; coming: number; out: number; groups: { group: number | null; ids: number[]; coming: number[] }[] };
  /** 召回 on a building's panel: these come out and walk back to their group. */
  /** 召回: that group's (null: in no group) there and on their way in. */
  buildingRecall(building: number, group: number | null): void;
  /** 全部離開: those inside, those on their way in, the places kept. */
  buildingLeaveAll(building: number): void;
  /** A town of ours (7c): its 留守 on the walls and inside, by kind. */
  townSeats(town: number): { wall: number[]; inside: number[] };
  /** 牆上換邊 (R14-07): our town's lines, at most two (game.ts wallShiftLines). */
  wallShiftLines(town: number): string[];
  /** 軍團畫面 (8): where group i's soldiers are in, by place, and how many. */
  groupPlaces(i: number): { places: { name: string; kinds: number[]; town: boolean }[]; n: number };
  /** 哨所 (D-080): its spearmen and mode, for its panel; null for another building. `inside`: those hiding in it (3 × 3, D-119), null while they stand guard beside it. */
  outpostState(building: number): { slots: number; posted: number; inside: number | null; hold: boolean; text: string } | null;
  /** 取消即堅守 (D-054): out of 進攻／撤退, the soldiers selected stop and hold. */
  cancelToHold(): void;
  /** 編隊自動補兵 (D-026): its switch, and flipping it. */
  groupRefill(i: number): boolean;
  toggleRefill(i: number): void;
  /** 自動擴編 (D-141). */
  groupGrow(i: number): boolean;
  toggleGrow(i: number): void;
  /** 軍團畫面 (D-054): the group shown in place of the selection info, or null. */
  groupView(): number | null;
  /** 出城歸隊 (`all`: 全部帶走): group i's 留守 in towns and at outposts come back to it. */
  groupOut(i: number, all: boolean): void;
  /** 召回 (D-119): group i's soldiers hiding in buildings come out and walk back to it. */
  groupRecall(i: number): void;
  /** Soldiers of this type group i wants (目標) and has alive (現有). */
  groupWant(i: number, type: number): number;
  groupHas(i: number, type: number): number;
  setGroupWant(i: number, type: number, n: number): void;
  clearGroup(i: number): void;
  /** 改成剛才選的 N 名: how many, and doing it. */
  beforeGroupCount(): number;
  saveBeforeIntoGroup(i: number): void;
  /** 收起 (D-054): the panel shows its title line only; kept for this game. */
  collapsed(): boolean;
  toggleCollapsed(): void;
  /** 軍團畫面 folded (R24-02: a tap outside it), as its 收起 did. */
  foldGroup(): void;
  /** 預留 (D-054): the reserve 自動訓練 leaves untouched, set in a dialog. */
  openReserve(): void;
}

/**
 * 主堡 (D-100, `features.keep`): a town's keep's life (`主堡 420/600`) while we see it (or remember
 * it); 主堡倒了 for our own town without it, or one taken and not governed yet; else nothing.
 */
export function keepLine(view: GameView, town: number, state: number, owner: number): string | null {
  if (features(view.rules).keep !== true) return null;
  const o = view.keepRow(town);
  const b = view.curr?.snap.buildings;
  if (o >= 0 && b !== undefined) return `主堡 ${b[o + B.hp]}/${view.buildingMaxHp(b, o)}`;
  const down = owner === view.me || state === TownState.AwaitingChoice || state === TownState.Plundering || state === TownState.Repairing;
  return down && state !== TownState.Ruins ? "主堡倒了" : null;
}

/**
 * 攻擊／移動／堅守, the three orders for soldiers (D-050: 「指揮軍團進攻與撤退還有堅守的指令仍然
 * 不明確」; D-094 renamed 進攻、撤退), a line each in the player's words, under the selection.
 */
/** 市場's note on how prices move counts as seen after this long on the screen (or a trade made from its panel). */
export const MARKET_NOTE_SEEN_MS = 4000;
/** How far a pressed button's look takes it down (R6-25-01; r6.css .b.is-pressed, theme A: translateY(3px)). */
const PRESSED_PX = 3;

export const ORDER_TEXT = {
  advance: "攻擊：點地面或小地圖攻擊移動，遇到敵人就打；點敵人集中打它",
  retreat: "移動：點地面或小地圖走過去，路上不還手；點主城回家",
  hold: "堅守：停在原地，敵人進到射程就打，不追出去",
} as const;
/**
 * 正式介面's words for the orders (R14, ceo 2026-11-06: 「正式介面照 R14 的稿換字…原型不改」), the same
 * meaning as D-094's; and 進駐 under several (R13-01 B).
 */
export const FORMAL_ORDER_TEXT = {
  advance: "攻擊：點地面或敵人：邊走邊打，或集中打它",
  retreat: "移動：點地面：只管走，到了再打靠近的敵人",
  hold: ORDER_TEXT.hold,
  enter: "進駐：再點自己的城、主城、箭樓或哨所：那棟決定誰進去",
} as const;
/** A mage's crystal cannon (D-095: only automatic; 「把消耗放進說明裡面」), its numbers the simulation's own. */
// D-135: without crystal (the simulation's CANNON.crystal 0) a shot costs nothing, and the text says only the rest.
export const CANNON_TEXT = `自動晶砲：${CANNON.crystal > 0 ? `每發 ${CANNON.crystal} 魔晶、` : ""}冷卻 ${CANNON.cooldownTicks / TICKS_PER_SECOND} 秒，炸到 ${CANNON.autocastMinTargets} 名以上才放，移動中不放`;
/** Under a town plundered this game (round 7, D-061): only 治理 is offered. */
export const PLUNDERED_TEXT = "這座城這局已經被搶過，只能治理";

/**
 * 治理 income of our town (round 7, D-061), from the town's `incomePermille`: a plundered town
 * pays less at first and climbs back while governed. Null while it is not governed or repaired.
 */
export function incomeText(permille: number, state: number): string | null {
  const pct = `${Math.round(permille / 10)}%`;
  if (state === TownState.Governed) return permille < 1000 ? `收入 ${pct}，慢慢回升` : "收入 100%";
  if (state === TownState.Repairing) return permille < 1000 ? `修好後收入 ${pct}，慢慢回升` : null;
  return null;
}

/** The 「目前：」 line's words, in its order (D-054 adds 待命: standing, not 進攻中). */
export const ORDER_NAME: Record<OrderState, string> = { advance: "攻擊中", retreat: "移動中", hold: "堅守", idle: "待命", guard: "守城", garrison: "躲在建築裡" };

/**
 * 隊形 in the player's words (GDD §9, D-027, D-028), a line each. 散開 has a second line for
 * what it costs, since its effect is limited and the player is told so (D-028).
 */
export const FORMATION_TEXT = {
  close: ["密集：站位間隔 1 格，火力集中"],
  // D-054 (core round 6 PR C): a squad that is loose keeps its spacing while it marches, chases and fights too.
  loose: ["散開：站位間隔 2 格，站好時一發晶砲只炸得到 1 名", "行軍、追擊、交戰時也盡量保持 2 格；隊伍較寬，過窄路較慢"],
} as const;
export const FORMATION_MIXED_TEXT = "隊形：有的密集、有的散開";

/** The formation of the soldiers among these units: loose (true), close (false), "mixed", or null when there is no soldier. */
export function formationOf(view: GameView, ids: number[]): boolean | "mixed" | null {
  const soldiers = ids.filter((id) => isSoldier(view.unitType(id)));
  if (soldiers.length === 0) return null;
  const loose = soldiers.filter((id) => view.unitLoose(id)).length;
  return loose === 0 ? false : loose === soldiers.length ? true : "mixed";
}

/** The line above the three: 「目前：進攻中 4、堅守 2」. */
export function orderNowText(counts: Record<OrderState, number>): string {
  const parts = (Object.keys(ORDER_NAME) as OrderState[]).filter((s) => counts[s] > 0).map((s) => `${ORDER_NAME[s]} ${counts[s]}`);
  return `目前：${parts.join("、")}`;
}

/**
 * A group's name with its count in a box two digits wide, the button after it not moved as the count changes (ceo
 * 2026-12-01: the app's 「沒編隊的 1 名」 → 「2 名」 moved 召回 2 px; one digit more, 7). The digits are tabular-nums (r6.css).
 */
function groupName(parent: HTMLElement, before: string, n: number, after: string): HTMLElement {
  const name = el("span", parent, "keep-group-name");
  name.append(before);
  el("span", name, "num2", String(n));
  name.append(after);
  return name;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, parent: HTMLElement, cls = "", text = ""): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls !== "") e.className = cls;
  if (text !== "") e.textContent = text;
  parent.appendChild(e);
  return e;
}

/** 進駐's squares (R13-01 B): one a place, the kind of who is in it, the empty ones hatched. */
const SEAT_CHAR: Record<number, string> = { [UnitType.Spearman]: "槍", [UnitType.Ranged]: "遠", [UnitType.Mage]: "法", [UnitType.Cavalry]: "騎", [UnitType.Siege]: "砲", [UnitType.Farmer]: "民" };

/**
 * The squares in `e`: `kinds` in their order, then `coming` of kind `comingKind` on their way
 * (正式介面, R14-05: outlined in gold), then empty ones up to `cap`; redrawn only when they change.
 */
function seats(e: HTMLElement, kinds: readonly number[], cap: number, coming = 0, comingKind: number = UnitType.Spearman): void {
  const key = `${kinds.join(",")}/${cap}/${coming}`;
  if (e.dataset.key === key) return;
  e.dataset.key = key;
  e.replaceChildren();
  const near = Math.min(coming, Math.max(0, cap - kinds.length));
  for (let k = 0; k < Math.max(cap, kinds.length); k++) {
    const kind = kinds[k];
    if (kind !== undefined) el("span", e, "seat", SEAT_CHAR[kind] ?? "兵");
    else if (k - kinds.length < near) el("span", e, "seat coming", SEAT_CHAR[comingKind] ?? "兵");
    else el("span", e, "seat empty");
  }
}

function button(parent: HTMLElement, label: string, sub: string, onTap: () => void, cls = ""): HTMLButtonElement {
  // 正式介面 (R6-40): the selection info's (R6-14 to R6-17) and the command area's (R6-18) buttons
  // are the interface's (.b).
  const formal = formalUi() && parent.closest(".sel-info, .cmds") !== null;
  const b = el("button", parent, formal ? `b ${cls}` : cls);
  b.type = "button";
  el("span", b, "label", label);
  if (sub !== "") el("span", b, "sub", sub);
  b.addEventListener("click", onTap);
  return b;
}

/** 滑鼠說明 (R26 03 A, tips.ts): what button `b`'s tip says under its name and key; its price. */
function tipOn(b: HTMLElement, lines: readonly string[], cost = ""): HTMLElement {
  const text = lines.filter((l) => l !== "").join("\n");
  if (text !== "") b.dataset.tip = text;
  if (cost !== "") b.dataset.tipCost = cost;
  return b;
}

function bar(parent: HTMLElement, cls: string): (frac: number) => void {
  const back = el("div", parent, `bar ${cls}`);
  const fill = el("div", back, "fill");
  return (frac) => {
    fill.style.width = `${Math.round(Math.min(Math.max(frac, 0), 1) * 100)}%`;
  };
}

type Updater = () => void;

/** A cell of the bar (R24-02): a button 44 high, flat, a line between it and the one before. */
function cell(parent: HTMLElement, cls: string, label: string, onTap: () => void): HTMLButtonElement {
  const b = el("button", parent, `bar-cell ${cls}`);
  b.type = "button";
  b.setAttribute("aria-label", label);
  b.addEventListener("click", onTap);
  return b;
}

/** The bar's short words for what soldiers do (R24-02: 待命 11・攻擊 1), and their tone. */
const BAR_WORD: Record<OrderState, [string, string]> = { advance: ["攻擊", "atk"], retreat: ["移動", "ret"], hold: ["堅守", "hold"], idle: ["待命", "idle"], guard: ["守城", "idle"], garrison: ["躲著", "idle"] };

/**
 * What these units do, the most first, at most two: soldiers by their order (all ours), else by what
 * they are doing (採集中, 移動中); nothing for nobody.
 */
function barWords(view: GameView, ids: number[]): [string, number, string][] {
  const counts = new Map<string, [number, string]>();
  const add = (w: string, tone: string) => counts.set(w, [(counts.get(w)?.[0] ?? 0) + 1, tone]);
  const u = view.curr?.snap.units;
  const own = ids.every((id) => {
    const o = view.unitRow(id);
    return o >= 0 && u !== undefined && u[o + U.owner] === view.me;
  });
  const soldiers = own && ids.length > 0 && ids.every((id) => isSoldier(view.unitType(id)));
  for (const id of ids) {
    if (soldiers) {
      const [w, tone] = BAR_WORD[orderState(view, id)];
      add(w, tone);
      continue;
    }
    const o = view.unitRow(id);
    if (o < 0 || u === undefined) continue;
    add(ACTION_NAME[u[o + U.action]] ?? "", "idle");
  }
  return [...counts.entries()]
    .filter(([w]) => w !== "")
    .sort((a, b) => b[1][0] - a[1][0])
    .slice(0, 2)
    .map(([w, [n, tone]]) => [w, n, tone]);
}

/** 正式介面 (R6-14 to R6-16): the number after these words in bold (生命 100/100 and 剩下 80, their 100 and 80). */
const BOLD_AFTER = /((?:生命|防護罩|搬運|剩下|附近有|建造中|躲了|駐守|主堡|城裡有) )(\d+(?::\d\d)?)/g;

/** A line's text, its numbers in bold under 正式介面; rebuilt only when the text changes. */
function rich(e: HTMLElement, text: string): void {
  if (e.dataset.text === text) return;
  e.dataset.text = text;
  if (!formalUi()) {
    e.textContent = text;
    return;
  }
  const parts: (string | Node)[] = [];
  let last = 0;
  for (const m of text.matchAll(BOLD_AFTER)) {
    const at = m.index + m[1].length;
    parts.push(text.slice(last, at));
    const b = document.createElement("b");
    b.textContent = m[2];
    parts.push(b);
    last = at + m[2].length;
  }
  parts.push(text.slice(last));
  e.replaceChildren(...parts);
}

/** The tone of a meaning line's word (R6-14: 攻擊 red, 移動 blue, 堅守 gold, the rest in the text's colour). */
const MEANING_TONE: Record<string, string> = { 攻擊: "atk", 移動: "ret", 堅守: "hold" };

/**
 * A meaning line (「攻擊：點地面…」): under 正式介面 its word apart, in its tone, then what it does
 * (R6-14); else the line as it is. Rebuilt only when the text changes.
 */
function meaning(e: HTMLElement, text: string): void {
  if (e.dataset.text === text) return;
  e.dataset.text = text;
  const at = text.indexOf("：");
  if (!formalUi() || at < 0 || at > 6) {
    e.textContent = text;
    return;
  }
  const word = text.slice(0, at);
  const k = document.createElement("em");
  k.className = `k ${MEANING_TONE[word] ?? ""}`.trim();
  k.textContent = word;
  e.replaceChildren(k, text.slice(at + 1));
}

// --- selection info ---------------------------------------------------------------------

/** What a panel's key shows: before its first 「|」 (the rest changes as it goes). */
function subjectOf(key: string): string {
  const bar = key.indexOf("|");
  return bar < 0 ? key : key.slice(0, bar);
}

export class SelectionInfo {
  /**
   * The panel: its ✕ on the frame, what it shows in `el` inside it, which scrolls when it is taller
   * than the screen allows, its title line (and 收起) kept at the top (the user 2026-11-06: a group
   * stationed in several places pushed the panel and its ✕ off the screen).
   */
  readonly frame: HTMLElement;
  readonly el: HTMLElement;
  private readonly host: PanelHost;
  private key = "";
  private updaters: Updater[] = [];
  /** Where ⌄'s smooth scroll goes, and when it was pressed: built again on its way, the panel scrolls there, not short. */
  private goal = { top: 0, at: Number.NEGATIVE_INFINITY };
  /** 收起 of the panel built (a second tap on a group button folds it with no rebuild). */
  private foldButton: HTMLButtonElement | null = null;
  /** 正式介面 (R6-14 to R6-17): the panel and its buttons in the interface's look. */
  private readonly formal = formalUi();

  constructor(parent: HTMLElement, host: PanelHost) {
    this.host = host;
    this.frame = el("section", parent, this.formal ? "sel-info panel" : "sel-info");
    this.frame.setAttribute("aria-label", "選取資訊");
    this.frame.hidden = true;
    this.el = el("div", this.frame, "sel-body");
    // 正式介面: more below, a fade at the foot of what scrolls (ui/r6.css .sel-more: only to see, taps
    // go through it) and a ⌄ that scrolls one row down (ui 2026-11-07). The ⌄ is out of what scrolls,
    // so that it is over no button (b2 2026-11-07: over the row above, a + tapped low scrolled
    // instead): at the end of the pinned row (軍團畫面), else on a foot row of its own while there is
    // more below.
    // Over the panel, not in what scrolls (r6.css .sel-more: in it, it took room and moved the rows, the user
    // 2026-11-27): placed at the body's foot by showMore.
    this.more = this.formal ? el("div", this.frame, "sel-more") : null;
    this.more?.setAttribute("aria-hidden", "true");
    this.foot = this.formal ? document.createElement("div") : null;
    if (this.foot !== null) this.foot.className = "sel-foot";
    this.down = this.formal ? document.createElement("button") : null;
    if (this.down !== null) this.down.className = "sel-more-btn";
    if (this.down !== null) {
      this.down.type = "button";
      this.down.setAttribute("aria-label", "往下捲");
      this.down.appendChild(icon("unfold"));
      this.down.addEventListener("click", () => {
        const row = this.el.querySelector<HTMLElement>(".group-grid > *, .order-meaning, .sel-chips");
        const by = (row?.getBoundingClientRect().height ?? 40) + 6;
        this.goal = { top: this.el.scrollTop + by, at: performance.now() };
        this.el.scrollBy({ top: by, behavior: "smooth" });
      });
    }
    // Scrolled (正式介面): the title line kept at the top takes a ground of its own (ui/r6.css).
    this.el.addEventListener(
      "scroll",
      () => {
        this.frame.classList.toggle("scrolled", this.el.scrollTop > 0);
        this.showMore();
      },
      { passive: true },
    );
    // R24-02 (D-150): the bar at the foot, and what ？ opens over it.
    this.bar = this.formal ? el("section", parent, "sel-bar panel") : null;
    this.help = this.formal ? el("section", parent, "sel-help panel") : null;
    if (this.bar !== null && this.help !== null) {
      this.bar.setAttribute("aria-label", "選取資訊");
      this.bar.hidden = true;
      this.help.setAttribute("aria-label", "說明");
      this.help.hidden = true;
      // A tap outside closes ？ and 軍團畫面, and still does what it does (the user 2026-10-31: most
      // of the time the tap is on the ground). On its way down, before the battlefield's own.
      const outside = (e: PointerEvent) => this.tapOutside(e.target);
      document.addEventListener("pointerdown", outside, true);
      this.drop = () => document.removeEventListener("pointerdown", outside, true);
    }
  }

  /** The listener on the page, taken off with the game. */
  private drop: () => void = () => {};

  destroy(): void {
    this.drop();
  }

  /**
   * R24-02 (D-150, 正式介面): with soldiers or villagers selected, a unit looked at, or a group's, a
   * bar 44 high along the foot (from 地圖 to the commands) in place of the panel: who, what they do,
   * a cell a kind (a tap keeps that kind), ？ and ✕. ？ opens the explanation over it (`help`); a
   * group's 軍團 opens 軍團畫面 over it (the panel, `frame`, at most 46% high).
   */
  readonly bar: HTMLElement | null;
  private readonly help: HTMLElement | null;
  /** The bar built for (the selection's key and its kinds), and what keeps it up to date. */
  private barKey = "";
  /** The selection 只選 was tapped from: its kinds stay on the bar, dimmed (R28-01 A). */
  private onlyFrom: { kinds: number[]; ids: number[] } | null = null;
  private barUpdaters: Updater[] = [];
  private barRow: HTMLElement | null = null;
  private qCell: HTMLButtonElement | null = null;
  private legionCell: HTMLButtonElement | null = null;
  private extraCell: HTMLElement | null = null;
  /** ？ open: until ？ again, ✕, 軍團, or a tap outside it (not when one of them dies). */
  private helpOpen = false;
  /** The explanation has something to say (villagers have none). */
  private hasHelp = false;
  /** The screen size and title the cells were last fitted to (fitBar). */
  private barFit = "";
  /**
   * The bar's own width changed (R26 04: the minimap docked or put away moves its left; 建造's five columns its right;
   * the window): fitted again at the next update (fitBar). Watched, so that no update reads the layout to find out.
   */
  private readonly barResize =
    typeof ResizeObserver === "function"
      ? new ResizeObserver(() => {
          this.barFit = "";
        })
      : null;

  private tapOutside(target: EventTarget | null): void {
    if (!(target instanceof Node) || this.bar === null || this.help === null) return;
    if (this.helpOpen && !this.help.contains(target) && !(this.qCell?.contains(target) ?? false)) {
      this.helpOpen = false;
      this.showPops();
    }
    const legion = this.legionCell;
    if (legion !== null && this.host.groupView() !== null && !this.host.collapsed() && !this.frame.contains(target) && !legion.contains(target) && !(this.extraCell?.contains(target) ?? false)) {
      this.host.foldGroup();
      this.showPops();
    }
  }

  /** What is open over the bar: 軍團畫面 (the group's, unless folded), or ？'s explanation. */
  private showPops(): void {
    if (this.bar === null || this.help === null || this.bar.hidden) return;
    const group = this.host.groupView() !== null;
    const legionOpen = group && !this.host.collapsed();
    this.frame.hidden = !legionOpen;
    // Not while picking where to go in (進駐, R13-01 B: the panel folded then).
    const helpShown = this.helpOpen && this.hasHelp && this.host.mode() !== "enter";
    this.help.hidden = !helpShown;
    this.legionCell?.classList.toggle("on", legionOpen);
    this.legionCell?.setAttribute("aria-expanded", `${legionOpen}`);
    this.qCell?.classList.toggle("on", helpShown);
    this.qCell?.setAttribute("aria-expanded", `${helpShown}`);
  }

  /** The fade at the foot of what scrolls, the ⌄, and the foot row it takes without a pinned row (正式介面). */
  private readonly more: HTMLElement | null;
  private readonly foot: HTMLElement | null;
  private readonly down: HTMLButtonElement | null;
  /** The building whose training queue has shown since it was selected: emptied, its line keeps its height (D-155). */
  private queueHeld: number | null = null;
  /** view.selectionEpoch when the panel was built for its key (update: emptied by the game or by the player). */
  private epoch = 0;

  /** The fade and the ⌄ while the body has more under its foot, scrolled to its end none (ceo 2026-11-07). */
  private showMore(): void {
    const more = this.more;
    if (more === null) return;
    // More below than a pressed button's look reaches past the foot: scrollHeight counts transforms, so a button on the
    // body's last line, pressed, made a body that just fits 3 px "longer", the ⌄ row came and the panel grew 44 px under
    // the finger, every button in it moving (#585's run: 市場's 買 100 糧 once its note was read, at 932 × 430).
    const below = this.el.scrollHeight - this.el.scrollTop - this.el.clientHeight > PRESSED_PX + 1;
    if (more.hidden === below) more.hidden = !below;
    // Its foot on the body's (the panel holds it; it takes no room, so its coming moves nothing).
    if (below) {
      const top = `${this.el.offsetTop + this.el.clientHeight - more.offsetHeight}px`;
      if (more.style.top !== top) more.style.top = top;
    }
    if (this.down !== null && this.down.hidden === below) this.down.hidden = !below;
    // The foot row only while its ⌄ shows (it takes no room otherwise).
    if (this.foot !== null && this.foot.hidden === (below && this.down?.parentElement === this.foot)) this.foot.hidden = !(below && this.down?.parentElement === this.foot);
  }

  /** The ⌄ at the end of the pinned row when there is one (軍團畫面), else on the foot row under what scrolls. */
  private placeDown(): void {
    const down = this.down;
    const foot = this.foot;
    if (down === null || foot === null) return;
    const pinned = this.frame.querySelector<HTMLElement>(":scope > .group-actions");
    const home = pinned ?? foot;
    if (down.parentElement !== home) home.appendChild(down);
    // Over a building's pinned rows (村民目標, ＋遠程…): the ⌄ row comes and goes without moving them.
    const rows = this.frame.querySelector<HTMLElement>(":scope > .sel-pinned");
    if (pinned === null && (foot.parentElement !== this.frame || (rows !== null && foot.nextElementSibling !== rows))) this.frame.insertBefore(foot, rows);
    if (pinned !== null && foot.parentElement !== null) foot.remove();
  }

  /** Esc's second step (R26 02): ？'s explanation shut, or 軍團畫面 folded; true when one was. */
  shutOne(): boolean {
    if (this.help !== null && this.helpOpen && !this.help.hidden) {
      this.helpOpen = false;
      this.showPops();
      return true;
    }
    if (this.host.groupView() !== null && !this.host.collapsed() && !this.frame.hidden) {
      this.host.foldGroup();
      this.showPops();
      return true;
    }
    return false;
  }

  update(): void {
    const view = this.host.view();
    const snap = view?.curr?.snap;
    if (view === null || snap === undefined) return;
    const key = this.keyFor(view);
    const barMode = this.bar !== null && (key.startsWith("u:") || key.startsWith("g:") || key.startsWith("i:unit:"));
    // The same thing shown, only what changes in it changed: not under a finger (its button would go, no click), and its
    // scroll kept. Another selection: at once, from the top.
    const same = key !== this.key && subjectOf(key) === subjectOf(this.key);
    // Emptied by the game, not by the player (the soldiers selected all fell, went into a building or were left to 留守:
    // the same view.selectionEpoch): as above, the panel hidden once the finger lifts (ceo 2026-12-06). A building of ours
    // selected that went down: at once, as before (its buttons would train in what is not there).
    const shrunk = key === "none" && this.key.startsWith("u:") && view.selectionEpoch === this.epoch;
    const held = (same || shrunk) && this.host.pressHeld();
    // Scrolled down, how far from its end (the same lines in sight once all is in again: the updaters' lines, the ⌄ row
    // under it, placeDown). From the end: what changes is above them (the queue's line comes and goes with 自動村民), a
    // scrollTop kept took 召回 under the ⌄ row (2 runs in 6, 2026-12-06).
    let fromEnd: number | null = null;
    if (key !== this.key && !held) {
      const top = same ? Math.max(this.el.scrollTop, this.scrollGoal()) : 0;
      if (top > 0) fromEnd = this.el.scrollHeight - top;
      // Another selection: a queue line kept for the one before is not kept any more.
      if (this.queueHeld !== null && !key.startsWith(`b:${this.queueHeld}:`)) this.queueHeld = null;
      this.key = key;
      this.epoch = view.selectionEpoch;
      this.updaters = [];
      this.frame.replaceChildren(this.el);
      this.el.replaceChildren();
      this.el.scrollTop = 0;
      this.frame.classList.remove("scrolled");
      // Over the bar: 軍團畫面 (R24-02), as wide as the bar, its title the bar's.
      this.frame.classList.toggle("legion-pop", barMode);
      this.frame.setAttribute("aria-label", barMode ? "軍團畫面" : "選取資訊");
      this.frame.hidden = key === "none";
      if (key !== "none") this.build(view, barMode);
    }
    // Held, the panel as it was built (its updaters read what it was built for).
    if (!held) for (const u of this.updaters) u();
    if (this.bar !== null) {
      const ids = barMode ? this.barUnits(view) : [];
      const kinds = [...new Set(ids.map((id) => view.unitType(id)))].sort((a, b) => a - b).join(".");
      const barKey = barMode ? `${key}|${kinds}` : "";
      // The bar (the soldiers selected, 正式介面) as the panel: who of them is left, or none left, waits for the finger.
      const barHeld = barKey !== this.barKey && this.host.pressHeld() && (subjectOf(barKey) === subjectOf(this.barKey) || (barKey === "" && shrunk));
      if (barKey !== this.barKey && !barHeld) {
        this.barKey = barKey;
        this.barUpdaters = [];
        this.bar.replaceChildren();
        this.help?.replaceChildren();
        this.barRow = this.qCell = this.legionCell = this.extraCell = null;
        this.barResize?.disconnect();
        this.bar.hidden = !barMode;
        if (barMode) this.buildBar(view, ids);
        else {
          this.helpOpen = false;
          if (this.help !== null) this.help.hidden = true;
        }
        this.barFit = "";
      }
      if (!barHeld) for (const u of this.barUpdaters) u();
      if (barMode && !barHeld) {
        // Over the bar there is no 收起 (軍團 shuts it): no fold left from a panel before.
        this.frame.classList.remove("collapsed");
        this.fitBar();
        this.showPops();
      }
    }
    if (this.foldButton !== null) this.fold(this.foldButton);
    // The fade over the panel (a new build may have emptied it: frame.replaceChildren), the ⌄ out of what scrolls.
    if (this.more !== null && this.more.parentElement !== this.frame) this.frame.appendChild(this.more);
    this.placeDown();
    if (fromEnd !== null) {
      this.el.scrollTop = Math.max(1, this.el.scrollHeight - fromEnd);
      this.frame.classList.toggle("scrolled", this.el.scrollTop > 0);
    }
    this.showMore();
  }

  /** Who the bar is about: the selection (a group's too), or the unit looked at. */
  private barUnits(view: GameView): number[] {
    if (view.selection.units.length > 0) return view.selection.units;
    const p = view.inspected;
    return p !== null && p.kind === "unit" && this.host.groupView() === null ? [p.id] : [];
  }

  /**
   * The bar (R24-02, ui's board R24-02-選取資訊面板): the title over what they do (one: 槍兵／待命 and
   * its life; several: 已選 12／待命 11・攻擊 1; a group: 編隊 1 12/12), a cell a kind (a tap keeps that
   * kind), 軍團 (a group's), ？ and ✕, each cell 44 high. What ？ opens, built with it.
   */
  private buildBar(view: GameView, ids: number[]): void {
    const bar = this.bar;
    const help = this.help;
    if (bar === null || help === null) return;
    const row = el("div", bar, "bar-row");
    this.barRow = row;
    this.barResize?.observe(row);
    const group = this.host.groupView();
    const title = el("div", row, "bar-title");
    const t1 = el("span", title, "t1");
    const t2 = el("span", title, "t2");
    const set = (e: HTMLElement, text: string) => {
      if (e.textContent !== text) e.textContent = text;
    };
    // A number a digit longer or shorter (9 to 10) may push a kind out or make room: fitted again (fitBar).
    const setCount = (e: HTMLElement, text: string) => {
      if (e.textContent === text) return;
      if ((e.textContent ?? "").length !== text.length) this.barFit = "";
      e.textContent = text;
    };
    const u0 = view.curr?.snap.units;
    const ownerOf = (id: number) => {
      const o = view.unitRow(id);
      return o < 0 || u0 === undefined ? view.me : u0[o + U.owner];
    };
    if (group !== null) {
      el("b", t1, "", `編隊 ${group + 1}`);
      const n = el("small", t1);
      const types = GROUP_TYPES.filter((type) => (type !== UnitType.Cavalry || features(view.rules).cavalry) && (type !== UnitType.Siege || features(view.rules).siege === true));
      this.barUpdaters.push(() => {
        let has = 0;
        let want = 0;
        for (const t of types) {
          has += this.host.groupHas(group, t);
          want += this.host.groupWant(group, t);
        }
        setCount(n, has > 0 || want > 0 ? `${has}/${want}` : "還沒有兵");
      });
    } else if (ids.length === 1) {
      el("b", t1, "", `${this.whose(ownerOf(ids[0]))}${UNIT_NAME[view.unitType(ids[0])] ?? "單位"}`);
    } else {
      el("b", t1, "", "已選");
      el("small", t1, "", `${ids.length}`);
    }
    // What they do, under the title: one word when all do the same, else the two most (R24-02).
    this.barUpdaters.push(() => {
      const now = this.barUnits(view);
      const words = barWords(view, now);
      const text = words.map(([w, n]) => (words.length > 1 ? `${w} ${n}` : w)).join("・");
      if (t2.dataset.text === text) return;
      t2.dataset.text = text;
      t2.replaceChildren();
      words.forEach(([w, n, tone], k) => {
        if (k > 0) t2.append("・");
        el("span", t2, `w ${tone}`, w);
        if (words.length > 1) t2.append(` ${n}`);
      });
      // A longer line may push a kind out (fitBar).
      this.barFit = "";
    });
    if (ids.length === 1 && group === null) {
      // Its life, a bar and the number.
      const id = ids[0];
      const hp = el("div", row, "bar-hp");
      const back = el("i", hp);
      const fill = el("b", back);
      const num = el("span", hp);
      const max = view.rules.units[view.unitType(id)]?.hp ?? 0;
      this.barUpdaters.push(() => {
        const o = view.unitRow(id);
        const u = view.curr?.snap.units;
        if (o < 0 || u === undefined) return;
        const now = u[o + U.hp];
        fill.style.width = `${Math.round(Math.min(Math.max(max > 0 ? now / max : 0, 0), 1) * 100)}%`;
        set(num, `${now}`);
      });
      hp.setAttribute("aria-label", "生命");
    } else if (ids.length > 0) {
      // A cell a kind: a tap keeps only that kind (as the panel's chips did).
      const kinds = [...new Set(ids.map((id) => view.unitType(id)))].sort((a, b) => a - b);
      // After 只選 (R28-01 A, the user 2026-11-28; D-155: the kind tapped moved left as the others went), the kinds of the
      // selection it was tapped from stay where they were, dimmed; a tap on one keeps only that kind of them. Another
      // selection (not out of those) forgets them.
      const from = this.onlyFrom !== null && ids.every((id) => this.onlyFrom?.ids.includes(id)) ? this.onlyFrom : null;
      if (from === null) this.onlyFrom = null;
      const alive = (list: number[]) => list.filter((id) => view.unitRow(id) >= 0);
      for (const kind of from?.kinds ?? kinds) {
        const name = UNIT_NAME[kind] ?? "單位";
        const kept = kinds.includes(kind);
        const ofKind = () => (kept ? this.barUnits(view) : alive(from?.ids ?? [])).filter((id) => view.unitType(id) === kind);
        const chip = cell(row, "bar-chip", `只選${name}`, () => {
          if (this.onlyFrom === null) this.onlyFrom = { kinds, ids: this.barUnits(view) };
          this.host.selectOnly(alive(this.onlyFrom.ids).filter((id) => view.unitType(id) === kind));
        });
        chip.classList.toggle("dim", !kept);
        el("span", chip, "", name);
        const cnt = el("span", chip, "cnt");
        this.barUpdaters.push(() => {
          const n = ofKind().length;
          setCount(cnt, `${n}`);
          // A kind left with none: nothing to keep.
          if (!kept) chip.toggleAttribute("disabled", n === 0);
        });
      }
      // The kinds that do not fit (fitBar): how many more; a group's opens 軍團畫面.
      this.extraCell = group !== null ? cell(row, "bar-extra", "打開軍團畫面看全部兵種", () => this.openLegion()) : el("span", row, "bar-cell bar-extra");
      this.extraCell.hidden = true;
    }
    el("div", row, "bar-gap");
    if (group !== null) {
      this.legionCell = cell(row, "bar-legion", "軍團畫面", () => this.openLegion(true));
      this.legionCell.append(icon("army"));
      el("span", this.legionCell, "", "軍團");
    }
    this.qCell = cell(row, "bar-q", "說明", () => {
      this.helpOpen = !this.helpOpen;
      // One thing over the bar at a time.
      if (this.helpOpen && this.host.groupView() !== null && !this.host.collapsed()) this.host.foldGroup();
      this.showPops();
    });
    this.qCell.textContent = "？";
    const close = cell(row, "bar-x", "取消選取", () => this.host.clearSelection());
    close.append(icon("close"));
    // ？: what the orders do (their meaning lines, 隊形, 剋怕), as the panel said under them.
    const head = el("div", help, "help-head", "指令說明（點外面就收起）");
    const kinds = [...new Set(ids.map((id) => view.unitType(id)))];
    const one = kinds.length === 1 ? kinds : [];
    if (!this.orderNote(view, ids, null, one, help, this.barUpdaters)) {
      head.textContent = "剋怕（點外面就收起）";
      this.counterNote(view, one.length > 0 ? one : kinds, help);
    }
    this.hasHelp = help.childElementCount > 1;
    this.qCell.hidden = !this.hasHelp;
  }

  /** 軍團 (or the kinds that do not fit): 軍團畫面 over the bar, ？ shut; 軍團 again folds it. */
  private openLegion(toggle = false): void {
    this.helpOpen = false;
    if (this.host.collapsed()) this.host.toggleCollapsed();
    else if (toggle) this.host.foldGroup();
    this.showPops();
  }

  /**
   * The kinds that fit along the bar (R24-02 ⑥): from the last, those that do not give way to 「+N 種」.
   * Measured, never by device, when the screen, the title, a count's length or the bar's own width changes (barResize:
   * R26 04's minimap docked or put away moves its left, the window the same).
   */
  private fitBar(): void {
    const row = this.barRow;
    const extra = this.extraCell;
    if (row === null || extra === null) return;
    const size = `${innerWidth}x${innerHeight}`;
    if (this.barFit === size) return;
    this.barFit = size;
    const chips = [...row.querySelectorAll<HTMLElement>(".bar-chip")];
    for (const c of chips) c.hidden = false;
    extra.hidden = true;
    let shown = chips.length;
    while (row.scrollWidth > row.clientWidth + 1 && shown > 0) {
      shown--;
      chips[shown].hidden = true;
      extra.hidden = false;
      extra.textContent = `+${chips.length - shown} 種`;
    }
  }

  /** ⌄'s scroll still on its way (a second after the press at most), else 0. */
  private scrollGoal(): number {
    return performance.now() - this.goal.at < 1000 ? this.goal.top : 0;
  }

  /**
   * The panel's key: what it shows (before 「|」: the player's selection of soldiers, the building and whether it is built,
   * the town and whose) and what of it changes as it goes (after: who of the soldiers is left, the queue, 暫停, the trains
   * not in yet, 經濟分配, 預留). Either changed, it is built again; only the second, it keeps its scroll, and not while a
   * finger is on it (ceo 2026-12-06, A).
   */
  private keyFor(view: GameView): string {
    const sel = view.selection;
    const group = this.host.groupView();
    if (group !== null) return `g:${group}`;
    // The player's selection (view.selectionEpoch), then who of it is left: one fallen is the same selection (ceo 2026-12-06).
    if (sel.units.length > 0) return `u:${view.selectionEpoch}|${sel.units.join(",")}`;
    if (sel.building !== null) {
      const o = view.buildingRow(sel.building);
      const b = view.curr?.snap.buildings;
      const pending = this.host.pending();
      const eco = pending.eco();
      const waiting = `${this.host.paused() ? 1 : 0}:${pending.trains(sel.building).length}:${eco === null ? "" : `${eco.food},${eco.wood},${eco.gold},${eco.on}`}`;
      return o < 0 || b === undefined ? "none" : `b:${sel.building}:${b[o + B.progress] >= 1000 ? 1 : 0}|${b[o + B.queueLength]}:${waiting}:${this.host.reserveRaised() ? "r" : ""}`;
    }
    const p = view.inspected;
    if (p !== null) {
      if (p.kind === "town") {
        const o = view.townRow(p.id);
        return `t:${p.id}:${o < 0 ? -1 : view.curr?.snap.towns[o + T.state]}:${o < 0 ? -1 : view.curr?.snap.towns[o + T.owner]}|${this.host.paused() ? 1 : 0}:${this.host.pending().townChoice(p.id) ?? ""}:${this.host.governWaiting(p.id) ? "w" : ""}`;
      }
      return `i:${p.kind}:${p.id}`;
    }
    return "none";
  }

  private build(view: GameView, barMode = false): void {
    this.foldButton = null;
    // R24-02: the bar has ✕ and the title; the panel is 軍團畫面 only (a group's), opened from the bar.
    if (barMode) {
      const group = this.host.groupView();
      if (group !== null) this.groupPanel(view, group);
      return;
    }
    const close = button(this.frame, "✕", "", () => this.host.clearSelection(), "sel-close secondary");
    // First, as before the frame (the order buttons are read and tabbed in).
    this.frame.insertBefore(close, this.el);
    if (this.formal) dress(close, { ic: "close" });
    close.setAttribute("aria-label", "取消選取");
    this.foldButton = null;
    this.content(view);
    // 收起 (D-054: 「要有一個把資訊欄位收起來的鍵，不然進攻的時候擋掉太多視野」): at the end of the title line.
    const head = this.el.querySelector<HTMLElement>(".sel-head");
    if (head === null) return;
    const fold = button(head, "", "", () => {
      this.host.toggleCollapsed();
      this.fold(fold);
    }, "sel-fold secondary");
    // 正式介面: ⌃ 收起, ⌄ 展開 (R6-14).
    if (this.formal) fold.prepend(icon("fold"));
    this.foldButton = fold;
    this.fold(fold);
    // 正式介面 (R28-02 A and R28-03 B, the user 2026-11-28): ✕ over 收起 at the foot of the panel's right column (r6.css),
    // which do not move as what comes and goes makes the panel taller (it grows upwards from its foot).
    if (this.formal) this.frame.appendChild(fold);
  }

  /** Show the panel folded or not, as the game keeps it; the button says what a tap does. */
  private fold(b: HTMLButtonElement): void {
    const collapsed = this.host.collapsed();
    this.frame.classList.toggle("collapsed", collapsed);
    const label = b.querySelector(".label") as HTMLElement;
    const text = collapsed ? "展開" : "收起";
    if (label.textContent === text) return;
    label.textContent = text;
    b.setAttribute("aria-label", collapsed ? "展開選取資訊" : "收起選取資訊");
    b.querySelector(".ic")?.replaceWith(icon(collapsed ? "unfold" : "fold"));
  }

  private content(view: GameView): void {
    const group = this.host.groupView();
    if (group !== null) return this.groupPanel(view, group);
    const sel = view.selection;
    if (sel.units.length === 1) return this.oneUnit(view, sel.units[0]);
    if (sel.units.length > 1) return this.manyUnits(view, sel.units);
    if (sel.building !== null) return this.building(view, sel.building);
    const p = view.inspected;
    if (p === null) return;
    if (p.kind === "unit") return this.oneUnit(view, p.id);
    if (p.kind === "building") return this.building(view, p.id);
    if (p.kind === "node") return this.node(view, p.id);
    if (p.kind === "town") return this.town(view, p.id);
  }

  /**
   * 軍團畫面 (D-054, the user's choice: a tap on a group button selects it and shows this): how
   * many of each soldier type it has and wants, − and + for each, 改成剛才選的 N 名 (what was
   * selected before the tap), 清空 and 自動補兵. 進攻／撤退／堅守 are the command area's, beside it.
   */
  private groupPanel(view: GameView, i: number): void {
    const head = el("div", this.el, "sel-head");
    el("b", head, "", `編隊 ${i + 1}`);
    // 現有／目標 in the title line; no 「目前：」 line (the command area's buttons light up), so
    // that the panel stays clear of 全軍撤退 on a phone held sideways.
    const total = el("span", head, "sel-status");
    const inTotal = el("span", head, "sel-status group-in");
    const types = GROUP_TYPES.filter((type) => (type !== UnitType.Cavalry || features(view.rules).cavalry) && (type !== UnitType.Siege || features(view.rules).siege === true));
    // Four kinds with 騎兵 (round 7): two to a line, the name over its − N +, or the panel
    // would reach 全軍撤退 on a phone held sideways. Three kinds keep a line each.
    const grid = types.length > 3 ? el("div", this.el, "group-grid") : null;
    const rows = types.map((type) => {
      const name = UNIT_NAME[type] ?? "兵";
      const row = el("div", grid ?? this.el, "group-row");
      const label = grid !== null ? el("div", row, "group-label") : row;
      el("span", label, "group-type", name);
      const has = el("span", label, "group-has");
      const minus = button(row, "−", "", () => this.host.setGroupWant(i, type, this.host.groupWant(i, type) - 1), "secondary step");
      minus.setAttribute("aria-label", `少要 1 名${name}`);
      const want = el("b", row, "group-want");
      want.setAttribute("role", "status");
      want.setAttribute("aria-label", `${name}要幾名`);
      const plus = button(row, "+", "", () => this.host.setGroupWant(i, type, this.host.groupWant(i, type) + 1), "secondary step");
      plus.setAttribute("aria-label", `多要 1 名${name}`);
      return { type, has, want };
    });
    // 進駐中 (R13-01 B 8): each town it keeps (留守) and each building its soldiers hide in, a row of
    // squares each, still its own (the user 2026-10-26). 召回 (D-119) lets those hiding out, wherever
    // the player is; 出城歸隊 leaves each town the least it needs (自動留最少人數), 全部帶走 nobody.
    const placesBox = el("div", this.el, "group-places");
    const lines = el("div", placesBox, "group-place-lines");
    const placeButtons = el("div", placesBox, "sel-chips");
    const recall = button(placeButtons, "召回", "", () => this.host.groupRecall(i), "chip secondary");
    const out = button(placeButtons, "出城歸隊", "", () => this.host.groupOut(i, false), "chip secondary");
    const outAll = button(placeButtons, "全部帶走", "", () => this.host.groupOut(i, true), "chip secondary");
    // 正式介面 (R6-17): 改成剛才選的 N 名 the main button (gold), 自動補兵 lit while on, 清空 grey with nobody
    // to clear; the row pinned at the panel's foot, out of what scrolls (ui 2026-11-07: 自動補兵 always in
    // sight), its buttons of two lines as R6-18 INV-95's (改成剛才選的／N 名, 自動補兵／目前：開).
    const actions = el("div", this.formal ? this.frame : this.el, "sel-chips group-actions");
    const fromBefore = button(actions, "", this.formal ? " " : "", () => this.host.saveBeforeIntoGroup(i), this.formal ? "chip pri" : "chip secondary");
    const clear = button(actions, "清空", "", () => this.host.clearGroup(i), "chip secondary");
    const refill = button(actions, "", this.formal ? " " : "", () => this.host.toggleRefill(i), "chip refill-chip secondary");
    // 自動擴編 (D-141): beside 自動補兵, off by default.
    const grow = button(actions, "", this.formal ? " " : "", () => this.host.toggleGrow(i), "chip grow-chip secondary");
    const set = (e: HTMLElement, text: string) => {
      if (e.textContent !== text) e.textContent = text;
    };
    this.updaters.push(() => {
      let has = 0;
      let want = 0;
      for (const r of rows) {
        const h = this.host.groupHas(i, r.type);
        const w = this.host.groupWant(i, r.type);
        has += h;
        want += w;
        set(r.has, `現有 ${h}`);
        set(r.want, `${w}`);
      }
      set(total, has > 0 || want > 0 ? `${has}/${want}` : "還沒有兵");
      const at = this.host.groupPlaces(i);
      placesBox.hidden = at.n === 0;
      set(inTotal, at.n > 0 ? `進駐 ${at.n}` : "");
      recall.hidden = !at.places.some((p) => !p.town);
      out.hidden = outAll.hidden = !at.places.some((p) => p.town);
      const key = at.places.map((p) => `${p.name}:${p.kinds.join(".")}`).join(",");
      if (lines.dataset.key !== key) {
        lines.dataset.key = key;
        lines.replaceChildren();
        for (const p of at.places) {
          const line = el("span", lines, "group-place");
          line.setAttribute("aria-label", `${p.name} ${p.kinds.length} 名${p.town ? "（留守）" : ""}`);
          el("b", line, "seat-label", p.name);
          seats(el("span", line, "seats"), p.kinds, p.kinds.length);
          if (p.town) el("span", line, "seat-label", "留守");
        }
      }
      const n = this.host.beforeGroupCount();
      // 正式介面: grey with nobody to take (as 清空), never gone: gone, 清空 slid under the pointer that had just pressed
      // it (ceo 2026-11-18, R26 按鈕不動). The prototype: hidden as before.
      if (this.formal) fromBefore.disabled = n === 0;
      else fromBefore.hidden = n === 0;
      const on = this.host.groupRefill(i) ? "開" : "關";
      const growOn = this.host.groupGrow(i) ? "開" : "關";
      if (this.formal) {
        set(fromBefore.querySelector(".label") as HTMLElement, "改成剛才選的");
        set(fromBefore.querySelector(".sub") as HTMLElement, `${n} 名`);
        fromBefore.setAttribute("aria-label", `改成剛才選的 ${n} 名`);
        set(refill.querySelector(".label") as HTMLElement, "自動補兵");
        set(refill.querySelector(".sub") as HTMLElement, `目前：${on}`);
        refill.setAttribute("aria-label", `自動補兵：${on}`);
        set(grow.querySelector(".label") as HTMLElement, "自動擴編");
        set(grow.querySelector(".sub") as HTMLElement, `目前：${growOn}`);
        grow.setAttribute("aria-label", `自動擴編：${growOn}`);
      } else {
        set(fromBefore.querySelector(".label") as HTMLElement, `改成剛才選的 ${n} 名`);
        set(refill.querySelector(".label") as HTMLElement, `自動補兵：${on}`);
        set(grow.querySelector(".label") as HTMLElement, `自動擴編：${growOn}`);
      }
      if (this.formal) {
        refill.classList.toggle("active", this.host.groupRefill(i));
        grow.classList.toggle("active", this.host.groupGrow(i));
        clear.disabled = has === 0 && want === 0;
      }
    });
  }

  private oneUnit(view: GameView, id: number): void {
    const type = view.unitType(id);
    const info = view.rules.units[type];
    const head = el("div", this.el, "sel-head");
    const row0 = view.unitRow(id);
    const owner0 = row0 < 0 ? view.me : (view.curr?.snap.units[row0 + U.owner] ?? view.me);
    el("b", head, "", `${this.whose(owner0)}${UNIT_NAME[type] ?? "單位"}`);
    const status = el("span", head, "sel-status");
    const hpBar = bar(this.el, "hp");
    // 正式介面 (R6-14 INV-49): the shield's bar under the life's, the numbers under both.
    const shieldFirst = this.formal && info !== undefined && info.shield > 0 ? bar(this.el, "shield") : null;
    const hpText = el("span", this.el, "sel-num");
    const shieldBar = shieldFirst ?? (info !== undefined && info.shield > 0 ? bar(this.el, "shield") : null);
    this.updaters.push(() => {
      const o = view.unitRow(id);
      const u = view.curr?.snap.units;
      if (o < 0 || u === undefined) return;
      const max = info?.hp ?? u[o + U.hp];
      hpBar(max > 0 ? u[o + U.hp] / max : 0);
      let text = `生命 ${u[o + U.hp]}/${max}`;
      if (shieldBar !== null && info !== undefined) {
        shieldBar(u[o + U.shield] / info.shield);
        text += `　防護罩 ${u[o + U.shield]}/${info.shield}`;
      }
      if (u[o + U.carryAmount] > 0) text += `　搬運 ${u[o + U.carryAmount]}`;
      rich(hpText, text);
      const mine = u[o + U.owner] === view.me;
      // 進攻／撤退／堅守 is in the note below (D-050); farmers have none.
      const autocast = mine && (u[o + U.flags] & UnitFlag.Autocast) !== 0 ? "　自動施放開" : "";
      status.textContent = `${ACTION_NAME[u[o + U.action]] ?? ""}${autocast}`;
    });
    // 正式介面 (R14-04): 剋怕 among the lines under one's own; else on a line of its own, before them.
    if (this.formal) {
      if (!this.orderNote(view, [id], null, [type])) this.counterNote(view, [type]);
    } else {
      this.counterNote(view, [type]);
      this.orderNote(view, [id]);
    }
  }

  /** A gate's town and whose (正式介面, R14-01): 「中立小鎮」「我方大城」; nothing when not known. */
  private gateWord(view: GameView, b: Int32Array, o: number): string {
    const town = view.gateTown(b, o);
    if (town === null) return "";
    const row = view.townRow(town.id);
    const owner = row < 0 ? NO_OWNER : (view.curr?.snap.towns[row + T.owner] ?? NO_OWNER);
    const who = owner === view.me ? "我方" : owner === NEUTRAL || owner === NO_OWNER ? "中立" : "敵方";
    return `${who}${town.size === TownSize.Large ? "大城" : "小鎮"}`;
  }

  /** 正式介面 (R6-14 INV-51, R6-15 INV-69): 「敵方」 before the name of another player's unit or building. */
  private whose(owner: number): string {
    return this.formal && owner !== this.host.view()?.me && owner !== NEUTRAL && owner !== NO_OWNER ? "敵方" : "";
  }

  /** 剋／怕 (D-097) for the soldier type selected, ours or not: 「槍兵　剋：騎兵／怕：遠程」. In `parent` (the bar's ？, R24-02). */
  private counterNote(view: GameView, types: number[], parent: HTMLElement = this.el): void {
    const lines = types.filter((t) => isSoldier(t)).map((t) => [t, counterShort(view.rules, t)] as const).filter(([, text]) => text !== "");
    if (lines.length === 0) return;
    const note = el("p", parent, "sel-counters");
    for (const [t, text] of lines) el("span", note, "counter-short", `${UNIT_NAME[t] ?? "兵"}　${text}`);
  }

  /**
   * Small lines under an own selection with soldiers: which of 進攻／撤退／堅守 they are in,
   * what each of the three does (D-050), then what their formation means (D-027). In `parent`, kept
   * up to date by `ups` (the bar's ？, R24-02).
   */
  private orderNote(view: GameView, ids: number[], nowIn: HTMLElement | null = null, counterOf: readonly number[] = [], parent: HTMLElement = this.el, ups: Updater[] = this.updaters): boolean {
    const u = view.curr?.snap.units;
    const mine = (id: number): boolean => {
      const o = view.unitRow(id);
      return o >= 0 && u !== undefined && u[o + U.owner] === view.me;
    };
    if (!ids.every(mine) || orderCounts(view, ids) === null) return false;
    const note = el("p", parent, "sel-note");
    // 正式介面 (R6-14): 「目前：」 at the end of the chips' line (nowIn) for several; none for one
    // (his state is in the title line, his order lit in the command area).
    const now = !this.formal ? el("span", note, "order-now") : nowIn === null ? null : el("span", nowIn, "order-now now");
    const line = (cls: string, text: string) => meaning(el("span", note, cls), text);
    const words = this.formal ? FORMAL_ORDER_TEXT : ORDER_TEXT;
    line("order-meaning", words.advance);
    line("order-meaning", words.retreat);
    line("order-meaning", words.hold);
    // 進駐 (R14-01): what a second tap does, for several at once.
    if (this.formal && ids.length > 1 && enterOn(view.rules)) line("order-meaning enter-meaning", FORMAL_ORDER_TEXT.enter);
    // D-095 (the user: 「把消耗放進說明裡面」): the mages' cannon, always on its own.
    if (ids.some((id) => view.unitType(id) === UnitType.Mage)) line("order-meaning cannon-meaning", CANNON_TEXT);
    // D-115: 攻城砲's two reaches, the two rings round it.
    const siege = view.rules.units[UnitType.Siege];
    const reach = siege !== undefined && ids.some((id) => view.unitType(id) === UnitType.Siege) ? siegeReachText(siege) : null;
    if (reach !== null) line("order-meaning siege-reach", reach);
    const formation = el("span", note, "formation-meaning");
    const formationMore = el("span", note, "formation-more");
    // 正式介面 (R14-04): 剋怕 for one kind of soldier, the last line.
    const counters = counterOf.filter((t) => isSoldier(t)).map((t) => counterShort(view.rules, t)).filter((t) => t !== "");
    if (this.formal && counters.length === 1) line("order-meaning counter-meaning", `剋怕：${counters[0]}`);
    ups.push(() => {
      const counts = orderCounts(view, ids);
      const text = counts === null ? "" : orderNowText(counts);
      if (now !== null && now.textContent !== text) now.textContent = text;
      const f = formationOf(view, ids);
      const lines: readonly string[] = f === null ? [] : f === "mixed" ? [FORMATION_MIXED_TEXT] : FORMATION_TEXT[f ? "loose" : "close"];
      meaning(formation, lines[0] ?? "");
      // An empty line takes no height (the spans are blocks).
      if (formationMore.textContent !== (lines[1] ?? "")) formationMore.textContent = lines[1] ?? "";
    });
    return true;
  }

  private manyUnits(view: GameView, ids: number[]): void {
    const counts = new Map<number, number[]>();
    for (const id of ids) {
      const t = view.unitType(id);
      counts.set(t, [...(counts.get(t) ?? []), id]);
    }
    el("b", el("div", this.el, "sel-head"), "", `已選 ${ids.length} 個單位`);
    const chips = el("div", this.el, "sel-chips");
    for (const [type, list] of [...counts.entries()].sort((a, b) => a[0] - b[0])) {
      // Tapping a type keeps only that type selected.
      const chip = button(chips, `${UNIT_NAME[type] ?? "單位"} ×${list.length}`, "", () => this.host.selectOnly(list), "chip secondary");
      // 正式介面 (R6-14): the count in bold.
      if (this.formal) (chip.querySelector(".label") as HTMLElement).replaceChildren(UNIT_NAME[type] ?? "單位", el("b", chip, "", `×${list.length}`));
    }
    // One type only: its 剋／怕 (a mixed selection has the chips: a tap on one shows its line; the
    // panel would not fit a line for each at 380 pt).
    const one = counts.size === 1 ? [...counts.keys()] : [];
    if (this.formal) {
      if (!this.orderNote(view, ids, chips, one)) this.counterNote(view, one);
    } else {
      this.counterNote(view, one);
      this.orderNote(view, ids, chips);
    }
  }

  private building(view: GameView, id: number): void {
    const o0 = view.buildingRow(id);
    const b0 = view.curr?.snap.buildings;
    if (o0 < 0 || b0 === undefined) return;
    const type = b0[o0 + B.type];
    const own = b0[o0 + B.owner] === view.me;
    const head = el("div", this.el, "sel-head");
    el("b", head, "", `${this.whose(b0[o0 + B.owner])}${buildingName(type, view.rules) ?? "建築"}`);
    const status = el("span", head, "sel-status");
    // 主堡 (D-100): it shoots for whoever holds its town.
    const shoots = type === BuildingType.Keep && features(view.rules).keep === true ? "　會射箭" : "";
    const hpBar = bar(this.el, "hp");
    // 正式介面 (R6-15 INV-58): a building going up has a gold bar.
    const hpBack = this.formal ? (this.el.lastElementChild as HTMLElement) : null;
    const hpText = el("span", this.el, "sel-num");
    // 自動訓練 by the screen (D-098): why it trains or not; the main city's villagers and their target.
    const trainsOnItsOwn = own && (type === BuildingType.MainCity || autoTrainBuildings(view.rules).includes(type));
    const autoLine = trainsOnItsOwn ? el("p", this.el, "sel-pend auto-train-line") : null;
    // The rows pressed again and again (村民目標 − +, ＋遠程 ＋法師 全部離開): last, under every line that comes and goes
    // (the queue, 0/6，1 名正過來, whose they are with 召回, 位子留給…). The panel grows upward from its foot, so what
    // comes and goes no longer moves them under the finger or the pointer (the user 2026-11-18: 「一直跳來跳去」).
    const pressed: HTMLElement[] = [];
    if (own && type === BuildingType.MainCity) {
      const row = el("div", this.el, "sel-keep villager-target");
      pressed.push(row);
      row.setAttribute("role", "group");
      row.setAttribute("aria-label", "村民目標");
      el("span", row, "", "村民目標");
      button(row, "−", "", () => this.host.stepVillagers(-1), "secondary step").setAttribute("aria-label", "村民目標少 5 名");
      const count = el("output", row);
      count.setAttribute("aria-label", "村民目標幾名");
      button(row, "+", "", () => this.host.stepVillagers(1), "secondary step").setAttribute("aria-label", "村民目標多 5 名");
      el("span", row, "", "名");
      this.updaters.push(() => {
        const n = `${this.host.villagerTarget()}`;
        if (count.textContent !== n) count.textContent = n;
      });
    }
    const queue = own ? el("div", this.el, "sel-queue") : null;
    const queueLength = b0[o0 + B.queueLength];
    const packed = b0[o0 + B.queuePacked];
    if (queue !== null) {
      if (queueLength > 0 || [...this.host.pending().trains(id)].length > 0) this.queueHeld = id;
      // Emptied while it is up (its last 取消 tapped): the line keeps its height, or in a body that scrolls what is under it
      // moved up 44 px (D-155; #585's run: 主城's 沒編隊的 N 名召回 after 取消訓練 ×10). Selected anew, none.
      else if (this.queueHeld === id) queue.classList.add("held");
    }
    // 躲進建築 (round 7, D-061): how many soldiers hide in our main city or arrow tower, and 全部出來;
    // ＋遠程／＋法師 call one more in from here (D-080).
    const holds = own ? holdsOf(view.rules, type) : 0;
    let hidden: HTMLElement | null = null;
    let hideSeats: HTMLElement | null = null;
    let hideGroups: HTMLElement | null = null;
    let out: HTMLButtonElement | null = null;
    const calls: HTMLButtonElement[] = [];
    if (holds > 0) {
      // R13-01 B 7a: a square a place, then how many of how many and whose, each group's 召回.
      const top = el("div", this.el, "sel-garrison seat-row");
      hideSeats = el("span", top, "seats");
      hidden = el("span", top, "garrison-count");
      hideGroups = el("span", top, "seat-groups");
      const row = el("div", this.el, "sel-garrison");
      pressed.push(row);
      for (const t of garrisonTypes(view.rules)) {
        const call = button(row, `＋${CALL_WORD[t] ?? UNIT_NAME[t] ?? ""}`, "", () => this.host.callToHide(id, t), "chip secondary");
        call.setAttribute("aria-label", `叫 1 名${UNIT_NAME[t] ?? ""}躲進來`);
        calls.push(call);
      }
      out = button(row, "全部離開", "", () => this.host.buildingLeaveAll(id), "chip secondary");
      // D-138 B: the places kept for new soldiers, under the buttons, in the panel's small words.
      // Over ＋遠程／＋法師 (their row is moved last, at the end): it comes and goes without moving them.
      const waiting = el("div", this.el, "sel-garrison call-waiting small empty");
      this.updaters.push(() => {
        const text = this.host.callWaiting(id);
        if (waiting.textContent !== text) waiting.textContent = text;
        waiting.classList.toggle("empty", text === "");
      });
    }
    // 哨所 (D-080): how many spearmen stand guard, ＋槍兵, 全部離開; then 攻擊／堅守 and what the one on means.
    const outpost = own && type === BuildingType.Outpost && outpostSlots(view.rules) > 0 ? this.outpostRows(id, pressed, features(view.rules).outpostFacing === true) : null;
    // 市場 (D-101): our finished market's 買／賣 (the key above rebuilds the panel when it is finished).
    const market = own && type === BuildingType.Market && b0[o0 + B.progress] >= 1000 && marketOn(view.rules) ? this.marketRows(view, pressed) : null;
    let headBar: ((f: number) => void) | null = null;
    if (queue !== null) {
      for (let i = 0; i < Math.min(queueLength, 7); i++) {
        const unit = (packed >> (i * 4)) & 15;
        const q = button(queue, UNIT_NAME[unit] ?? "?", i === 0 ? "訓練中" : "取消", () => this.host.command({ c: "cancel_train", building: id, index: i }), "queue-item secondary");
        q.setAttribute("aria-label", `取消訓練第 ${i + 1} 個：${UNIT_NAME[unit] ?? ""}`);
        if (i === 0) headBar = bar(q, "queue");
      }
      // Sent and not in the queue yet: there at once (pending.ts); the game paused, dashed until 繼續 (R6-31).
      const later = this.host.paused();
      for (const unit of this.host.pending().trains(id)) {
        const q = button(queue, UNIT_NAME[unit] ?? "?", later ? "繼續後開始" : "等待中", () => {}, later ? "queue-item secondary pending" : "queue-item secondary");
        q.disabled = true;
        q.setAttribute("aria-label", `${UNIT_NAME[unit] ?? ""}：${later ? "繼續後開始訓練" : "等待開始訓練"}`);
      }
    }
    // 經濟分配 changed while paused (R6-31): the main city says what it will be on 繼續.
    const eco = own && type === BuildingType.MainCity && this.host.paused() ? this.host.pending().eco() : null;
    if (eco !== null) el("p", this.el, "sel-pend", `經濟分配改成 糧 ${eco.food}%・木 ${eco.wood}%・金 ${eco.gold}%${eco.on ? "" : "（自動分配關）"}：按繼續後生效`);
    const depot = own ? this.depot(id, pressed) : null;
    this.updaters.push(() => {
      const o = view.buildingRow(id);
      const b = view.curr?.snap.buildings;
      if (o < 0 || b === undefined) return;
      depot?.();
      outpost?.();
      market?.();
      const max = view.buildingMaxHp(b, o);
      const building = b[o + B.progress] < 1000;
      hpBar(building ? b[o + B.progress] / 1000 : max > 0 ? b[o + B.hp] / max : 0);
      rich(hpText, building ? `建造中 ${Math.floor(b[o + B.progress] / 10)}%` : `生命 ${b[o + B.hp]}/${max}`);
      hpBack?.classList.toggle("prog", building);
      // An enemy outpost in view: whether it holds (D-080); remembered ones carry no Hold, so say nothing.
      const enemyPost = !own && type === BuildingType.Outpost && (b[o + B.flags] & BuildingFlag.Remembered) === 0 ? ((b[o + B.flags] & BuildingFlag.Hold) !== 0 ? "　堅守中" : "　攻擊中") : "";
      const inside = b[o + B.garrisoned] > 0 ? `　躲了 ${b[o + B.garrisoned]} 名村民` : !own && (b[o + B.flags] & BuildingFlag.Occupied) !== 0 ? "　裡面有人" : enemyPost;
      if (hidden !== null && out !== null && hideSeats !== null && hideGroups !== null) {
        const n = b[o + B.soldiers];
        const inside = this.host.buildingSeats(id);
        const coming = inside.coming;
        const line = `${n}/${holds}${coming > 0 ? `，${coming} 名正過來` : ""}`;
        if (hidden.textContent !== line) hidden.textContent = line;
        hidden.setAttribute("aria-label", `躲了 ${n} 名士兵（最多 ${holds} 名）`);
        seats(hideSeats, inside.kinds, holds);
        // Each group's there and on their way in (the user 2026-12-01: 召回 stops those too): its 召回 line comes with
        // 叫…躲進來 or 進駐 (in the row pinned at the foot, which does not move), not as they arrive, and its number stays
        // as they do (D-155; #585's run: their coming in made the row 48 px taller and moved the queue under a finger).
        const groups = this.host.buildingSeats(id).groups;
        const key = groups.map((g) => `${g.group}:${g.ids.length + g.coming.length}`).join(",");
        if (hideGroups.dataset.key !== key) {
          hideGroups.dataset.key = key;
          hideGroups.replaceChildren();
          for (const g of groups) {
            const n = g.ids.length + g.coming.length;
            const name = g.group === null ? `沒編隊的 ${n} 名` : `編隊 ${g.group + 1} 的 ${n} 名`;
            groupName(hideGroups, g.group === null ? "沒編隊的 " : `編隊 ${g.group + 1} 的 `, n, " 名");
            button(hideGroups, "召回", "", () => this.host.buildingRecall(id, g.group), "chip secondary").setAttribute("aria-label", `${name}召回`);
          }
        }
        // 全部離開 (the user 2026-12-01, A): with any inside, on their way in, or places kept for new soldiers.
        out.disabled = n === 0 && coming === 0 && this.host.callWaiting(id) === "";
        for (const call of calls) call.disabled = n + coming >= holds;
        // 主城 (ceo 2026-12-01, R28-05's case met in the app's run 46544327523): soldiers in it or on their way (召回's line
        // there, or kept for them), the queue's line kept too, five empty places, from the same tap (叫…躲進來): training
        // then fills it, 召回 under it not pushed down. None in it: none kept (the panel not a line taller for nothing).
        if (queue !== null && type === BuildingType.MainCity) {
          const slots = queue.querySelectorAll(":scope > .queue-slot");
          const want = queue.querySelector(".queue-item") === null && (n > 0 || coming > 0);
          if (want && slots.length === 0) for (let i = 0; i < 5; i++) el("span", queue, "queue-slot").setAttribute("aria-hidden", "true");
          if (!want && slots.length > 0) for (const s of slots) s.remove();
        }
      }
      const remembered = (b[o + B.flags] & BuildingFlag.Remembered) !== 0 ? "（上次看到的樣子）" : "";
      const locked = (b[o + B.flags] & BuildingFlag.RepairLocked) !== 0 ? "剛被攻擊，暫時不能修理" : "";
      // 正式介面: a gate says whose town it is in (R14-01: 「城門 中立小鎮」); our outpost, 攻擊中 while some are out (R14-05).
      const gate = this.formal && type === BuildingType.Gate && locked === "" ? this.gateWord(view, b, o) : "";
      const sortie = this.formal && own && type === BuildingType.Outpost && this.host.buildingSeats(id).out > 0 ? "攻擊中" : "";
      const first = [sortie, own ? locked : remembered, gate].filter((t) => t !== "").join("　");
      const words = `${first}${inside}${shoots}`;
      if (status.textContent !== words) status.textContent = words;
      // 自動訓練 by the screen (D-098): why it trains or not, on a line of its own.
      if (autoLine !== null) {
        const line = type === BuildingType.MainCity ? this.host.villagerLine() : this.host.trainingLine(id);
        if (autoLine.textContent !== line) autoLine.textContent = line;
      }
      headBar?.(b[o + B.queueProgress] / 1000);
    });
    // 正式介面: pinned at the panel's foot, out of what scrolls (as 軍團畫面's row): on a phone a panel taller than its room
    // scrolls, and the rows last in it went under ⌄ as 召回 came. The prototype: last in the panel.
    if (pressed.length === 0) return;
    if (this.formal) {
      const pin = el("div", this.frame, "sel-pinned");
      for (const row of pressed) pin.appendChild(row);
    } else {
      const more = this.el.querySelector(":scope > .sel-more");
      for (const row of pressed) this.el.insertBefore(row, more);
    }
  }

  /** 哨所 (D-080): the rows of our outpost's panel. Returns the update. */
  private outpostRows(id: number, pressed: HTMLElement[], turns: boolean): () => void {
    // R13-01 B 7b: the squares (3 × 3, those hiding in it), how many of how many and whose; then
    // ＋槍兵, 全部離開, 攻擊／堅守; what the one on means under them.
    const top = el("div", this.el, "sel-garrison seat-row");
    const places = el("span", top, "seats");
    const count = el("span", top, "garrison-count outpost-count");
    // 正式介面 (R14-05): those out fighting in a dashed box after the count; whose they are on the last line.
    const out = this.formal ? el("span", top, "outpost-out") : null;
    // Whose they are (ceo 2026-10-26): 「編隊 1：2 名［召回］」; those in no group leave with 全部離開.
    const whose = this.formal ? el("div", this.el, "keep-groups outpost-groups") : el("span", top, "keep-groups");
    // ＋槍兵, 全部離開, 攻擊／堅守 pinned at the panel's foot (R28-06 B, the user 2026-12-01: whose they are came as ＋槍兵
    // was tapped and moved the row up 46–48 px under the finger), beside 收起; what the mode means and whose over it.
    const row = el("div", this.el, "sel-garrison");
    pressed.push(row);
    const call = button(row, `＋${UNIT_NAME[POST_TYPE] ?? "槍兵"}`, "", () => this.host.callToHide(id, POST_TYPE), "chip secondary");
    call.setAttribute("aria-label", "叫 1 名槍兵來駐守");
    const off = button(row, "全部離開", "", () => this.host.command({ c: "unpost", building: id }), "chip secondary");
    // 攻擊 in red as 進攻 (D-080); 堅守 as it is everywhere.
    const attack = button(row, "攻擊", "", () => this.host.command({ c: "outpost_mode", building: id, hold: false }), `chip ${ORDER_TONE.advance}${this.formal ? " red" : ""}`);
    const hold = button(row, "堅守", "", () => this.host.command({ c: "outpost_mode", building: id, hold: true }), this.formal ? "chip gold" : "chip");
    // 轉向 last (R27 section 4, ceo 2026-11-28: while it goes up too, every facing has its pictures): ↻ and the word, R.
    if (turns) {
      const turn = button(row, "轉向", "", () => this.host.turnOutpost(id), "chip secondary outpost-turn");
      turn.prepend(icon("rotate"));
      turn.setAttribute("aria-label", "轉向");
      turn.dataset.hotkey = "R";
      turn.dataset.hotkeyFixed = "";
    }
    // What the mode on means, as tall as the other mode's words would be (ceo 2026-12-01: 堅守's are a line shorter at
    // the app's width, so 攻擊／堅守 and the row with them moved 16 px under the finger as the line went): the other's in
    // the same place, unseen (style.css).
    const note = el("p", this.el, "garrison-count outpost-note");
    const noteNow = el("span", note, "now");
    const noteRoom = el("span", note, "room");
    noteRoom.setAttribute("aria-hidden", "true");
    if (this.formal) this.el.appendChild(whose);
    whose.setAttribute("role", "group");
    whose.setAttribute("aria-label", "駐守的編隊");
    return () => {
      const groups = this.host.outpostGroups(id).filter((g): g is { group: number; n: number } => g.group !== null && g.n > 0);
      const key = groups.map((g) => `${g.group}:${g.n}`).join(",");
      if (whose.dataset.key !== key) {
        whose.dataset.key = key;
        whose.replaceChildren();
        whose.hidden = groups.length === 0;
        for (const g of groups) {
          const entry = el("span", whose, "keep-group");
          groupName(entry, `編隊 ${g.group + 1}：`, g.n, " 名");
          button(entry, "召回", "", () => this.host.outpostOut(id, g.group), "chip secondary").setAttribute("aria-label", `編隊 ${g.group + 1} 的駐守召回`);
        }
      }
      const s = this.host.outpostState(id);
      if (s === null) return;
      // 3 × 3 (D-119): n/9 and its squares, and those on their way.
      const at = s.inside !== null && this.formal ? this.host.buildingSeats(id) : null;
      if (at !== null && out !== null && s.inside !== null) {
        // 正式介面 (R14-05): 「5/9」 in bold, 「2 名正過來」 after it; 「5 名出去打」 in its box.
        const coming = at.coming > 0 ? `${at.coming} 名正過來` : "";
        const key = `${s.inside}/${s.slots}/${coming}`;
        if (count.dataset.text !== key) {
          count.dataset.text = key;
          count.replaceChildren(el("b", count, "", `${s.inside}/${s.slots}`), ...(coming === "" ? [] : [el("span", count, "outpost-coming", coming)]));
        }
        const outText = at.out > 0 ? `${at.out} 名出去打` : "";
        if (out.textContent !== outText) out.textContent = outText;
        out.hidden = outText === "";
      } else {
        const line = s.inside === null ? `駐守 ${s.posted} 名槍兵（最多 ${s.slots} 名）` : `${s.inside}/${s.slots}${s.posted > s.inside ? `，${s.posted - s.inside} 名正過來` : ""}`;
        rich(count, line);
      }
      if (s.inside !== null) count.setAttribute("aria-label", `躲了 ${s.inside} 名槍兵（最多 ${s.slots} 名）`);
      places.hidden = s.inside === null;
      if (s.inside !== null) seats(places, (at ?? this.host.buildingSeats(id)).kinds, s.slots, at?.coming ?? 0, POST_TYPE);
      call.disabled = s.posted >= s.slots;
      off.disabled = s.posted === 0;
      attack.classList.toggle("active", !s.hold);
      hold.classList.toggle("active", s.hold);
      attack.setAttribute("aria-pressed", String(!s.hold));
      hold.setAttribute("aria-pressed", String(s.hold));
      if (noteNow.textContent !== s.text) noteNow.textContent = s.text;
      const rules = this.host.view()?.rules;
      const other = rules === undefined ? "" : outpostModeText(rules, !s.hold, s.inside !== null);
      if (noteRoom.textContent !== other) noteRoom.textContent = other;
    };
  }

  /**
   * 市場 (D-101): a line each for food and wood, 買 100 and 賣 100 with the gold now (each tap one
   * lot, at once: ceo 2026-10-24), greyed with why when it cannot; how prices move under them the
   * first time only. Returns the update: the prices move with every trade, so the buttons stay and their lines change.
   */
  private marketRows(view: GameView, pressed: HTMLElement[]): () => void {
    const m = marketRules(view.rules);
    // How prices move, in what scrolls; the 買／賣 under it, pinned at the panel's foot with the rows pressed again and
    // again (R28-04 A, ceo 2026-11-30, as D-155 and R28-03 B: 收起 beside them, not ✕; the note going, once seen, from a
    // panel built anew does not move them: under it they dropped two lines).
    const noteAt = el("div", this.el, "market-note-at");
    const box = el("div", this.el, "market");
    pressed.push(box);
    box.setAttribute("role", "group");
    box.setAttribute("aria-label", "市場");
    // How prices move: until this device's player has seen it (the user, on the draft: so that the panel stays short),
    // which is a trade made here or the panel open with it MARKET_NOTE_SEEN_MS (ceo 2026-11-20: drawn once is not seen;
    // a panel built again by 暫停 or 繼續 the moment it opened lost it for good).
    let unseen = !loadHintSeen(MARKET_HINT_KEY);
    let shownAt: number | null = null;
    const seen = () => {
      if (!unseen) return;
      unseen = false;
      saveHintSeen(MARKET_HINT_KEY);
    };
    const rows = MARKET_RESOURCES.map((r) => {
      const word = RESOURCE_WORD[r] ?? "";
      const row = el("div", box, "market-row");
      el("span", row, "market-word", word);
      const trade = (buy: boolean) => () => {
        seen();
        this.host.command(tradeOne(r, buy));
      };
      const buy = button(row, `買 ${m.lot} ${word}`, " ", trade(true), "secondary market-buy");
      const sell = button(row, `賣 ${m.lot} ${word}`, " ", trade(false), "secondary market-sell");
      return { r, word, buy, sell };
    });
    const note = unseen ? el("p", noteAt, "market-note", `每按一下買或賣 ${m.lot}。買了會變貴、賣了會變便宜，之後慢慢回到 ${m.start} 金。`) : null;
    const sub = (b: HTMLButtonElement, text: string) => {
      const span = b.querySelector(".sub") as HTMLElement;
      if (span.textContent !== text) span.textContent = text;
    };
    return () => {
      // Seen once it has been on the screen MARKET_NOTE_SEEN_MS (as long as this panel is the one up).
      if (unseen && note !== null && note.isConnected && note.getClientRects().length > 0) {
        shownAt ??= performance.now();
        if (performance.now() - shownAt >= MARKET_NOTE_SEEN_MS) seen();
      }
      const h = view.header;
      if (h === null) return;
      for (const { r, word, buy, sell } of rows) {
        const price = buyPrice(h, r);
        const gain = sellGain(price, m);
        const noBuy = tradeBlock(h, r, true, m);
        const noSell = tradeBlock(h, r, false, m);
        sub(buy, noBuy ?? `付 ${price} 金`);
        sub(sell, noSell ?? `得 ${gain} 金`);
        buy.disabled = noBuy !== null;
        sell.disabled = noSell !== null;
        buy.setAttribute("aria-label", `買 ${m.lot} ${word}，付 ${price} 金${noBuy === null ? "" : `（${noBuy}）`}`);
        sell.setAttribute("aria-label", `賣 ${m.lot} ${word}，得 ${gain} 金${noSell === null ? "" : `（${noSell}）`}`);
      }
    };
  }

  /**
   * 點存放建築派村民 (D-066): how many villagers gather here, − and ＋ for one less or more; a
   * line per resource (granary, lumber camp and mine take one each; the main city shows none,
   * D-070). Returns the update.
   */
  /** `pressed`: the rows pressed again and again, pinned at the panel's foot (its − + among them). */
  private depot(id: number, pressed: HTMLElement[]): (() => void) | null {
    const resources = this.host.depotResources(id);
    if (resources.length === 0) return null;
    const box = el("div", this.el, "depot");
    // − and + pressed again and again: at the foot with the others, under what comes and goes (D-155; the user 2026-11-27
    // in the app: as 多派 sent one, a line came under them and they moved 44 px up).
    pressed.push(box);
    const cells = resources.map((r) => {
      const word = DEPOT_WORD[r] ?? "";
      const cell = el("div", box, "depot-cell");
      const count = el("span", cell, "depot-count");
      const steps = el("div", cell, "depot-steps");
      const minus = button(steps, "−", "", () => this.host.depotTake(id, r), "secondary step");
      minus.setAttribute("aria-label", `少派 1 名村民採${word}`);
      const plus = button(steps, "+", "", () => this.host.depotSend(id, r), "secondary step");
      plus.setAttribute("aria-label", `多派 1 名村民採${word}`);
      return { r, word, count, minus };
    });
    return () => {
      for (const c of cells) {
        const n = this.host.depotWorkers(id, c.r);
        rich(c.count, `附近有 ${n} 名村民在採${c.word}`);
        c.minus.disabled = n === 0;
      }
    };
  }

  private node(view: GameView, id: number): void {
    const row = view.nodes.get(id);
    if (row === undefined) return;
    const head = el("div", this.el, "sel-head");
    el("b", head, "", NODE_NAME[row[N.kind]] ?? "資源");
    const text = el("span", this.el, "sel-num");
    // 派村民 (D-061): a share of those gathering the same resource elsewhere, nearest first.
    const word = RESOURCE_WORD[NODE_RESOURCE[row[N.kind]]] ?? "";
    const whom = el("span", this.el, "dispatch-whom");
    const shares = el("div", this.el, "sel-chips dispatch-shares");
    shares.setAttribute("role", "group");
    shares.setAttribute("aria-label", "派村民");
    const buttons = DISPATCH_SHARES.map((s) => ({ s, b: button(shares, "", "", () => this.host.dispatch(id, s.share), "chip secondary") }));
    this.updaters.push(() => {
      const r = view.nodes.get(id);
      if (r !== undefined) rich(text, `剩下 ${r[N.amount]}${r[N.visible] === 1 ? "" : "（上次看到的量）"}`);
      const pool = this.host.dispatchPool(id);
      const n = pool?.ids.length ?? 0;
      const line = n === 0 ? `沒有可以派的村民（沒人在採別處的${word}，也沒有閒置的）` : pool?.from === "same" ? `派採${word}的村民過來（別處有 ${n} 名）` : `沒人在採別處的${word}：派閒置的村民過來（${n} 名）`;
      if (whom.textContent !== line) whom.textContent = line;
      for (const { s, b } of buttons) {
        const k = dispatchCount(n, s.share);
        const label = `${s.label}（${k} 名）`;
        const span = b.querySelector(".label") as HTMLElement;
        if (span.textContent !== label) span.textContent = label;
        b.setAttribute("aria-label", `派${s.label === "全部" ? "全部" : ` ${s.label} `}村民過來：${k} 名`);
        b.disabled = k === 0;
      }
    });
  }

  private town(view: GameView, id: number): void {
    const info = view.knownTowns.get(id);
    const head = el("div", this.el, "sel-head");
    el("b", head, "", info?.size === TownSize.Large ? "大城" : "小鎮");
    const status = el("span", head, "sel-status");
    const text = el("span", this.el, "sel-num");
    const o0 = view.townRow(id);
    const t0 = view.curr?.snap.towns;
    // 搶 or 治理 chosen and not taken yet (R6-31): what comes on 繼續, and no second choice.
    const chosen = this.host.pending().townChoice(id);
    const awaiting = o0 >= 0 && t0 !== undefined && t0[o0 + T.state] === TownState.AwaitingChoice && t0[o0 + T.owner] === view.me;
    if (awaiting && chosen !== null && this.host.paused()) {
      const plunder = chosen === TownChoice.Plunder;
      el("p", this.el, "sel-pend", `已選${plunder ? "搶" : "治理"}，留守 ${this.host.garrison(id)} 名：按繼續後開始${plunder ? "搶" : "修繕"}`);
    } else if (awaiting && chosen === null && this.host.governWaiting(id)) {
      // 等錢治理 (ceo 2026-10-21): what is missing; 治理 starts by itself once it is there. 搶 or 取消 end the wait.
      const line = el("p", this.el, "sel-pend govern-wait");
      const row = el("div", this.el, "sel-choice");
      if (!view.townPlunderedOnce(id)) button(row, "搶", "", () => this.host.chooseTown(id, TownChoice.Plunder), "choice-plunder plunder");
      button(row, "取消", "等錢治理", () => this.host.cancelGovernWait(id), "secondary");
      this.updaters.push(() => {
        const missing = costLine(this.host.governShortfall(id) ?? { food: 0, wood: 0, gold: 0, crystal: 0 });
        const text = missing === "" ? "等錢治理：錢夠了，開始治理" : `等錢治理（還差 ${missing}）`;
        if (line.textContent !== text) line.textContent = text;
      });
    } else if (awaiting && chosen === null) {
      const row = el("div", this.el, "sel-choice");
      // 城鎮只能搶一次 (round 7): a town plundered this game can only be governed.
      if (!view.townPlunderedOnce(id)) button(row, "搶", "", () => this.host.chooseTown(id, TownChoice.Plunder), "choice-plunder plunder");
      // 治理's cost from the rules; without it, what is missing in red (the button still works: 等錢治理).
      const cost = this.host.governCost(id);
      const govern = button(row, "治理", cost === null ? "" : costText(cost), () => this.host.chooseTown(id, TownChoice.Govern), "choice-govern govern");
      const short = el("span", govern, "choice-short");
      this.updaters.push(() => {
        const missing = costLine(this.host.governShortfall(id) ?? { food: 0, wood: 0, gold: 0, crystal: 0 });
        const text = missing === "" ? "" : `還差 ${missing}`;
        if (short.textContent !== text) short.textContent = text;
        short.hidden = text === "";
      });
      if (view.townPlunderedOnce(id)) el("p", this.el, "sel-note", PLUNDERED_TEXT);
    }
    // 留守 − N + 名 (D-026), for a town we hold.
    if (o0 >= 0 && t0 !== undefined && t0[o0 + T.owner] === view.me && t0[o0 + T.state] !== TownState.Neutral && t0[o0 + T.state] !== TownState.Ruins) {
      // R13-01 B 7c: its 留守 as squares, those up on the walls and those inside.
      const places = el("div", this.el, "sel-garrison seat-row town-seats");
      const wallName = el("span", places, "seat-label", "牆上");
      const wall = el("span", places, "seats");
      const insideName = el("span", places, "seat-label", "城內");
      const inside = el("span", places, "seats");
      this.updaters.push(() => {
        const s = this.host.townSeats(id);
        places.hidden = s.wall.length + s.inside.length === 0;
        wallName.hidden = wall.hidden = s.wall.length === 0;
        insideName.hidden = inside.hidden = s.inside.length === 0;
        seats(wall, s.wall, s.wall.length);
        seats(inside, s.inside, s.inside.length);
      });
      // 牆上換邊 (R14-07): who is walking along the wall, and where to; 正式介面 only.
      if (this.formal) {
        const shift = el("div", this.el, "wall-shift");
        shift.setAttribute("role", "status");
        shift.setAttribute("aria-label", "牆上換邊");
        shift.hidden = true;
        let was = "";
        this.updaters.push(() => {
          const lines = this.host.wallShiftLines(id);
          const key = lines.join("\n");
          if (key === was) return;
          was = key;
          shift.replaceChildren();
          for (const line of lines) el("p", shift, "", line);
          shift.hidden = lines.length === 0;
        });
      }
      const row = el("div", this.el, "sel-keep");
      row.setAttribute("role", "group");
      row.setAttribute("aria-label", "留守");
      el("span", row, "", "留守");
      const minus = button(row, "−", "", () => this.host.garrisonLess(id), "secondary step");
      minus.setAttribute("aria-label", "少留守 1 名");
      const count = el("output", row);
      count.setAttribute("aria-label", "留守幾名");
      const plus = button(row, "+", "", () => this.host.garrisonMore(id), "secondary step");
      plus.setAttribute("aria-label", "多留守 1 名");
      el("span", row, "", "名");
      const explain = el("p", this.el, "sel-note", "留守的兵守在城裡，敵人來了會反擊、不追出城，不跟全軍走");
      // Whose they are (the user 2026-10-26): 「編隊 1：5 名［歸隊］」, 「沒編隊：2 名［解除留守］」 (back to
      // 全軍), each leaving the town the least it needs; 全部帶走 takes everyone. 正式介面 (R14-06): on the
      // 留守 line, the group's name only when there are several, and no line on what 留守 means then.
      // 解除留守／歸隊／全部帶走 on a line of their own over the pinned 留守 − N + (R28-07, ceo 2026-12-01: in its row,
      // their coming made it a line taller and moved − N + up 29 px under the finger).
      const whose = this.formal ? el("div", this.el, "keep-groups town-keep") : el("div", this.el, "sel-chips keep-groups");
      whose.setAttribute("role", "group");
      whose.setAttribute("aria-label", "留守的編隊");
      this.updaters.push(() => {
        const kept = this.host.garrison(id);
        const n = `${kept}`;
        if (count.textContent !== n) count.textContent = n;
        // Grey at 0, as 少派 1 名 at a mine or granary with nobody gathering (ceo 2026-12-01).
        minus.disabled = kept === 0;
        const groups = this.host.garrisonGroups(id).filter((g) => g.n > 0);
        const key = groups.map((g) => `${g.group}:${g.n}`).join(",");
        if (whose.dataset.key === key) return;
        whose.dataset.key = key;
        whose.replaceChildren();
        whose.hidden = groups.length === 0;
        if (this.formal) explain.hidden = groups.length > 0;
        for (const g of groups) {
          const entry = el("span", whose, "keep-group");
          if (!this.formal || groups.length > 1) groupName(entry, g.group === null ? "沒編隊：" : `編隊 ${g.group + 1}：`, g.n, " 名");
          const back = button(entry, g.group === null ? "解除留守" : "歸隊", "", () => this.host.townOut(id, g.group), "chip secondary");
          back.setAttribute("aria-label", g.group === null ? "沒編隊的留守解除留守" : `編隊 ${g.group + 1} 的留守歸隊`);
        }
        if (groups.length > 0) button(whose, "全部帶走", "", () => this.host.townOut(id, "all"), "chip secondary");
      });
      // 正式介面: 留守 − N + pinned at the panel's foot (R28-07, as R28-02, R28-04, R28-06: the rows pressed again and again;
      // beside 收起, R28-03 B), the squares and whose they are over it.
      if (this.formal) el("div", this.frame, "sel-pinned").appendChild(row);
    }
    this.updaters.push(() => {
      const o = view.townRow(id);
      const t = view.curr?.snap.towns;
      if (o < 0 || t === undefined) {
        status.textContent = "還沒探索";
        return;
      }
      const owner = t[o + T.owner];
      const who = owner === view.me ? "我方" : owner === NO_OWNER || owner === NEUTRAL ? "" : "敵方";
      const sent = owner === view.me && t[o + T.state] === TownState.AwaitingChoice && this.host.paused() ? this.host.pending().townChoice(id) : null;
      const waits = owner === view.me && t[o + T.state] === TownState.AwaitingChoice && this.host.governWaiting(id);
      const state = sent !== null ? `${who}攻下：${sent === TownChoice.Plunder ? "搶" : "治理"}（繼續後）` : waits ? `${who}攻下，等錢治理` : `${who}${TOWN_STATE_NAME[t[o + T.state]] ?? ""}`;
      if (status.textContent !== state) status.textContent = state;
      // 牆上 N／M (D-096): ours on its wall (or going up) and its wall cells; only for a town we hold (ceo: nothing about others').
      const wall = this.host.wallCount(id);
      // Two different counts for our own town: every soldier of ours inside it now, and the
      // ones told to stay (留守, below), who do not leave with 全軍.
      const inside = owner === view.me ? `城裡有 ${t[o + T.garrison]} 名兵（至少要 ${t[o + T.garrisonNeeded]} 名）` : `駐軍 ${t[o + T.garrison]}/${t[o + T.garrisonNeeded]}`;
      const parts = [`民兵 ${t[o + T.militia]}`, inside, ...(wall === null ? [] : [`牆上 ${wall.on}／${wall.capacity}`])];
      // 正式介面 (R6-16 INV-73, INV-75): the income on a line of its own in green, a revolt coming in red.
      const tone: Record<number, string> = {};
      // 主堡 (D-100): its life while it stands; down once taken until governed or neutral again.
      const keep = keepLine(view, id, t[o + T.state], owner);
      if (keep !== null) parts.unshift(keep);
      if (t[o + T.timer] > 0) parts.push(`剩 ${clock(t[o + T.timer])}`);
      if (t[o + T.revoltTimer] > 0) tone[parts.push(`駐軍不足，${clock(t[o + T.revoltTimer])} 後叛離`) - 1] = "warn";
      // 治理 income (round 7, D-061), while the rule is on.
      const income = owner === view.me && features(view.rules).plunderOnce ? incomeText(t[o + T.incomePermille], t[o + T.state]) : null;
      if (income !== null) tone[parts.push(income) - 1] = "good";
      // Lines break between the parts, not inside one (「收入 25%，慢\n慢回升」).
      const line = parts.join("　");
      if (text.dataset.line !== line) {
        text.dataset.line = line;
        text.replaceChildren(
          ...parts.flatMap((p, i) => {
            const part = el("span", text, this.formal && tone[i] !== undefined ? `nowrap ${tone[i]}` : "nowrap");
            // 正式介面 (R14-06): 主堡 1000/1000, 城裡有 12 名兵, their numbers in bold.
            rich(part, p);
            return [...(i > 0 ? ["　"] : []), part];
          }),
        );
      }
    });
  }
}

// --- command area -----------------------------------------------------------------------

export class CommandArea {
  readonly el: HTMLElement;
  private readonly host: PanelHost;
  /** 正式介面 (R6-18): each button with its icon over its words, in its order's colour. */
  private readonly formal = formalUi();
  private key = "";
  private page: "main" | "build" = "main";
  /** What is selected; a new selection goes back to the first page. */
  private ident = "";
  /** What the buttons built act on: the selection, the page, the mode (update). */
  private subject = "";

  constructor(parent: HTMLElement, host: PanelHost) {
    this.host = host;
    this.el = el("section", parent, "cmds");
    this.el.setAttribute("aria-label", "指令區");
    if (this.formal) {
      // 更多 (R24-03): a tap outside it shuts it, and still does what it does.
      const outside = (e: PointerEvent) => {
        if (!this.moreOpen || !(e.target instanceof Node)) return;
        if ((this.morePop?.contains(e.target) ?? false) || (this.moreBtn?.contains(e.target) ?? false)) return;
        this.openMore(false);
      };
      document.addEventListener("pointerdown", outside, true);
      this.drop = () => document.removeEventListener("pointerdown", outside, true);
    }
  }

  /** The listener on the page, taken off with the game. */
  private drop: () => void = () => {};

  destroy(): void {
    this.drop();
  }

  /**
   * 更多 open (R24-03, 正式介面): 隊形, 堅守, 整理隊形 and 停止 in a row over the commands. Shut by a
   * tap on one of them, on 更多 again, or outside; not by one of the soldiers dying. Shown and hidden
   * as it is, never rebuilt for it: the button under the finger stays the one it pressed.
   */
  private moreOpen = false;
  private morePop: HTMLElement | null = null;
  private moreBtn: HTMLButtonElement | null = null;

  private openMore(open: boolean): void {
    this.moreOpen = open;
    if (this.morePop !== null) this.morePop.hidden = !open;
    this.moreBtn?.classList.toggle("active", open);
    this.moreBtn?.setAttribute("aria-expanded", `${open}`);
  }

  /** The orders' lines as ？ says them (正式介面's words, else the prototype's). */
  private get orderWords(): { advance: string; retreat: string; hold: string } {
    return this.formal ? FORMAL_ORDER_TEXT : ORDER_TEXT;
  }

  /** 正式介面 (R6-18): the icon over the words and the colour (攻擊 red, 移動 blue, 堅守 gold, 建造 and 訓練 gold); else as it is. */
  private look(b: HTMLButtonElement, ic: IconName | null, tone: "" | "red" | "blue" | "gold" | "pri" = ""): HTMLButtonElement {
    if (!this.formal) return b;
    if (tone !== "") b.classList.add(tone);
    if (ic !== null) b.prepend(icon(ic));
    return b;
  }

  update(): void {
    const view = this.host.view();
    if (view === null || view.curr === null) return;
    // The player's selection (view.selectionEpoch): another one opens on the main page. A soldier of it fallen, gone into
    // a building or left to 留守 is the same selection (ceo 2026-12-06): its page stays. The building selected gone: at
    // once, as before.
    const ident = `${view.selectionEpoch}|${view.selection.building}`;
    if (ident !== this.ident) {
      this.ident = ident;
      this.page = "main";
    }
    // Who of it is left, too (after 「|」): the buttons act on the units it held when they were built, so another soldier
    // of the same kind needs buttons of his own. Built for one fallen meanwhile, a button still names him: the simulation
    // takes only its player's living units (core/commands.ts ownUnits; ids are not used again), so he is left out.
    // On the 建造 page, what each building still needs (round 7's `requires`).
    const needs = this.page === "build" ? BUILDABLE.map((t) => missingFor(view.rules, t, view.ownFinishedTypes()).join(".")).join("/") : "";
    // What the buttons act on (the selection, the page, the mode) before 「|」; what of it changes as it goes after (their
    // orders and stances, a building's queue…): only that changed, not under a finger, its scroll kept (ceo 2026-12-06, A;
    // press-hold.ts).
    const subject = `${ident}|${this.page}|${this.host.mode()}`;
    const key = `${subject}|${view.selection.units.join(",")}|${this.keyFor(view)}|${needs}`;
    const same = key !== this.key && subject === this.subject;
    if (key === this.key || (same && this.host.pressHeld())) {
      if (this.page === "build" && `${innerWidth}x${innerHeight}` !== this.fitSize) this.fitBuildPage();
      this.placeKeys();
      return;
    }
    const keep = same ? this.el.scrollTop : 0;
    this.subject = subject;
    this.key = key;
    this.el.replaceChildren();
    this.morePop = this.moreBtn = null;
    this.el.classList.remove("cols5", "build-page");
    this.build(view);
    this.fitBuildPage();
    this.keysAt = "";
    this.placeKeys();
    if (keep > 0) this.el.scrollTop = keep;
    // Which selection these buttons act on (tests wait for it after selecting by hand).
    this.el.dataset.selection = view.selection.units.join(",");
  }

  /** The screen size the letters were placed at (placeKeys); "" to place them again. */
  private keysAt = "";

  /**
   * 快捷鍵 (R26 02 B): each button's letter by the cell it is drawn in (Q W E R the first row…), but for the soldiers'
   * row and 更多's, which name theirs (soldierRow). Again when the screen's size changes; until drawn, each update.
   */
  private placeKeys(): void {
    const size = `${innerWidth}x${innerHeight}`;
    if (this.keysAt === size) return;
    if (placeCellKeys(this.el, (b) => b.dataset.nokey !== undefined)) this.keysAt = size;
  }

  /**
   * Key `key` pressed (R26 02 B): its button, as a click would; 更多's row while it is shut too (ceo 2026-11-20: when
   * the button is one a click could press once it is open, 更多 there to be clicked). False: none pressed.
   */
  pressKey(key: string, blocked: () => void): boolean {
    const b = [...this.el.querySelectorAll<HTMLButtonElement>("button[data-hotkey]")].find((e) => e.dataset.hotkey === key) ?? null;
    if (b === null || b.disabled) return false;
    if (this.morePop?.contains(b) === true && !this.moreOpen) return this.moreBtn !== null && pressByKey(b, this.moreBtn, blocked);
    return reachable(b) && pressByKey(b, b, blocked);
  }

  /** Esc's second step (R26 02): 更多 shut, or 建造's page back to the first; true when one was. */
  shutOne(): boolean {
    if (this.moreOpen && this.morePop !== null) {
      this.openMore(false);
      return true;
    }
    if (this.page === "build") {
      this.setPage("main");
      return true;
    }
    return false;
  }

  private keyFor(view: GameView): string {
    const sel = view.selection;
    const u = view.curr?.snap.units;
    if (sel.units.length > 0 && u !== undefined) {
      const stances = sel.units.map((id) => {
        const o = view.unitRow(id);
        const flags = o < 0 ? 0 : u[o + U.flags];
        return o < 0 ? "" : `${u[o + U.type]}${orderState(view, id)}${(flags & UnitFlag.Autocast) !== 0 ? "a" : ""}${(flags & UnitFlag.Loose) !== 0 ? "l" : ""}${u[o + U.order] === Order.Wall ? "w" : ""}`;
      });
      // 駐軍 shows once we hold a town.
      return `u:${[...new Set(stances)].sort().join(",")}:${this.host.holdsTown() ? "t" : ""}`;
    }
    if (sel.building !== null) {
      const o = view.buildingRow(sel.building);
      const b = view.curr?.snap.buildings;
      // 自動訓練 (D-098): the screen's pause, and the main city's villagers'.
      const auto = this.host.autoPaused(sel.building) ? 1 : 0;
      const villagers = this.host.villagersPaused() ? 1 : 0;
      const house = this.host.autoHouseOn() ? 1 : 0;
      return o < 0 || b === undefined ? "none" : `b:${sel.building}:${b[o + B.type]}:${b[o + B.progress] >= 1000 ? 1 : 0}:${auto}:${villagers}:${house}:${this.host.reserveRaised() ? "r" : ""}`;
    }
    return "none";
  }

  private build(view: GameView): void {
    const sel = view.selection;
    const mode = this.host.mode();
    // The 建造 page opens from farmers, from nothing selected or from the main city (D-024).
    if (this.page === "build") return this.buildMenu(view);
    if (sel.units.length > 0) {
      const types = new Set(sel.units.map((id) => view.unitType(id)));
      const soldiers = sel.units.filter((id) => isSoldier(view.unitType(id)));
      // R24-03 (D-150, 正式介面): soldiers only, one row of four, the rest in 更多; with villagers, as before.
      if (this.formal && !types.has(UnitType.Farmer) && soldiers.length === sel.units.length && orderCounts(view, sel.units) !== null) return this.soldierRow(view, soldiers);
      this.moreOpen = false;
      // 攻擊／移動／堅守 (D-050; D-094 renamed 進攻、撤退), then 停止, in the first row; the one all
      // the soldiers are in is lit. 攻擊 and 移動 both ask where to (D-059). 取消即堅守 (D-054):
      // while they attack or move, or while the spot is being picked, the same button reads 取消
      // and stops them where they are, holding.
      const counts = orderCounts(view, sel.units);
      const advancing = mode === "advance" || (mode === "normal" && allIn(view, sel.units, "advance"));
      const retreating = mode === "retreat" || (mode === "normal" && allIn(view, sel.units, "retreat"));
      if (counts !== null) {
        // 攻擊紅、移動藍 (D-080); 堅守 stays as it was.
        const advance = this.look(
          advancing
            ? button(this.el, "取消攻擊", "停下堅守", () => this.host.cancelToHold(), ORDER_TONE.advance)
            : button(this.el, "攻擊", "地面或敵人", () => this.host.setMode("advance"), ORDER_TONE.advance),
          "attack",
          "red",
        );
        if (advancing) advance.classList.add("active");
        else tipOn(advance, [orderTip(this.orderWords.advance)]);
      }
      const retreat = this.look(
        retreating
          ? button(this.el, "取消移動", "停下堅守", () => this.host.cancelToHold(), ORDER_TONE.retreat)
          : button(this.el, "移動", "點地面", () => this.host.retreat(), ORDER_TONE.retreat),
        "retreat",
        "blue",
      );
      if (retreating) retreat.classList.add("active");
      else tipOn(retreat, [orderTip(this.orderWords.retreat)]);
      if (counts !== null) {
        const hold = button(this.el, "堅守", "原地不動", () => {
          this.host.command({ c: "stop", u: soldiers });
          this.host.command({ c: "stance", u: soldiers, stance: Stance.Hold });
          this.host.notify(ORDER_TEXT.hold);
        });
        this.look(hold, "hold", "gold");
        tipOn(hold, [orderTip(this.orderWords.hold)]);
        if (mode === "normal" && allIn(view, sel.units, "hold")) hold.classList.add("active");
      }
      this.look(button(this.el, "停止", "", () => this.host.command({ c: "stop", u: sel.units }), "secondary"), "stop");
      // A tap re-forms the troops where they stand (D-028): no march order needed.
      const formation = formationOf(view, sel.units);
      if (formation !== null) {
        const loose = formation !== true;
        const now = formation === "mixed" ? "混合" : formation ? "散開" : "密集";
        const to = `${formation === "mixed" ? "全部" : ""}改成${loose ? "散開" : "密集"}`;
        tipOn(
          this.look(
            button(this.el, `隊形：${now}`, `按一下${to}`, () => {
              this.host.command({ c: "formation", u: soldiers, loose });
              this.host.notify(`已${to}。${FORMATION_TEXT[loose ? "loose" : "close"][0]}`);
            }, "wide"),
            "formation",
          ),
          FORMATION_TEXT[loose ? "loose" : "close"],
        );
      }
      // 整理隊形 (D-095, the user: 「常常跑一跑法師就跑到前排」): the soldiers re-form where they
      // are, spearmen in front, mages behind, facing the nearest enemy seen (game.ts reform()).
      if (soldiers.length > 1) this.look(button(this.el, "整理隊形", "槍兵在前", () => this.host.reform(), "secondary"), "reform");
      if (types.has(UnitType.Farmer)) this.look(button(this.el, "建造", "", () => this.setPage("build")), "build", "pri");
      // No 晶砲 or 自動施放 (D-095: 「晶泡的按鈕可以拿掉了」): mages always fire on their own.
      // 進駐 (D-124, D-125): 駐軍, 躲進去 and 駐守 as one: then a tap on one of ours, which says who goes in (game/enter.ts).
      if (soldiers.length > 0 && enterOn(view.rules)) {
        const picking = mode === "enter";
        const enter = this.look(
          picking ? button(this.el, "取消", "進駐", () => this.host.setMode("normal"), "secondary") : button(this.el, "進駐", "點建築", () => this.host.setMode("enter"), "secondary"),
          // A gate with the way in (ceo 2026-11-06: not 建造's house; ui's own icon later).
          "enter",
        );
        if (picking) enter.classList.add("active");
        else tipOn(enter, [orderTip(FORMAL_ORDER_TEXT.enter)]);
      }
      return;
    }
    this.moreOpen = false;
    if (sel.building !== null) {
      const o = view.buildingRow(sel.building);
      const b = view.curr?.snap.buildings;
      if (o < 0 || b === undefined || b[o + B.owner] !== view.me) return;
      const type = b[o + B.type];
      const info = view.rules.buildings[type];
      const done = b[o + B.progress] >= 1000;
      const id = sel.building;
      if (done && info !== undefined) {
        for (const unit of info.trains) {
          const u = view.rules.units[unit];
          // 剋／怕 under the cost (D-097), the button two columns wide for it.
          const counters = isSoldier(unit) ? counterShort(view.rules, unit, true) : "";
          const train = this.look(button(this.el, `訓練${UNIT_NAME[unit] ?? ""}`, u === undefined ? "" : costText(u.cost), () => this.host.command({ c: "train", building: id, type: unit, n: 1 }), counters === "" ? "" : "wide"), "build", "pri");
          if (counters !== "") el("span", train, "sub counter-sub", counters);
          tipOn(train, [counters, unitTip(unit)], u === undefined ? "" : costText(u.cost));
        }
        if (info.trains.length > 0) {
          // 正式介面 (R6-18 INV-97): 取消 over 集結點, five words do not fit across 56 pt.
          const cancelWords: [string, string] = this.formal ? ["取消", "集結點"] : ["取消集結點", ""];
          const rally = this.look(button(this.el, mode === "rally" ? cancelWords[0] : "集結點", mode === "rally" ? cancelWords[1] : "", () => this.host.setMode(mode === "rally" ? "normal" : "rally"), "secondary"), "rally");
          if (mode === "rally") rally.classList.add("active");
        }
        if (type === BuildingType.MainCity) {
          button(this.el, "經濟分配", "", () => this.host.openEconomy(), "secondary");
          // 預留 (D-054): what 自動訓練 leaves for building.
          // While 治理 waits for its cost (ceo 2026-10-21), the reserve is raised: the button says so.
          button(this.el, "預留", this.host.reserveRaised() ? "暫時提高" : "自動訓練", () => this.host.openReserve(), "secondary");
          this.look(button(this.el, "建造", "", () => this.setPage("build")), "build", "pri");
        }
      }
      // 自動訓練 (D-054): on by default for the player; a tap pauses or resumes this building
      // (it can be set before the building is finished, too).
      // D-098: the screen's own pause (kept in the save), no order to the simulation; for the main
      // city, its villagers (訓練村民 up to the target).
      if (autoTrainBuildings(view.rules).includes(type) || type === BuildingType.MainCity) {
        const city = type === BuildingType.MainCity;
        const on = city ? !this.host.villagersPaused() : !this.host.autoPaused(id);
        const auto = button(this.el, city ? "自動村民" : "自動訓練", on ? "目前：開" : "目前：暫停", () => (city ? this.host.toggleVillagers() : this.host.toggleAutoPaused(id)), "secondary");
        if (on) auto.classList.add("active");
        // 自動蓋民居 (2026-10-25): beside it, kept in the save; two columns wide for its name on one line.
        if (city) {
          const houseOn = this.host.autoHouseOn();
          const house = button(this.el, "自動蓋民居", houseOn ? "目前：開" : "目前：關", () => this.host.toggleAutoHouse(), "secondary wide");
          if (houseOn) house.classList.add("active");
        }
      }
      return;
    }
    // Nothing selected (or only looking at a resource, a town or someone else's building):
    // 建造 still works, and the simulation sends the nearest farmers (D-024).
    this.look(button(this.el, "建造", "", () => this.setPage("build")), "build", "pri");
  }

  /**
   * R24-03 (D-150, ui's board R24-03-常駐按鈕): 攻擊, 移動, 進駐 and 更多 in one row (the most used: 攻擊
   * 6,832 times in 154 games, 移動 10,633, 進駐 about 2,079); 更多 opens 隊形, 堅守, 整理隊形 and 停止
   * over it, in the order used (隊形 187, 堅守 87, 整理隊形 34, 停止 10).
   */
  private soldierRow(view: GameView, soldiers: number[]): void {
    const sel = view.selection;
    const mode = this.host.mode();
    const advancing = mode === "advance" || (mode === "normal" && allIn(view, sel.units, "advance"));
    const retreating = mode === "retreat" || (mode === "normal" && allIn(view, sel.units, "retreat"));
    const advance = this.look(
      advancing
        ? button(this.el, "取消攻擊", "停下堅守", () => this.host.cancelToHold(), ORDER_TONE.advance)
        : button(this.el, "攻擊", "地面或敵人", () => this.host.setMode("advance"), ORDER_TONE.advance),
      "attack",
      "red",
    );
    if (advancing) advance.classList.add("active");
    else tipOn(advance, [orderTip(this.orderWords.advance)]);
    // 快捷鍵 (R26 02 B): Q W E R, each its own whatever is left out (no 進駐: E does nothing, 更多 stays R).
    keyOn(advance, "Q", true);
    const retreat = this.look(
      retreating
        ? button(this.el, "取消移動", "停下堅守", () => this.host.cancelToHold(), ORDER_TONE.retreat)
        : button(this.el, "移動", "點地面", () => this.host.retreat(), ORDER_TONE.retreat),
      "retreat",
      "blue",
    );
    if (retreating) retreat.classList.add("active");
    else tipOn(retreat, [orderTip(this.orderWords.retreat)]);
    keyOn(retreat, "W", true);
    if (enterOn(view.rules)) {
      const picking = mode === "enter";
      const enter = this.look(
        picking ? button(this.el, "取消", "進駐", () => this.host.setMode("normal"), "secondary") : button(this.el, "進駐", "點建築", () => this.host.setMode("enter"), "secondary"),
        "enter",
      );
      if (picking) enter.classList.add("active");
      else tipOn(enter, [orderTip(FORMAL_ORDER_TEXT.enter)]);
      keyOn(enter, "E", true);
    }
    const holding = mode === "normal" && allIn(view, sel.units, "hold");
    this.moreBtn = this.look(button(this.el, "更多", "隊形等", () => this.openMore(!this.moreOpen), "secondary more-btn"), "more");
    keyOn(this.moreBtn, "R", true);
    const pop = el("div", this.el, "cmds-more panel");
    this.morePop = pop;
    pop.setAttribute("role", "group");
    pop.setAttribute("aria-label", "更多指令");
    this.openMore(this.moreOpen);
    const shut = (act: () => void) => () => {
      this.openMore(false);
      act();
    };
    // A tap re-forms the troops where they stand (D-028): 隊形 as narrow as the others, now → after.
    const formation = formationOf(view, sel.units);
    if (formation !== null) {
      const loose = formation !== true;
      const now = formation === "mixed" ? "混合" : formation ? "散開" : "密集";
      const to = `${formation === "mixed" ? "全部" : ""}改成${loose ? "散開" : "密集"}`;
      const f = this.look(
        button(pop, "隊形", `${now}→${loose ? "散開" : "密集"}`, shut(() => {
          this.host.command({ c: "formation", u: soldiers, loose });
          this.host.notify(`已${to}。${FORMATION_TEXT[loose ? "loose" : "close"][0]}`);
        })),
        "formation",
      );
      f.setAttribute("aria-label", `隊形：${now}，按一下${to}`);
      tipOn(f, FORMATION_TEXT[loose ? "loose" : "close"]);
      keyOn(f, "A", true);
    }
    const hold = this.look(
      button(pop, "堅守", "原地不動", shut(() => {
        this.host.command({ c: "stop", u: soldiers });
        this.host.command({ c: "stance", u: soldiers, stance: Stance.Hold });
        this.host.notify(ORDER_TEXT.hold);
      })),
      "hold",
      "gold",
    );
    if (holding) hold.classList.add("active");
    tipOn(hold, [orderTip(this.orderWords.hold)]);
    keyOn(hold, "S", true);
    if (soldiers.length > 1) keyOn(this.look(button(pop, "整理隊形", "槍兵在前", shut(() => this.host.reform()), "secondary"), "reform"), "D", true);
    keyOn(this.look(button(pop, "停止", "", shut(() => this.host.command({ c: "stop", u: sel.units })), "secondary"), "stop"), "F", true);
  }

  private buildMenu(view: GameView): void {
    const owned = view.ownFinishedTypes();
    // 正式介面 (R14-04): more than 12 (砲坊 and 市場 with them) in five columns.
    const shown = BUILDABLE.filter((type) => view.rules.buildings[type] !== undefined && buildable(view.rules, type)).length;
    this.el.classList.toggle("cols5", this.formal && shown + 1 > 12);
    // 正式介面: its rows kept low (r6.css .build-page), so that it stays under 全軍.
    this.el.classList.add("build-page");
    for (const type of BUILDABLE) {
      const info = view.rules.buildings[type];
      if (info === undefined || !buildable(view.rules, type)) continue;
      // Round 7's `requires`: greyed out, saying what to build first.
      const missing = missingFor(view.rules, type, owned);
      const b = this.look(
        // 正式介面 (ui 2026-11-07, R6-18 INV-100): 要先蓋 a line, the building another; a cost a resource a line.
        button(this.el, BUILDING_NAME[type] ?? "", missing.length > 0 ? `要先蓋${this.formal ? "\n" : ""}${missing.map((t) => BUILDING_NAME[t] ?? "").join("、")}` : this.formal ? costText(info.cost).split(" ").join("\n") : costText(info.cost), () => {
          this.page = "main";
          this.host.startPlacement(type);
        }),
        "build",
        "pri",
      );
      b.disabled = missing.length > 0;
      tipOn(b, [buildingTip(view.rules, type), missing.length > 0 ? `要先蓋${missing.map((t) => BUILDING_NAME[t] ?? "").join("、")}` : ""], costText(info.cost));
    }
    // 返回 takes no letter: Esc goes back (R26 02).
    button(this.el, "返回", "", () => this.setPage("main"), "secondary").dataset.nokey = "";
  }

  /** 重設: back to the first page (leaves the 建造 list). */
  reset(): void {
    this.setPage("main");
  }

  /** The screen size the right column was last fitted at (fitBuildPage). */
  private fitSize = "";

  /**
   * 建造's page taller than the room under 全軍 (ceo 2026-11-07: Safari with its tab bar, 932 × 336):
   * the right column (編隊 1–4, 全軍) out of sight while the page is open, kept in its place so that
   * nothing moves, back as soon as the page closes (a building chosen, 返回). Measured, never by
   * device: at 814 × 380 and 932 × 430 the page fits and the column stays.
   */
  private fitBuildPage(): void {
    const right = document.querySelector<HTMLElement>(".side-right");
    if (right === null) return;
    right.classList.remove("make-room");
    this.fitSize = `${innerWidth}x${innerHeight}`;
    if (!this.formal || this.page !== "build") return;
    const page = this.el.getBoundingClientRect();
    const column = right.getBoundingClientRect();
    const across = Math.min(page.right, column.right) - Math.max(page.left, column.left) > 0;
    if (across && page.top < column.bottom) right.classList.add("make-room");
  }

  private setPage(page: "main" | "build"): void {
    this.page = page;
    this.key = "";
    this.subject = "";
    this.update();
  }
}

// --- resource bar -----------------------------------------------------------------------

export class ResourceBar {
  readonly el: HTMLElement;
  private readonly numbers: Record<"food" | "wood" | "gold" | "crystal" | "pop" | "cap" | "training" | "time", HTMLElement> | null;
  private text = "";
  private room = 0;

  /** 正式介面 (ui/formal.ts) on: R6-11's icons and figures; off, the prototype's line of words. */
  private readonly formal: boolean;

  /** R6-11 (INV-19): icons and figures, no words; its name is the whole line in words (resourceLine). */
  constructor(parent: HTMLElement) {
    this.formal = formalUi();
    if (!this.formal) {
      this.el = el("div", parent, "res-bar");
      this.el.setAttribute("aria-label", "資源");
      this.numbers = null;
      return;
    }
    this.el = el("div", parent, "res-bar res panel");
    this.el.setAttribute("role", "status");
    const item = (ic: IconName, cls: string): HTMLElement => {
      const r = el("span", this.el, "r");
      r.appendChild(icon(ic, cls));
      return el("b", r, "");
    };
    const food = item("food", "food");
    const wood = item("wood", "wood");
    const gold = item("gold", "gold");
    const crystal = item("crystal", "crys");
    el("span", this.el, "sep");
    const pop = item("pop", "");
    const popItem = pop.parentElement as HTMLElement;
    const cap = el("small", popItem, "");
    const training = el("small", popItem, "tr");
    const time = item("time", "time");
    this.numbers = { food, wood, gold, crystal, pop, cap, training, time };
  }

  /** `room`: px the bar may take before the top-right buttons; one line, the 訓練中 words, then the clock's icon, left out as it must. */
  update(view: GameView | null, room: number): void {
    const h = view?.header;
    if (view === null || h === null || h === undefined) return;
    const training = view.trainingCount();
    const crystal = hasCrystal(view.rules);
    const lines = resourceLine(h, training, crystal);
    if (lines[0] === this.text && room === this.room) return;
    this.text = lines[0];
    this.room = room;
    const n = this.numbers;
    if (n === null) {
      // The prototype's: one line, shortened as it must.
      for (const line of lines) {
        this.el.textContent = line;
        if (this.el.offsetWidth <= room) break;
      }
      return;
    }
    this.el.setAttribute("aria-label", lines[0]);
    n.food.textContent = String(h[H.food]);
    n.wood.textContent = String(h[H.wood]);
    n.gold.textContent = String(h[H.gold]);
    n.crystal.textContent = String(h[H.crystal]);
    // D-135 (R15-01): no crystal, no icon or figure.
    (n.crystal.parentElement as HTMLElement).hidden = !crystal;
    n.pop.textContent = String(h[H.population] + training);
    n.cap.textContent = `/${h[H.populationCap]}`;
    n.training.textContent = training > 0 ? `訓練中 ${training}` : "";
    n.training.hidden = training === 0;
    n.time.textContent = clock(h[H.tick]);
    this.el.classList.remove("no-training", "no-clock-icon");
    if (this.el.offsetWidth > room) this.el.classList.add("no-training");
    if (this.el.offsetWidth > room) this.el.classList.add("no-clock-icon");
  }
}

