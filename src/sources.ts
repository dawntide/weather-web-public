// 예보 비교: 기상청 단기예보와 ECMWF·GFS 결정론 예보를 한 시간축에 겹쳐 본다(네이버 "예보 비교"처럼).
// 세 예보가 비슷하면 믿을 만하고, 엇갈리면 그 시간대가 불확실하다는 뜻이다.
import { esc } from "./html";
import { dayLabel, isoFromCompact } from "./model";
import type { ShortRes, SourcesRes } from "./types";

export type SourceId = "kma" | "ecmwf" | "gfs";
export const SOURCE_NAME: Record<SourceId, string> = { kma: "기상청", ecmwf: "유럽", gfs: "미국" };

/** 비로 칠 1시간 강수량(mm). 모델의 0.1mm 안팎 이슬비까지 세면 늘 "엇갈림"이 되므로 기상청 "1mm 미만"(0.5로 읽음)부터 센다 */
export const RAIN_MM = 0.5;

export interface SourceSeries {
  id: SourceId;
  temp: (number | null)[];
  rain: (number | null)[];
}

export interface SourcesView {
  /** "YYYYMMDDHHmm" KST, 지금 시각부터 기상청 예보 끝까지 */
  keys: string[];
  series: SourceSeries[];
}

/** 기상청 PCP 문구 → mm. "강수없음" 0, "1mm 미만" 0.5, "30.0~50.0mm" 30, "50.0mm 이상" 50 */
export function pcpMm(pcp: string | undefined): number | null {
  if (pcp === undefined) return null;
  if (pcp.includes("없음")) return 0;
  if (pcp.includes("미만")) return 0.5;
  const n = parseFloat(pcp);
  return Number.isFinite(n) ? n : null;
}

const finite = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** 기상청 시간 칸을 기준축으로 모델 값을 같은 시각에 맞춘다. 모델 응답이 없으면 기상청만 */
export function buildSources(short: ShortRes | null, models: SourcesRes | null, nowKey: string): SourcesView | null {
  const hours = (short?.forecast.hours ?? []).filter((h) => h.date + h.time >= nowKey);
  if (hours.length < 2) return null;
  const keys = hours.map((h) => h.date + h.time);
  const kma: SourceSeries = {
    id: "kma",
    temp: hours.map((h) => finite(parseFloat(h.values.TMP))),
    rain: hours.map((h) => {
      const mm = pcpMm(h.values.PCP);
      // PCP가 없는 응답이면 강수형태로만 판단한다
      return mm ?? (h.values.PTY && h.values.PTY !== "0" ? RAIN_MM : h.values.PTY ? 0 : null);
    }),
  };
  const align = (id: "ecmwf" | "gfs"): SourceSeries | null => {
    const m = models?.[id];
    if (!m?.time?.length) return null;
    const at = new Map(m.time.map((t, i) => [t, i]));
    const pick = (arr: (number | null)[]) => keys.map((k) => (at.has(k) ? finite(arr[at.get(k)!]) : null));
    const s = { id, temp: pick(m.temp), rain: pick(m.rain) };
    return s.temp.some((v) => v !== null) ? s : null;
  };
  return { keys, series: [kma, align("ecmwf"), align("gfs")].filter((s): s is SourceSeries => s !== null) };
}

export interface SourceDay {
  date: string; // YYYY-MM-DD
  cells: { id: SourceId; min: number | null; max: number | null; rainHours: number; full: boolean }[];
}

/** 날짜별 최저·최고·비 시간 수. 오늘은 지금 이후만 센다(세 예보 모두 같은 시간대라 비교에는 공정하다) */
export function sourceDays(v: SourcesView): SourceDay[] {
  const dates = [...new Set(v.keys.map((k) => k.slice(0, 8)))];
  return dates.map((d) => {
    const idx = v.keys.flatMap((k, i) => (k.startsWith(d) ? [i] : []));
    return {
      date: isoFromCompact(d),
      cells: v.series.map((s) => {
        const temps = idx.map((i) => s.temp[i]).filter((t): t is number => t !== null);
        return {
          id: s.id,
          min: temps.length ? Math.min(...temps) : null,
          max: temps.length ? Math.max(...temps) : null,
          rainHours: idx.filter((i) => (s.rain[i] ?? 0) >= RAIN_MM).length,
          full: temps.length === idx.length,
        };
      }),
    };
  });
}

