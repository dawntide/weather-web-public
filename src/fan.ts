// 먼 날짜 앙상블 범위를 날짜축 밴드(팬 차트)로 그린다.
// 최고·최저 각각 연한 띠 = 80%(p10~p90), 진한 띠 = 50%(p25~p75), 선 = 중앙값. 아래 띠는 비 시나리오 비율.
import { esc } from "./html";
import { shortDate, type RangeRow } from "./model";

export const W = 360;
const PAD = { l: 26, r: 30, t: 10 };
const PLOT_H = 140;
const RAIN_TOP = PAD.t + PLOT_H + 10;
const RAIN_H = 22;
const H = RAIN_TOP + RAIN_H + 18;

export interface FanScale {
  x: (i: number) => number;
  y: (t: number) => number;
  lo: number;
  hi: number;
}

/** 축 범위는 5℃ 단위로 넓혀 눈금이 깔끔하게 떨어지게 한다. */
export function fanScale(rows: RangeRow[]): FanScale {
  const temps = rows.flatMap((r) => [r.tmin.p10, r.tmax.p90, ...(r.normal ? [r.normal.taMin, r.normal.taMax] : [])]);
  const lo = Math.floor(Math.min(...temps) / 5) * 5;
  const hi = Math.max(Math.ceil(Math.max(...temps) / 5) * 5, lo + 5);
  const step = (W - PAD.l - PAD.r) / Math.max(rows.length - 1, 1);
  return {
    x: (i) => PAD.l + i * step,
    y: (t) => PAD.t + ((hi - t) / (hi - lo)) * PLOT_H,
    lo,
    hi,
  };
}

const n1 = (v: number) => Math.round(v * 10) / 10;
const pts = (xs: number[], ys: number[]) => xs.map((x, i) => `${n1(x)},${n1(ys[i])}`).join(" ");

/** 위 경계를 따라가고 아래 경계로 돌아오는 닫힌 띠 */
export function bandPoints(xs: number[], upper: number[], lower: number[]): string {
  return pts([...xs, ...[...xs].reverse()], [...upper, ...[...lower].reverse()]);
}

export function fanSvg(rows: RangeRow[]): string {
  const s = fanScale(rows);
  const xs = rows.map((_, i) => s.x(i));
  const series = (key: "tmax" | "tmin", cls: string) => {
    const b = rows.map((r) => r[key]);
    const quart = b.every((v) => v.p25 !== undefined && v.p75 !== undefined)
      ? `<polygon class="q50 ${cls}" points="${bandPoints(xs, b.map((v) => s.y(v.p75!)), b.map((v) => s.y(v.p25!)))}"/>`
      : "";
    return `<polygon class="q80 ${cls}" points="${bandPoints(xs, b.map((v) => s.y(v.p90)), b.map((v) => s.y(v.p10)))}"/>${quart}
      <polyline class="mid ${cls}" points="${pts(xs, b.map((v) => s.y(v.p50)))}"/>`;
  };

  const grid: string[] = [];
  for (let t = s.lo; t <= s.hi; t += 5) {
    grid.push(`<line class="grid" x1="${PAD.l}" x2="${W - PAD.r}" y1="${n1(s.y(t))}" y2="${n1(s.y(t))}"/>
      <text class="tick" x="${PAD.l - 4}" y="${n1(s.y(t)) + 3.5}" text-anchor="end">${t}°</text>`);
  }

  // 평년 최고·최저: 날짜가 이어진 구간마다 선을 끊어 그린다
  const normal = (key: "taMax" | "taMin") => {
    const out: string[] = [];
    let seg: number[] = [];
    const flush = () => {
      if (seg.length > 1) out.push(`<polyline class="normal" points="${pts(seg.map((i) => xs[i]), seg.map((i) => s.y(rows[i].normal![key])))}"/>`);
      seg = [];
    };
    rows.forEach((r, i) => (r.normal ? seg.push(i) : flush()));
    flush();
    return out.join("");
  };

  const step = xs.length > 1 ? xs[1] - xs[0] : 12;
  const bw = Math.min(Math.max(step - 2, 2), 10);
  const rain = rows
    .map((r, i) => {
      const h = Math.max(r.rainRatio * RAIN_H, r.rainRatio > 0 ? 1.5 : 0);
      return h ? `<rect class="rain" x="${n1(xs[i] - bw / 2)}" y="${n1(RAIN_TOP + RAIN_H - h)}" width="${n1(bw)}" height="${n1(h)}" rx="1.5"/>` : "";
    })
    .join("");

  // 날짜 눈금: 첫날부터 7일 간격
  const xTicks = rows
    .map((r, i) =>
      i % 7 === 0 ? `<text class="tick" x="${n1(xs[i])}" y="${H - 4}" text-anchor="middle">${esc(shortDate(r.date))}</text>` : "",
    )
    .join("");

  // 유럽 → 미국 모델 경계
  const cut = rows.findIndex((r) => r.model === "GFS");
  const boundary =
    cut > 0
      ? `<line class="cut" x1="${n1((xs[cut - 1] + xs[cut]) / 2)}" x2="${n1((xs[cut - 1] + xs[cut]) / 2)}" y1="${PAD.t}" y2="${RAIN_TOP + RAIN_H}"/>
        <text class="tick" x="${n1((xs[cut - 1] + xs[cut]) / 2 + 4)}" y="${PAD.t + 8}">미국 모델 · 참고용</text>`
      : "";

  const last = rows.length - 1;
  const endLabel = (key: "tmax" | "tmin", text: string) =>
    `<text class="end" x="${n1(xs[last] + 4)}" y="${n1(s.y(rows[last][key].p50)) + 4}">${text}</text>`;

  return `<svg class="fan-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="최고·최저기온 예측 범위 그래프. 날짜별 값은 아래 목록에 있어요.">
    ${grid.join("")}
    ${series("tmax", "hi")}${series("tmin", "lo")}
    ${normal("taMax")}${normal("taMin")}
    ${boundary}
    ${endLabel("tmax", "최고")}${endLabel("tmin", "최저")}
    <text class="tick" x="${PAD.l - 4}" y="${RAIN_TOP + RAIN_H - 2}" text-anchor="end">비</text>
    ${rain}
    ${xTicks}
    <line class="cross" x1="0" x2="0" y1="${PAD.t}" y2="${RAIN_TOP + RAIN_H}" visibility="hidden"/>
  </svg>`;
}

