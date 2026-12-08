// 두 곳 함께 보기: 저장 지역(또는 현재 위치) 두 곳의 지금·시간별·일별을 나란히.
// 요청 경로는 일반 화면과 같아서 CDN·오프라인 캐시를 그대로 나눠 쓴다(에어코리아 호출이 늘지 않는다).
import { AIR_GRADES, buildDaily, dayLabel, shortDate, skyIcon, skyText, type DailyRow } from "./model";
import { deg, esc, ic } from "./html";
import { placeQuery, type Place } from "./places";
import type { AirRes, MidRes, ShortRes } from "./types";

/** 비교 대상. 저장 지역은 좌표 쿼리(삭제로 순서가 바뀌어도 그대로), 현재 위치는 "gps" */
export type CompareKey = string;
const KEY = "wx.compare";

export function loadPair(): [CompareKey, CompareKey] | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null");
    return Array.isArray(v) && v.length === 2 && v.every((k) => typeof k === "string") ? [v[0], v[1]] : null;
  } catch {
    return null;
  }
}

export function savePair(pair: [CompareKey, CompareKey]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(pair));
  } catch {
    // 저장 못 해도 이번 화면은 보여준다
  }
}

export const keyOf = (p: Place) => placeQuery(p);

/** 저장된 짝을 지금 목록에 맞춘다. 없어진 지역은 지금 보던 곳·다른 저장 지역·현재 위치 순으로 채운다. */
export function resolvePair(saved: [CompareKey, CompareKey] | null, places: Place[], current: CompareKey): [CompareKey, CompareKey] {
  const valid = (k: CompareKey) => k === "gps" || places.some((p) => keyOf(p) === k);
  const a = saved && valid(saved[0]) ? saved[0] : current;
  if (saved && valid(saved[1]) && saved[1] !== a) return [a, saved[1]];
  const other = places.map(keyOf).find((k) => k !== a) ?? (a === "gps" ? keyOf(places[0]) : "gps");
  return [a, other];
}

export interface Side {
  place: Place;
  short: ShortRes | null;
  mid: MidRes | null;
  air: AirRes | null;
}

type Hour = ShortRes["forecast"]["hours"][number];

/** 지금부터 24시간을 step시간 간격으로, 두 곳의 같은 시각끼리 짝짓는다 */
export function hourPairs(a: ShortRes | null, b: ShortRes | null, nowKey: string, step = 3) {
  const upcoming = (s: ShortRes | null) => (s?.forecast.hours ?? []).filter((h) => h.date + h.time >= nowKey).slice(0, 25);
  const ha = upcoming(a);
  const hb = new Map(upcoming(b).map((h) => [h.date + h.time, h]));
  const base = ha.length ? ha : upcoming(b);
  const rows: { key: string; a: Hour | null; b: Hour | null }[] = [];
  for (let i = 0; i < base.length; i += step) {
    const key = base[i].date + base[i].time;
    rows.push({ key, a: ha.find((h) => h.date + h.time === key) ?? null, b: hb.get(key) ?? null });
  }
  return rows;
}

/** 오늘부터 n일, 두 곳의 같은 날끼리 */
export function dayPairs(a: DailyRow[], b: DailyRow[], n = 7) {
  const dates = [...new Set([...a, ...b].map((d) => d.date))].sort().slice(0, n);
  return dates.map((date) => ({ date, a: a.find((d) => d.date === date) ?? null, b: b.find((d) => d.date === date) ?? null }));
}

/** 앞으로 hours시간 중 최대 강수확률 */
export function maxPop(s: ShortRes | null, nowKey: string, hours = 12): number | null {
  const pops = (s?.forecast.hours ?? [])
    .filter((h) => h.date + h.time >= nowKey)
    .slice(0, hours)
    .map((h) => Number(h.values.POP))
    .filter(Number.isFinite);
  return pops.length ? Math.max(...pops) : null;
}

const RAIN_POP = 60; // 기상청이 "비 올 가능성 높음"으로 보는 기준

/** 한두 줄 요약: 기온 차, 비 소식, 미세먼지 나쁨 */
export function compareSummary(a: Side, b: Side, nowKey: string): string[] {
  const out: string[] = [];
  const ta = Number(a.short?.now.values.T1H);
  const tb = Number(b.short?.now.values.T1H);
  if (Number.isFinite(ta) && Number.isFinite(tb)) {
    const d = Math.round(tb) - Math.round(ta);
    out.push(d === 0 ? "지금 기온은 비슷해요" : `${b.place.name} 쪽이 ${Math.abs(d)}° 더 ${d > 0 ? "따뜻해요" : "쌀쌀해요"}`);
  }
  const ra = (maxPop(a.short, nowKey) ?? 0) >= RAIN_POP;
  const rb = (maxPop(b.short, nowKey) ?? 0) >= RAIN_POP;
  if (ra && rb) out.push("12시간 안에 두 곳 모두 비 소식");
  else if (ra || rb) out.push(`12시간 안에 ${(ra ? a : b).place.name}만 비 소식`);
  const bad = (s: Side) => [s.air?.pm10?.grade, s.air?.pm25?.grade].some((g) => Number(g) >= 3);
  const ba = bad(a);
  const bb = bad(b);
  if (ba && bb) out.push("두 곳 모두 미세먼지 나쁨");
  else if (ba || bb) out.push(`${(ba ? a : b).place.name} 미세먼지 나쁨`);
  return out;
}