/** 한두 문장 요약: 비가 엇갈리는 날 → 비가 일치하는 날 → 최고기온 차이 */
export function agreement(days: SourceDay[], today: string): string[] {
  const usable = days.map((d) => ({ ...d, cells: d.cells.filter((c) => c.full) })).filter((d) => d.cells.length >= 2);
  if (!usable.length) return [];
  const out: string[] = [];
  const label = (d: SourceDay) => dayLabel(d.date, today);
  const split = usable.find((d) => Math.max(...d.cells.map((c) => c.rainHours)) >= 2 && d.cells.some((c) => c.rainHours === 0));
  const all = usable.find((d) => d.cells.every((c) => c.rainHours > 0));
  if (split)
    out.push(`${label(split)} 비 예보가 엇갈려요(${split.cells.map((c) => `${SOURCE_NAME[c.id]} ${c.rainHours}시간`).join(", ")}).`);
  else if (all) out.push(`${label(all)} 비는 ${all.cells.length === 3 ? "세" : "두"} 예보 모두 내다봐요.`);
  const spread = usable
    .map((d) => {
      const maxes = d.cells.map((c) => c.max!);
      return { d, gap: Math.round(Math.max(...maxes) - Math.min(...maxes)) };
    })
    .reduce((a, b) => (b.gap > a.gap ? b : a));
  out.push(
    spread.gap >= 3
      ? `${label(spread.d)} 최고기온은 예보마다 ${spread.gap}°까지 달라요.`
      : `기온은 예보끼리 ${Math.max(spread.gap, 1)}° 안쪽으로 비슷해요.`,
  );
  return out;
}

// ---- 그래프 ----

export const W = 360;
const PAD = { l: 36, r: 34, t: 10 };
const PLOT_H = 120;
const ROW_H = 7;
const ROW_GAP = 6;
const RAIN_TOP = PAD.t + PLOT_H + 12;
const rainY = (row: number) => RAIN_TOP + row * (ROW_H + ROW_GAP);
const RAIN_END = rainY(3) - ROW_GAP;
const H = RAIN_END + 18;

const n1 = (v: number) => Math.round(v * 10) / 10;

export function vsScale(v: SourcesView) {
  const temps = v.series.flatMap((s) => s.temp.filter((t): t is number => t !== null));
  const lo = Math.floor(Math.min(...temps) / 5) * 5;
  const hi = Math.max(Math.ceil(Math.max(...temps) / 5) * 5, lo + 5);
  const step = (W - PAD.l - PAD.r) / Math.max(v.keys.length - 1, 1);
  return { x: (i: number) => PAD.l + i * step, y: (t: number) => PAD.t + ((hi - t) / (hi - lo)) * PLOT_H, lo, hi, step };
}

/** null에서 끊어 그리는 선 */
function line(xs: number[], ys: (number | null)[], cls: string) {
  const segs: string[][] = [[]];
  ys.forEach((y, i) => (y === null ? segs.push([]) : segs[segs.length - 1].push(`${n1(xs[i])},${n1(y)}`)));
  return segs
    .filter((s) => s.length > 1)
    .map((s) => `<polyline class="${cls}" points="${s.join(" ")}"/>`)
    .join("");
}

/** 끝 이름표가 겹치지 않게 최소 간격으로 민다 */
export function spreadLabels(ys: number[], gap = 11): number[] {
  const order = ys.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y);
  for (let k = 1; k < order.length; k++) order[k].y = Math.max(order[k].y, order[k - 1].y + gap);
  const out: number[] = [];
  order.forEach((o) => (out[o.i] = o.y));
  return out;
}

