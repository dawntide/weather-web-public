// 시간별 카드의 지표 탭(기온·강수·바람·습도). 탭마다 같은 24칸 띠에 막대 그래프를 그린다.
// 고른 탭은 이 기기 localStorage(wx.hourlyTab)에만 둔다.
import { deg, esc, ic } from "./html";
import { skyIcon } from "./model";
import type { ShortRes } from "./types";

type Hour = ShortRes["forecast"]["hours"][number];

export const TABS = { temp: "기온", rain: "강수", wind: "바람", humid: "습도" } as const;
export type Tab = keyof typeof TABS;
const KEY = "wx.hourlyTab";

export function loadTab(): Tab {
  try {
    const v = globalThis.localStorage?.getItem(KEY);
    if (v && v in TABS) return v as Tab;
  } catch {
    // 저장소가 막혀 있으면 기본 탭
  }
  return "temp";
}

export function saveTab(tab: Tab) {
  try {
    globalThis.localStorage?.setItem(KEY, tab);
  } catch {
    // 기억 못 해도 화면은 동작한다
  }
}

/** 단기예보 PCP(1시간 강수량) 문자열 → mm. "강수없음" 0, "1mm 미만" 0.5, "30.0~50.0mm"는 아래값, 단위 없는 "1.2"도 받는다 */
export function pcpMm(s: string | undefined): number {
  if (!s || s === "강수없음") return 0;
  if (s.includes("미만")) return 0.5;
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : 0;
}

/** 칸에 쓸 짧은 강수량. 없으면 빈칸 */
export function pcpLabel(s: string | undefined): string {
  if (!s || s === "강수없음") return "";
  if (s.includes("미만")) return "~1";
  const n = parseFloat(s);
  // 먼 시각은 단위 없이 "0", "1.2"로 오기도 한다
  if (!Number.isFinite(n) || n <= 0) return "";
  return s.includes("이상") ? `${n}+` : String(Math.round(n * 10) / 10);
}

const DIRS = ["북", "북북동", "북동", "동북동", "동", "동남동", "남동", "남남동", "남", "남남서", "남서", "서남서", "서", "서북서", "북서", "북북서"];

/** 풍향(VEC, 바람이 불어오는 쪽 각도) → "북서" 같은 16방위 */
export function windDir(vec: number): string {
  return DIRS[Math.round((((vec % 360) + 360) % 360) / 22.5) % 16];
}

/** 기상청 풍속 구분: 4 미만 약함, 4~9 약간 강함, 9~14 강함, 14 이상 매우 강함 */
export function windLevel(ms: number): "" | "strong" | "vstrong" {
  if (ms >= 14) return "vstrong";
  if (ms >= 9) return "strong";
  return "";
}

const timeLabel = (h: Hour, i: number, first: boolean) =>
  first && i === 0 ? "지금" : h.time === "0000" ? `<b>${Number(h.date.slice(6))}일</b>` : `${Number(h.time.slice(0, 2))}시`;

const num = (v: string | undefined) => (v === undefined || v === "" ? NaN : Number(v));
const pct = (v: number) => Math.round(Math.min(Math.max(v, 0), 1) * 100);
const barV = (height: number, cls = "") => `<div class="h-bar tall" aria-hidden="true"><i class="${cls}" style="height:${height}%"></i></div>`;