const pop = (v: string | number | null | undefined) => {
  const n = Number(v);
  // 비어 있어도 자리를 남겨 두 열의 숫자 줄을 맞춘다
  return `<span class="c-pop">${v !== null && v !== undefined && n > 0 ? `${n}%` : ""}</span>`;
};

function nowCol(s: Side, today: string) {
  if (!s.short) return `<div class="c-now"><p class="empty">불러오지 못했어요</p></div>`;
  const v = s.short.now.values;
  const first = s.short.forecast.hours[0]?.values ?? {};
  const pty = v.PTY !== "0" ? v.PTY : first.PTY;
  const day = buildDaily(s.short, s.mid, today).find((d) => d.date === today);
  const air = (label: string, m: AirRes["pm10"] | undefined) => {
    const g = m ? AIR_GRADES[m.grade] : undefined;
    return g ? `<span class="chip air ${g.cls}">${label} ${g.text}</span>` : "";
  };
  return `<div class="c-now">
    <div class="c-big">${ic(skyIcon(first.SKY, pty))}<span>${deg(Number(v.T1H))}</span></div>
    <div class="c-sky">${skyText(first.SKY, pty)}</div>
    <div class="c-range">${deg(day?.tmax)} / ${deg(day?.tmin)}</div>
    <div class="c-air">${air("미세", s.air?.pm10)}${air("초미세", s.air?.pm25)}</div>
  </div>`;
}

const hourCell = (h: Hour | null) =>
  h ? `<div class="c-cell">${ic(skyIcon(h.values.SKY, h.values.PTY))}<b>${deg(Number(h.values.TMP))}</b>${pop(h.values.POP)}</div>` : `<div class="c-cell">–</div>`;

const dayCell = (d: DailyRow | null) =>
  d
    ? `<div class="c-cell c-day">${ic(d.icon)}<b>${deg(d.tmax)}</b><span class="c-min">${deg(d.tmin)}</span>${pop(d.pop && d.pop >= 20 ? d.pop : null)}</div>`
    : `<div class="c-cell">–</div>`;

/** 열 머리(두 곳 이름). 카드마다 붙여 스크롤해도 어느 쪽인지 보이게 한다. */
const heads = (a: Side, b: Side) =>
  `<div class="c-row c-head" aria-hidden="true"><span></span><span>${esc(a.place.name)}</span><span>${esc(b.place.name)}</span></div>`;

export interface CompareOption {
  key: CompareKey;
  name: string;
}

export function compareView(a: Side, b: Side, pair: [CompareKey, CompareKey], options: CompareOption[], nowKey: string, today: string) {
  const select = (i: 0 | 1) =>
    `<label class="c-pick"><span class="sr-only">${i === 0 ? "첫째" : "둘째"} 지역</span><select data-cmp="${i}">${options
      .map((o) => `<option value="${esc(o.key)}"${o.key === pair[i] ? " selected" : ""}>${esc(o.name)}</option>`)
      .join("")}</select></label>`;
  const summary = compareSummary(a, b, nowKey);
  const hours = hourPairs(a.short, b.short, nowKey)
    .map(
      (r, i) => `<div class="c-row"><span class="c-when">${
        i === 0 ? "지금" : r.key.slice(8, 12) === "0000" ? `<b>${Number(r.key.slice(6, 8))}일</b>` : `${Number(r.key.slice(8, 10))}시`
      }</span>${hourCell(r.a)}${hourCell(r.b)}</div>`,
    )
    .join("");
  const days = dayPairs(buildDaily(a.short, a.mid, today), buildDaily(b.short, b.mid, today))
    .map(
      (r) =>
        `<div class="c-row"><span class="c-when">${dayLabel(r.date, today)}<small>${shortDate(r.date)}</small></span>${dayCell(r.a)}${dayCell(r.b)}</div>`,
    )
    .join("");
  return `<div class="c-pair">${select(0)}<span class="c-vs" aria-hidden="true">vs</span>${select(1)}</div>
    <section class="card cmp"><h2>지금</h2>
      <div class="c-nows">${nowCol(a, today)}${nowCol(b, today)}</div>
      ${summary.length ? `<ul class="c-sum">${summary.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>` : ""}
    </section>
    <section class="card cmp"><h2>시간별<span class="sub">3시간 간격</span></h2>${heads(a, b)}${hours || `<p class="empty">시간별 예보를 불러오지 못했어요.</p>`}</section>
    <section class="card cmp"><h2>일주일<span class="sub">최고 · 최저</span></h2>${heads(a, b)}${days || `<p class="empty">일별 예보를 불러오지 못했어요.</p>`}</section>`;
}
