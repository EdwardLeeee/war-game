// DOM pieces drawn over the battlefield by the gestures: the hold cue, the selection box,
// the skill wheel, the prompt bar for map-tap modes, the ✓ / ✗ of building placement and a
// short message line. Temporary prototype interface (GDD §10 draft), not an approved design.

import { tradeRejectText } from "../game/market.ts";
import { type CommandBody, type CommandKind, Reject } from "../sim.ts";
import { formalUi } from "./formal.ts";
import { icon } from "./icons.ts";
import { uiZoom } from "./ui-scale.ts";

/**
 * 進攻紅、撤退藍 (D-080, user 2026-10-09: 「攻擊跟撤退可以做成紅色跟藍色的按鈕，不然有點搞不清楚」):
 * the class every 進攻 and every 撤退 button carries, wherever it is (指令區、輪盤、全軍撤退、退回主城).
 */
export const ORDER_TONE = { advance: "order-advance", retreat: "order-retreat" } as const;
export type OrderTone = keyof typeof ORDER_TONE;

export interface WheelButton {
  id: string;
  label: string;
  tone?: OrderTone;
}

export interface PromptButton {
  label: string;
  /** Wider, primary-coloured button. */
  primary?: boolean;
  tone?: OrderTone;
  onTap: () => void;
}

/** What a rejected command's reason code means, for the message line. */
export const REJECT_TEXT: Record<number, string> = {
  [Reject.NotOwner]: "不是你的單位",
  [Reject.InvalidTarget]: "目標不在了",
  [Reject.CannotAfford]: "資源不夠",
  [Reject.PopulationCap]: "人口已滿（訓練中的也算），先蓋民居",
  [Reject.MageCap]: "法師已達上限",
  [Reject.NoCrystal]: "魔晶不夠一發晶砲",
  [Reject.Cooldown]: "晶砲還在冷卻",
  [Reject.BadPlacement]: "這裡不能蓋",
  [Reject.QueueFull]: "訓練佇列已滿",
  [Reject.NotAvailable]: "現在不能這樣做",
  [Reject.TownNotYours]: "不是你攻下的城鎮",
  [Reject.TownChoiceMade]: "這座城鎮已經選過了",
  [Reject.GameOver]: "這局已經結束",
  [Reject.OutOfRange]: "超出晶砲射程（8 格）",
  [Reject.NoFarmer]: "附近沒有可以派去蓋的村民",
  [Reject.AlreadyPlundered]: "這座城這局已經被搶過，只能治理",
  [Reject.NoRoom]: "建築裡沒有空位了（走在路上的也算）",
  // D-089 (ceo 2026-10-20): the gate, the cell in front of it and the first behind it.
  [Reject.GateLane]: "城門要留給人走，不能蓋",
  // R6-51 (ceo 2026-10-20): fords and bridges.
  [Reject.Crossing]: "橋和淺灘要留給人走，不能蓋",
  // D-101: a trade with no finished market of one's own.
  [Reject.NoMarket]: "沒有蓋好的市場，不能買賣",
};

/**
 * The same reason code means different things for different commands (sim/PROTOCOL.md 3.1
 * and 3.2); these say it plainly for the command that was rejected.
 */
const BY_COMMAND: Partial<Record<number, Partial<Record<CommandKind, string>>>> = {
  [Reject.NotAvailable]: {
    build: "主城和箭樓不能蓋",
    repair: "這裡現在不需要村民（沒有受損，或田已經有人耕）",
    train: "這棟建築還沒蓋好，或不訓練這種兵",
    rally: "這棟建築不能設集結點",
    gather: "只有村民能採集",
    cast: "只有法師能發晶砲",
    autocast: "只有法師能自動施放",
    garrison: "只有遠程兵和法師能躲進去",
    leave: "裡面沒有士兵",
  },
  [Reject.InvalidTarget]: {
    cast: "晶砲的落點不在地圖內",
    town_choice: "這座城鎮現在不能選",
    garrison: "只能躲進自己蓋好的主城或箭樓",
  },
  [Reject.CannotAfford]: {
    town_choice: "治理要先投入金和木，現在不夠",
  },
};