export function sourcesSvg(v: SourcesView, today: string): string {
  const s = vsScale(v);
  const xs = v.keys.map((_, i) => s.x(i));
  const grid: string[] = [];
  for (let t = s.lo; t <= s.hi; t += 5)
    grid.push(`<line class="grid" x1="${PAD.l}" x2="${W - PAD.r}" y1="${n1(s.y(t))}" y2="${n1(s.y(t))}"/>
      <text class="tick" x="${PAD.l - 4}" y="${n1(s.y(t)) + 3.5}" text-anchor="end">${t}°</text>`);
  // 자정마다 날짜 경계
  const days = v.keys
    .map((k, i) =>
      k.slice(8, 10) === "00" && i > 0
        ? `<line class="day-cut" x1="${n1(xs[i])}" x2="${n1(xs[i])}" y1="${PAD.t}" y2="${RAIN_END}"/>
          <text class="tick" x="${n1(xs[i]) + 3}" y="${H - 4}">${esc(dayLabel(isoFromCompact(k.slice(0, 8)), today))}</text>`
        : "",
    )
    .join("");
  const lines = v.series.map((r) => line(xs, r.temp.map((t) => (t === null ? null : s.y(t))), `ln s-${r.id}`)).join("");
  const bw = Math.max(s.step - 0.6, 1);
  const rain = v.series
    .map((r, row) => {
      const y = rainY(row);
      const marks = r.rain
        .map((mm, i) => ((mm ?? 0) >= RAIN_MM ? `<rect class="rn s-${r.id}" x="${n1(xs[i] - bw / 2)}" y="${y}" width="${n1(bw)}" height="${ROW_H}"/>` : ""))
        .join("");
      return `<rect class="rn-track" x="${PAD.l}" y="${y}" width="${W - PAD.l - PAD.r}" height="${ROW_H}" rx="1"/>${marks}
        <text class="tick" x="${PAD.l - 4}" y="${y + ROW_H / 2 + 3.5}" text-anchor="end">${SOURCE_NAME[r.id]}</text>`;
    })
    .join("");
  // 끝 이름표: 각 예보의 마지막 값 옆
  const ends = v.series.map((r) => {
    const i = r.temp.findLastIndex((t) => t !== null);
    return { r, i, y: i < 0 ? 0 : s.y(r.temp[i]!) };
  });
  const ly = spreadLabels(ends.map((e) => e.y));
  const labels = ends
    .map((e, k) => (e.i < 0 ? "" : `<text class="end" x="${n1(xs[e.i] + 4)}" y="${n1(ly[k]) + 4}">${SOURCE_NAME[e.r.id]}</text>`))
    .join("");
  return `<svg class="vs-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="기상청·유럽·미국 예보의 시간별 기온과 비 비교 그래프. 날짜별 값은 아래 목록에 있어요.">
    ${grid.join("")}${days}${lines}
    <text class="tick" x="${W - PAD.r}" y="${RAIN_TOP - 3}" text-anchor="end">비 ${RAIN_MM}mm 이상</text>
    ${rain}${labels}
    <line class="cross" x1="0" x2="0" y1="${PAD.t}" y2="${RAIN_END}" visibility="hidden"/>
  </svg>`;
}

export const VS_HINT = "그래프를 누르면 시각별 값이 보여요";

export function vsReadout(v: SourcesView, i: number, today: string): string {
  const k = v.keys[i];
  const when = `${dayLabel(isoFromCompact(k.slice(0, 8)), today)} ${Number(k.slice(8, 10))}시`;
  const cell = (r: SourceSeries) => {
    const t = r.temp[i];
    const mm = r.rain[i] ?? 0;
    return `<span><i class="k s-${r.id}"></i>${SOURCE_NAME[r.id]} <b>${t === null ? "–" : `${Math.round(t)}°`}</b>${
      mm >= RAIN_MM ? `<span> 비${r.id === "kma" ? "" : ` ${mm}mm`}</span>` : ""
    }</span>`;
  };
  return `<span class="ro-date">${esc(when)}</span>${v.series.map(cell).join("")}`;
}