/** 포인터 x(svg 좌표) → 가장 가까운 날짜 인덱스 */
export function nearestIndex(rows: RangeRow[], x: number): number {
  const s = fanScale(rows);
  const step = rows.length > 1 ? s.x(1) - s.x(0) : 1;
  return Math.min(Math.max(Math.round((x - PAD.l) / step), 0), rows.length - 1);
}

export const FAN_HINT = "그래프를 누르면 날짜별 범위가 보여요";

/** 선택한 날짜 한 줄 요약. 그래프를 가리지 않도록 그래프 위 고정 줄에 띄운다. */
export function fanReadout(r: RangeRow): string {
  const t = (v: number) => `${Math.round(v)}°`;
  const range = (b: RangeRow["tmax"]) =>
    `<b>${t(b.p50)}</b><span> ${b.p25 !== undefined && b.p75 !== undefined ? `대개 ${t(b.p25)}~${t(b.p75)}, ` : ""}넓게 ${t(b.p10)}~${t(b.p90)}</span>`;
  return `<span class="ro-date">${esc(shortDate(r.date))}</span>
    <span><i class="k hi"></i>최고 ${range(r.tmax)}</span>
    <span><i class="k lo"></i>최저 ${range(r.tmin)}</span>
    <span class="ro-sub">${r.normal ? `평년 ${t(r.normal.taMin)}~${t(r.normal.taMax)} · ` : ""}비 시나리오 ${Math.round(r.rainRatio * 100)}%</span>`;
}

/** 크로스헤어 + 날짜 요약. 카드가 다시 그려져도 동작하도록 컨테이너에 한 번만 건다. */
export function bindFan(root: HTMLElement, rowsOf: () => RangeRow[]) {
  const move = (e: PointerEvent) => {
    const fan = (e.target as Element).closest<HTMLElement>(".fan");
    if (!fan) return;
    const rows = rowsOf();
    const svg = fan.querySelector<SVGSVGElement>("svg")!;
    const box = svg.getBoundingClientRect();
    if (!rows.length || !box.width) return;
    const i = nearestIndex(rows, ((e.clientX - box.left) / box.width) * W);
    const x = String(fanScale(rows).x(i));
    const cross = svg.querySelector(".cross")!;
    cross.setAttribute("x1", x);
    cross.setAttribute("x2", x);
    cross.setAttribute("visibility", "visible");
    fan.querySelector<HTMLElement>(".readout")!.innerHTML = fanReadout(rows[i]);
  };
  root.addEventListener("pointermove", move);
  root.addEventListener("pointerdown", move);
  root.addEventListener("pointerout", (e) => {
    const fan = (e.target as Element).closest<HTMLElement>(".fan");
    // 터치는 손을 떼도 고른 날짜를 남겨 둔다
    if (!fan || e.pointerType === "touch" || (e.relatedTarget as Element | null)?.closest?.(".fan")) return;
    fan.querySelector(".cross")?.setAttribute("visibility", "hidden");
    fan.querySelector<HTMLElement>(".readout")!.innerHTML = `<span class="ro-sub">${FAN_HINT}</span>`;
  });
}