/** 한 탭의 칸들. first면 첫 칸을 "지금"으로 */
export function hourCells(hours: Hour[], tab: Tab, first: boolean): string {
  // 막대 축: 강수는 최소 5mm, 바람은 최소 10m/s까지 잡아 약한 값이 과장되지 않게 한다
  const maxMm = Math.max(5, ...hours.map((h) => pcpMm(h.values.PCP)));
  const maxWs = Math.max(10, ...hours.map((h) => num(h.values.WSD)).filter(Number.isFinite));
  return hours
    .map((h, i) => {
      const v = h.values;
      const time = `<div class="h-time">${timeLabel(h, i, first)}</div>`;
      if (tab === "rain") {
        const mm = pcpMm(v.PCP);
        const pop = num(v.POP);
        return `<div class="hour">${time}
          <div class="h-val">${pcpLabel(v.PCP) || `<span class="h-none">–</span>`}</div>
          ${barV(mm > 0 ? Math.max(pct(Math.sqrt(mm / maxMm)), 6) : 0)}
          <div class="h-pop">${pop > 0 ? `${pop}%` : ""}</div>
        </div>`;
      }
      if (tab === "wind") {
        const ws = num(v.WSD);
        const vec = num(v.VEC);
        const level = Number.isFinite(ws) ? windLevel(ws) : "";
        // 화살표는 바람이 불어 가는 쪽을 가리킨다
        const arrow = Number.isFinite(vec)
          ? `<span class="h-arrow" role="img" aria-label="${windDir(vec)}풍" style="transform:rotate(${Math.round(vec + 180)}deg)">↑</span>`
          : `<span class="h-none">–</span>`;
        return `<div class="hour">${time}
          <div class="h-icon">${arrow}</div>
          <div class="h-val ${level}">${Number.isFinite(ws) ? Math.round(ws) : "–"}</div>
          ${barV(Number.isFinite(ws) ? pct(ws / maxWs) : 0, `wind ${level}`)}
        </div>`;
      }
      if (tab === "humid") {
        const reh = num(v.REH);
        return `<div class="hour">${time}
          <div class="h-val">${Number.isFinite(reh) ? `${reh}%` : "–"}</div>
          ${barV(Number.isFinite(reh) ? pct(reh / 100) : 0, "humid")}
        </div>`;
      }
      const pop = num(v.POP);
      return `<div class="hour">${time}
        <div class="h-icon">${ic(skyIcon(v.SKY, v.PTY))}</div>
        <div class="h-temp">${deg(num(v.TMP))}</div>
        <div class="h-pop">${pop > 0 ? `${pop}%` : ""}</div>
        <div class="h-popbar" aria-hidden="true"><i style="height:${Number.isFinite(pop) ? pop : 0}%"></i></div>
      </div>`;
    })
    .join("");
}

const REGION: Record<Tab, string> = { temp: "예보", rain: "강수량", wind: "바람", humid: "습도" };
const UNIT: Partial<Record<Tab, string>> = { rain: "mm · 아래는 강수확률", wind: "m/s · 화살표는 바람이 부는 쪽", humid: "상대습도" };

/** 탭 버튼 + 탭별 띠. 고르지 않은 띠는 hidden */
export function hourlyBody(hours: Hour[], tab = loadTab()): string {
  const tabs = (Object.keys(TABS) as Tab[])
    .map((k) => `<button class="h-tab" data-tab="${k}" aria-pressed="${k === tab}">${TABS[k]}</button>`)
    .join("");
  const panels = (Object.keys(TABS) as Tab[])
    .map(
      (k) => `<div class="h-panel" data-tab="${k}"${k === tab ? "" : " hidden"}>
        ${UNIT[k] ? `<p class="h-unit">${esc(UNIT[k])}</p>` : ""}
        <div class="hours" tabindex="0" role="region" aria-label="24시간 ${REGION[k]}, 옆으로 넘겨 보기">${hourCells(hours, k, true)}</div>
      </div>`,
    )
    .join("");
  return `<div class="h-tabs" role="group" aria-label="시간별 지표">${tabs}</div>${panels}`;
}

/** 탭을 바꾼다. 가로 스크롤 위치는 이어 받아 같은 시각을 보게 한다 */
export function switchTab(card: Element, tab: Tab) {
  const from = card.querySelector<HTMLElement>(".h-panel:not([hidden]) .hours");
  const left = from?.scrollLeft ?? 0;
  card.querySelectorAll<HTMLElement>(".h-tab").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.tab === tab)));
  card.querySelectorAll<HTMLElement>(".h-panel").forEach((p) => (p.hidden = p.dataset.tab !== tab));
  const to = card.querySelector<HTMLElement>(`.h-panel[data-tab="${tab}"] .hours`);
  if (to) to.scrollLeft = left;
  saveTab(tab);
}
