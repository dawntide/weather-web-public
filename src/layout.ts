// 카드 순서·숨기기. 설정은 이 기기 localStorage(wx.layout)에만 둔다.
// 카드는 <div class="slot" data-card> 로 감싸서, 바꿀 때 다시 그리지 않고 DOM만 옮긴다(레이더 지도가 살아 있게).
import { esc } from "./html";

export const CARDS = {
  now: "지금",
  life: "생활",
  hourly: "시간별",
  radar: "강수 레이더",
  daily: "10일 예보",
  sources: "예보 비교",
  trend: "평년 대비",
  range: "먼 날짜",
} as const;
export type CardKey = keyof typeof CARDS;
const DEFAULT_ORDER = Object.keys(CARDS) as CardKey[];

export interface Layout {
  order: CardKey[];
  hidden: CardKey[];
}

const KEY = "wx.layout";
type KV = Pick<Storage, "getItem" | "setItem">;

function defaultStore(): KV | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

const isCard = (k: unknown): k is CardKey => typeof k === "string" && Object.hasOwn(CARDS, k);

/** 저장본을 정리한다. 모르는 카드는 버리고, 나중에 생긴 카드는 기본 순서상 바로 앞 카드 뒤에 끼운다. */
export function normalize(raw: unknown): Layout {
  const r = (raw ?? {}) as Partial<Record<keyof Layout, unknown>>;
  const order = [...new Set(Array.isArray(r.order) ? r.order.filter(isCard) : [])];
  DEFAULT_ORDER.forEach((k, i) => {
    if (order.includes(k)) return;
    const prev = DEFAULT_ORDER.slice(0, i).findLast((p) => order.includes(p));
    order.splice(prev ? order.indexOf(prev) + 1 : 0, 0, k);
  });
  const hidden = [...new Set(Array.isArray(r.hidden) ? r.hidden.filter(isCard) : [])];
  return { order, hidden };
}

export function loadLayout(store = defaultStore()): Layout {
  try {
    return normalize(JSON.parse(store?.getItem(KEY) ?? "null"));
  } catch {
    return normalize(null);
  }
}

export function saveLayout(l: Layout, store = defaultStore()) {
  try {
    store?.setItem(KEY, JSON.stringify(l));
  } catch {
    // 저장 못 해도 이번 화면에는 적용된다
  }
}

/** 카드 하나를 위(-1)·아래(+1)로 한 칸 */
export function move(l: Layout, key: CardKey, dir: -1 | 1): Layout {
  const order = [...l.order];
  const i = order.indexOf(key);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= order.length) return l;
  [order[i], order[j]] = [order[j], order[i]];
  return { ...l, order };
}

export function toggle(l: Layout, key: CardKey, visible: boolean): Layout {
  const hidden = l.hidden.filter((k) => k !== key);
  return { ...l, hidden: visible ? hidden : [...hidden, key] };
}

/** 카드 HTML을 설정 순서로 감싸 늘어놓는다 */
export function arrange(l: Layout, html: Record<CardKey, string>): string {
  return l.order
    .map((k) => `<div class="slot" data-card="${k}"${l.hidden.includes(k) ? " hidden" : ""}>${html[k]}</div>`)
    .join("");
}

/** 이미 그린 화면에 설정을 반영한다. 카드 묶음은 출처 footer 바로 앞에 있다. */
export function applyLayout(root: HTMLElement, l: Layout) {
  const end = root.querySelector(":scope > footer");
  if (!end) return;
  for (const k of l.order) {
    const s = root.querySelector<HTMLElement>(`:scope > .slot[data-card="${k}"]`);
    if (!s) continue;
    s.hidden = l.hidden.includes(k);
    root.insertBefore(s, end);
  }
}

/** 편집 시트. 바꿀 때마다 onChange로 바로 반영한다. */
export function openLayoutSheet(initial: Layout, onChange: (l: Layout) => void) {
  let l = initial;
  const dialog = document.createElement("dialog");
  dialog.className = "sheet layout-sheet";
  dialog.setAttribute("aria-label", "카드 순서·숨기기");
  document.body.append(dialog);

  /** 다시 그린 뒤에도 방금 누른 버튼에 포커스를 둔다(끝에 닿아 꺼졌으면 반대쪽 버튼) */
  const render = (focus?: string) => {
    const last = l.order.length - 1;
    const row = (k: CardKey, i: number) => {
      const on = !l.hidden.includes(k);
      const name = esc(CARDS[k]);
      return `<li class="${on ? "" : "off"}">
        <label class="lay-show"><input type="checkbox" data-show="${k}"${on ? " checked" : ""}><span>${name}</span></label>
        <button class="lay-move" data-up="${k}" aria-label="${name} 위로"${i === 0 ? " disabled" : ""}>↑</button>
        <button class="lay-move" data-down="${k}" aria-label="${name} 아래로"${i === last ? " disabled" : ""}>↓</button>
      </li>`;
    };
    dialog.innerHTML = `
      <div class="sheet-head"><h2>카드 순서·숨기기</h2><button class="close" data-close aria-label="닫기">✕</button></div>
      <p class="muted lay-hint">체크를 끄면 숨겨요. 특보·비 소식 배너는 항상 맨 위에 나와요.</p>
      <ul class="lay-list">${l.order.map(row).join("")}</ul>
      <button class="lay-reset" data-reset>기본 순서로</button>`;
    if (focus) {
      const el = dialog.querySelector<HTMLButtonElement>(focus);
      (el && !el.disabled ? el : dialog.querySelector<HTMLElement>(focus.replace(/data-(up|down)/, (_, d) => `data-${d === "up" ? "down" : "up"}`)))?.focus();
    }
  };

  const set = (next: Layout, focus?: string) => {
    l = next;
    onChange(l);
    render(focus);
  };

  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) return dialog.close();
    const t = (e.target as HTMLElement).closest("button");
    if (!t) return;
    if (t.hasAttribute("data-close")) return dialog.close();
    if (t.hasAttribute("data-reset")) return set(normalize(null), "[data-reset]");
    const up = t.dataset.up as CardKey | undefined;
    const down = t.dataset.down as CardKey | undefined;
    if (up) return set(move(l, up, -1), `[data-up="${up}"]`);
    if (down) return set(move(l, down, 1), `[data-down="${down}"]`);
  });

  dialog.addEventListener("change", (e) => {
    const k = (e.target as HTMLInputElement).dataset.show as CardKey | undefined;
    if (k) set(toggle(l, k, (e.target as HTMLInputElement).checked), `[data-show="${k}"]`);
  });

  dialog.addEventListener("close", () => dialog.remove());
  render();
  dialog.showModal();
}