/**
 * Farmers sent to repair the own main city while it is locked (hit in the last 10 s): the
 * order is accepted and they wait beside it, so this only tells the player why nothing happens yet.
 */
export const REPAIR_LOCKED_TEXT = "主城剛被攻擊，暫時不能修理：村民會在旁邊等，10 秒內沒再被打就開始修";

/** What to tell the player when a command comes back rejected. */
export function rejectText(reason: number, cmd: CommandBody | undefined): string {
  // 市場 (D-101): what was bought or sold, and why not.
  if (cmd?.c === "trade") return tradeRejectText(reason, cmd) ?? REJECT_TEXT[reason] ?? "指令沒有執行";
  const specific = cmd === undefined ? undefined : BY_COMMAND[reason]?.[cmd.c];
  return specific ?? REJECT_TEXT[reason] ?? "指令沒有執行";
}

const WHEEL_RADIUS = 72;
const WHEEL_BUTTON = 60;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent: HTMLElement): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  parent.appendChild(e);
  return e;
}

/** A message strip's look: an alarm (red, the default), an order taken (`ok`: a check), or `info`. */
export type ToastKind = "ok" | "info";

export class Overlays {
  private readonly root: HTMLElement;
  private readonly cue: HTMLElement;
  private readonly marquee: HTMLElement;
  private readonly wheelBackdrop: HTMLElement;
  private readonly wheel: HTMLElement;
  private readonly prompt: HTMLElement;
  private readonly promptText: HTMLElement;
  private readonly promptWarn: HTMLElement;
  private readonly promptButtons: HTMLElement;
  private readonly place: HTMLElement;
  private readonly placeOk: HTMLButtonElement;
  /** 旋轉 (R27 3.2): left of ✓ while an outpost that turns is placed; R with a mouse. */
  private readonly placeRotate: HTMLButtonElement;
  /** Under the preview (R27 3.3): 自動 and why, or 轉過. */
  private readonly placeFacing: HTMLElement;
  private readonly placeCancel: HTMLButtonElement;
  private readonly toastBox: HTMLElement;
  private readonly toastText: HTMLElement;
  private toastTimer = 0;
  private promptTimer = 0;
  wheelItems: string[] | null = null;

  constructor(root: HTMLElement) {
    this.root = root;
    this.cue = el("div", "press-cue", root);
    this.marquee = el("div", "marquee", root);
    this.wheelBackdrop = el("div", "wheel-backdrop", root);
    this.wheel = el("div", "wheel", root);
    this.wheel.setAttribute("role", "menu");
    // 正式介面 (R6-19 INV-107 to INV-115): the prompt strip a panel, its buttons and ✓ ✗ the interface's.
    const formal = formalUi();
    this.prompt = el("div", formal ? "prompt panel" : "prompt", root);
    const body = el("span", "prompt-body", this.prompt);
    this.promptText = el("span", "prompt-text", body);
    this.promptWarn = el("span", "prompt-warn", body);
    this.promptWarn.hidden = true;
    this.promptButtons = el("span", "prompt-buttons", this.prompt);
    this.place = el("div", "place-confirm", root);
    this.placeRotate = el("button", formal ? "place-rotate b sec" : "place-rotate", this.place);
    this.placeRotate.type = "button";
    this.placeRotate.setAttribute("aria-label", "旋轉");
    this.placeRotate.append(icon("rotate"));
    el("span", "place-rotate-label", this.placeRotate).textContent = "旋轉";
    this.placeRotate.dataset.hotkey = "R";
    this.placeRotate.dataset.hotkeyFixed = "";
    this.placeRotate.hidden = true;
    this.placeOk = el("button", formal ? "place-ok b" : "place-ok", this.place);
    this.placeOk.type = "button";
    this.placeOk.textContent = "✓";
    this.placeOk.setAttribute("aria-label", "確定蓋在這裡");
    this.placeCancel = el("button", formal ? "place-cancel b" : "place-cancel", this.place);
    this.placeCancel.type = "button";
    this.placeCancel.textContent = "✗";
    this.placeCancel.setAttribute("aria-label", "取消放建築");
    this.placeFacing = el("div", "place-facing", root);
    this.placeFacing.setAttribute("aria-hidden", "true");
    this.toastBox = el("div", "toast", root);
    this.toastBox.setAttribute("role", "status");
    // An order taken (R6-31): a green check before the words (style.css shows it on .toast-ok only).
    const check = el("span", "toast-check", this.toastBox);
    check.setAttribute("aria-hidden", "true");
    check.innerHTML = '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
    this.toastText = el("span", "toast-text", this.toastBox);
    for (const e of [this.cue, this.marquee, this.wheelBackdrop, this.wheel, this.prompt, this.place, this.placeFacing, this.toastBox]) e.hidden = true;
  }