/** 크로스헤어 + 시각별 값. 카드가 다시 그려져도 동작하도록 컨테이너에 한 번만 건다 */
export function bindSources(root: HTMLElement, viewOf: () => { v: SourcesView; today: string } | null) {
  const move = (e: PointerEvent) => {
    const box = (e.target as Element).closest<HTMLElement>(".vs");
    const cur = viewOf();
    if (!box || !cur) return;
    const svg = box.querySelector<SVGSVGElement>("svg")!;
    const r = svg.getBoundingClientRect();
    if (!r.width) return;
    const s = vsScale(cur.v);
    const x = ((e.clientX - r.left) / r.width) * W;
    const i = Math.min(Math.max(Math.round((x - PAD.l) / s.step), 0), cur.v.keys.length - 1);
    const cross = svg.querySelector(".cross")!;
    cross.setAttribute("x1", String(s.x(i)));
    cross.setAttribute("x2", String(s.x(i)));
    cross.setAttribute("visibility", "visible");
    box.querySelector<HTMLElement>(".readout")!.innerHTML = vsReadout(cur.v, i, cur.today);
  };
  root.addEventListener("pointermove", move);
  root.addEventListener("pointerdown", move);
  root.addEventListener("pointerout", (e) => {
    const box = (e.target as Element).closest<HTMLElement>(".vs");
    if (!box || e.pointerType === "touch" || (e.relatedTarget as Element | null)?.closest?.(".vs")) return;
    box.querySelector(".cross")?.setAttribute("visibility", "hidden");
    box.querySelector<HTMLElement>(".readout")!.innerHTML = `<span class="ro-sub">${VS_HINT}</span>`;
  });
}

/** 카드 본문(제목 제외). modelsFailed면 모델 예보를 못 받았다는 안내를 띄운다 */
export function sourcesBody(v: SourcesView, today: string, modelsFailed: boolean): string {
  const legend = `<div class="legend" aria-hidden="true">${v.series
    .map((r) => `<span><i class="lg-line s-${r.id}"></i>${SOURCE_NAME[r.id]}${r.id === "kma" ? "" : r.id === "ecmwf" ? " ECMWF" : " GFS"}</span>`)
    .join("")}</div>`;
  const days = sourceDays(v);
  const sum = agreement(days, today);
  const summary = modelsFailed
    ? `<p class="vs-sum">유럽·미국 모델 예보를 불러오지 못해 기상청 예보만 보여요.</p>`
    : sum.length
      ? `<p class="vs-sum">${sum.map(esc).join(" ")}</p>`
      : "";
  const chart = `<div class="vs"><div class="readout" aria-live="polite"><span class="ro-sub">${VS_HINT}</span></div>${sourcesSvg(v, today)}</div>`;
  const t = (n: number | null) => (n === null ? "–" : `${Math.round(n)}°`);
  const rows = days
    .map(
      (d) => `<div class="vs-row"><div class="d-label">${dayLabel(d.date, today)}${d.date === today ? "<span>지금부터</span>" : ""}</div>${d.cells
        .map(
          (c) => `<div class="vs-cell"><span class="sr-only">${SOURCE_NAME[c.id]} </span>${t(c.min)}~${t(c.max)}<span>${
            c.rainHours ? `비 ${c.rainHours}시간` : "비 없음"
          }</span></div>`,
        )
        .join("")}</div>`,
    )
    .join("");
  const head = `<div class="vs-row r-head" aria-hidden="true"><span></span>${v.series.map((r) => `<span>${SOURCE_NAME[r.id]}</span>`).join("")}</div>`;
  const list = `<details class="more vs-list" style="--n:${v.series.length}"><summary>날짜별 숫자 보기</summary>${head}${rows}</details>`;
  return legend + summary + chart + list;
}