  showCue(x: number, y: number, on: boolean): void {
    this.cue.hidden = !on;
    if (!on) return;
    // Screen points (the battlefield's); the interface's own lengths are those ÷ its zoom (R26-01, ui-scale.ts).
    const z = uiZoom();
    this.cue.style.left = `${x / z}px`;
    this.cue.style.top = `${y / z}px`;
    // Restart the closing animation.
    this.cue.classList.remove("run");
    void this.cue.offsetWidth;
    this.cue.classList.add("run");
  }

  showBox(x0: number, y0: number, x1: number, y1: number): void {
    const s = this.marquee.style;
    const z = uiZoom();
    this.marquee.hidden = false;
    s.left = `${Math.min(x0, x1) / z}px`;
    s.top = `${Math.min(y0, y1) / z}px`;
    s.width = `${Math.abs(x1 - x0) / z}px`;
    s.height = `${Math.abs(y1 - y0) / z}px`;
  }

  hideBox(): void {
    this.marquee.hidden = true;
  }

  /** Buttons on an arc above the finger, kept on screen; a tap anywhere else closes it. */
  openWheel(sx: number, sy: number, buttons: WheelButton[], onPick: (id: string) => void): void {
    this.closeWheel();
    // The finger's screen point in the interface's own lengths (R26-01).
    const x = sx / uiZoom();
    const y = sy / uiZoom();
    this.wheelItems = buttons.map((b) => b.id);
    const w = this.root.clientWidth;
    const h = this.root.clientHeight;
    // 60° apart from three buttons on (72 pt out, 60 pt wide: 12 pt between neighbours); four make a half circle.
    const span = buttons.length === 2 ? 90 : (buttons.length - 1) * 60;
    buttons.forEach((b, i) => {
      const deg = -90 - span / 2 + (buttons.length === 1 ? span / 2 : (span * i) / (buttons.length - 1));
      const rad = (deg * Math.PI) / 180;
      const bx = Math.min(Math.max(x + WHEEL_RADIUS * Math.cos(rad), WHEEL_BUTTON / 2 + 8), w - WHEEL_BUTTON / 2 - 8);
      const by = Math.min(Math.max(y + WHEEL_RADIUS * Math.sin(rad), WHEEL_BUTTON / 2 + 8), h - WHEEL_BUTTON / 2 - 8);
      // 正式介面 (R6-19 INV-103): round buttons of the interface, 攻擊 red, 移動 blue, 堅守 gold.
      const tone = formalUi() ? ` b wheelb ${b.tone === "advance" ? "red" : b.tone === "retreat" ? "blue" : b.id === "hold" ? "gold" : ""}` : "";
      const btn = el("button", `${b.tone === undefined ? "wheel-item" : `wheel-item ${ORDER_TONE[b.tone]}`}${tone}`.trim(), this.wheel);
      btn.type = "button";
      btn.setAttribute("role", "menuitem");
      btn.dataset.item = b.id;
      btn.textContent = b.label;
      btn.style.left = `${bx - WHEEL_BUTTON / 2}px`;
      btn.style.top = `${by - WHEEL_BUTTON / 2}px`;
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.closeWheel();
        onPick(b.id);
      });
    });
    this.wheel.hidden = false;
    this.wheelBackdrop.hidden = false;
    this.wheelBackdrop.onpointerdown = (e) => {
      e.preventDefault();
      this.closeWheel();
    };
  }

  closeWheel(): void {
    this.wheel.replaceChildren();
    this.wheel.hidden = true;
    this.wheelBackdrop.hidden = true;
    this.wheelItems = null;
  }

  /** The prompt strip; with `hideAfterMs` it goes away by itself (a new prompt or hidePrompt cancels that). */
  showPrompt(text: string, buttons: PromptButton[], hideAfterMs = 0): void {
    window.clearTimeout(this.promptTimer);
    if (hideAfterMs > 0) this.promptTimer = window.setTimeout(() => this.hidePrompt(), hideAfterMs);
    this.promptText.textContent = text;
    this.promptWarning(null);
    this.promptButtons.replaceChildren();
    for (const b of buttons) {
      // 正式介面: 攻擊 red, 回主城 blue with the home (INV-108), 取消 wood.
      const look = !formalUi() ? "" : ` b${b.tone === "advance" ? " red" : b.tone === "retreat" ? " blue" : b.primary === true ? " pri" : ""}`;
      const btn = el("button", `${b.primary === true ? "primary" : "secondary"}${b.tone === undefined ? "" : ` ${ORDER_TONE[b.tone]}`}${look}`, this.promptButtons);
      btn.type = "button";
      btn.textContent = b.label;
      if (look !== "" && b.tone === "retreat") btn.prepend(icon("home"));
      btn.addEventListener("click", b.onTap);
    }
    this.prompt.hidden = false;
  }

  /** A warning line under the prompt's text (放建築: 離民兵太近); null takes it away, and so does the next prompt. */
  promptWarning(text: string | null): void {
    // Called as the preview moves: write only when it changes.
    if (text === null ? this.promptWarn.hidden : !this.promptWarn.hidden && this.promptWarn.textContent === text) return;
    this.promptWarn.textContent = text ?? "";
    this.promptWarn.hidden = text === null;
  }

  hidePrompt(): void {
    window.clearTimeout(this.promptTimer);
    this.prompt.hidden = true;
  }

  /**
   * ✓ and ✗ next to the preview's screen rectangle: right of it, else left, below or above,
   * whichever stays on screen without covering an interface panel (`avoid`, screen rects).
   */
  showPlace(
    rect: { x: number; y: number; w: number; h: number },
    okEnabled: boolean,
    onOk: () => void,
    onCancel: () => void,
    avoid: DOMRect[] = [],
    onRotate: (() => void) | null = null,
  ): void {
    const W = this.root.clientWidth;
    const H = this.root.clientHeight;
    // The preview and the panels are screen rectangles; ✓ ✗ are placed in the interface's own lengths (R26-01).
    const z = uiZoom();
    rect = { x: rect.x / z, y: rect.y / z, w: rect.w / z, h: rect.h / z };
    avoid = avoid.map((a) => new DOMRect(a.left / z, a.top / z, a.width / z, a.height / z));
    // 旋轉 left of ✓ (R27 3.2): one more 52 + 8 (✓ and ✗ one place right, the box's left edge where it was).
    const bw = onRotate === null ? 112 : 172;
    const bh = 52;
    // Inside the safe area too (the iPhone's notch and home bar; ui 2026-11-15: ✓ and ✗ reached 10 under it).
    const safe = this.safeInsets();
    const cx = rect.x + rect.w / 2;
    const cy = rect.y + rect.h / 2;
    const candidates = [
      { x: rect.x + rect.w + 10, y: cy - bh / 2 },
      { x: rect.x - 10 - bw, y: cy - bh / 2 },
      { x: cx - bw / 2, y: rect.y + rect.h + 10 },
      { x: cx - bw / 2, y: rect.y - 10 - bh },
    ];
    const clear = (p: { x: number; y: number }) =>
      p.x >= 8 + safe.left && p.y >= 8 + safe.top && p.x + bw <= W - 8 - safe.right && p.y + bh <= H - 8 - safe.bottom &&
      avoid.every((a) => p.x + bw <= a.left || p.x >= a.right || p.y + bh <= a.top || p.y >= a.bottom);
    const spot = candidates.find(clear) ?? { x: W / 2 - bw / 2, y: H / 2 - bh / 2 };
    this.place.style.left = `${spot.x}px`;
    this.place.style.top = `${spot.y}px`;
    this.placeOk.disabled = !okEnabled;
    this.placeOk.onclick = onOk;
    this.placeCancel.onclick = onCancel;
    this.placeRotate.hidden = onRotate === null;
    this.placeRotate.onclick = onRotate;
    this.place.classList.toggle("turns", onRotate !== null);
    this.place.hidden = false;
  }

  hidePlace(): void {
    this.place.hidden = true;
  }

  /**
   * The outpost's way under its preview (R27 3.3): 自動 and why, or 轉過; its top 4 px over the footprint's lowest corner
   * (`x`, `y`: screen points, the battlefield's), centred on it; null: none.
   */
  showFacing(at: { x: number; y: number } | null, auto: boolean, why: string): void {
    if (at === null) {
      this.placeFacing.hidden = true;
      return;
    }
    const z = uiZoom();
    this.placeFacing.style.left = `${at.x / z}px`;
    this.placeFacing.style.top = `${at.y / z - 4}px`;
    this.placeFacing.classList.toggle("turned", !auto);
    const key = `${auto ? "1" : "0"}${why}`;
    if (this.placeFacing.dataset.key !== key) {
      this.placeFacing.dataset.key = key;
      this.placeFacing.replaceChildren();
      el("b", "", this.placeFacing).textContent = auto ? "自動" : "轉過";
      el("span", "why", this.placeFacing).textContent = why;
    }
    this.placeFacing.hidden = false;
  }

  /** The screen's safe-area insets in px (style.css --safe-*: env() on the phone), read from a box padded by them. */
  private safeProbe: HTMLElement | null = null;
  private safeInsets(): { top: number; right: number; bottom: number; left: number } {
    if (this.safeProbe === null) {
      const p = document.createElement("div");
      p.setAttribute("aria-hidden", "true");
      p.style.cssText = "position:fixed;inset:0;visibility:hidden;pointer-events:none;padding:var(--safe-t) var(--safe-r) var(--safe-b) var(--safe-l);box-sizing:border-box";
      this.root.appendChild(p);
      this.safeProbe = p;
    }
    const s = getComputedStyle(this.safeProbe);
    return { top: parseFloat(s.paddingTop) || 0, right: parseFloat(s.paddingRight) || 0, bottom: parseFloat(s.paddingBottom) || 0, left: parseFloat(s.paddingLeft) || 0 };
  }

  /**
   * The message strip (one at a time: a new one replaces the old, 2.2 s, R6-25-08). Red is an
   * alarm; `ok`, an order taken, is dark with a green check; `info` is dark (R6-31).
   */
  toast(text: string, kind?: ToastKind): void {
    this.toastText.textContent = text;
    this.toastBox.classList.toggle("toast-ok", kind === "ok");
    this.toastBox.classList.toggle("toast-info", kind === "info");
    this.toastBox.hidden = false;
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastBox.hidden = true;
    }, 2200);
  }

  /** Takes this message off the strip now, if it is still the one showing (a newer one stays). */
  clearToast(text: string): void {
    if (this.toastBox.hidden || this.toastText.textContent !== text) return;
    window.clearTimeout(this.toastTimer);
    this.toastBox.hidden = true;
  }
}
