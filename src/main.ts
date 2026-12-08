import "./style.css";
import {
  AIR_GRADES,
  addDays,
  airTextCls,
  isoFromCompact,
  wfIcon,
  dustAhead,
  buildDaily,
  buildRange,
  buildTrends,
  dayLabel,
  kstToday,
  nearHours,
  normalFor,
  rainSoon,
  shortDate,
  skyIcon,
  skyText,
  trendText,
  todaySummary,
  yesterdayText,
  type DailyRow,
  type RangeRow,
} from "./model";
import { deg, esc, eul, ic } from "./html";
import { hourCells, hourlyBody, switchTab, type Tab } from "./hourly";
import { FAN_HINT, bindFan, fanSvg } from "./fan";
import { openPicker } from "./picker";
import {
  currentPosition,
  lastGps,
  loadPlaces,
  loadSelection,
  placeQuery,
  reverseName,
  saveGps,
  savePlaces,
  saveSelection,
  type Place,
  type Selection,
} from "./places";
import type { AirRes, AlertsRes, DustFcstRes, EnsembleRes, MidRes, NormalsRes, PollenRes, ShortRes, SourcesRes, UvRes } from "./types";
import { bindSources, buildSources, sourcesBody, type SourcesView } from "./sources";
import { load, prune, save, savedLabel } from "./cache";
import { syncPush } from "./push";
import { clock, feelsLike, pollenGrade, pollenRows, sunTimes, uvGrade, uvSummary } from "./life";
import { mountRadar, radarCard } from "./radar";
import { checkForUpdate, initUpdates } from "./update";
import { compareView, keyOf, loadPair, resolvePair, savePair, type CompareKey, type Side } from "./compare";
import { applyLayout, arrange, loadLayout, saveLayout } from "./layout";
import { GEAR_ICON, openSettings } from "./settings";
import { initTelemetry, logEvent, pathOnly, standalone } from "./telemetry";

const app = document.querySelector<HTMLElement>("#app")!;

/** 저장본으로 대신한 응답 중 가장 오래된 저장 시각. 화면(로드)마다 따로 모은다. */
type Stale = { since: number | null };
/** 지금 화면이 저장본을 보여주는 중인지 */
let showingStale = false;

async function get<T>(path: string, stale: Stale): Promise<T | null> {
  try {
    const res = await fetch(path);
    if (res.ok) {
      const data = (await res.json()) as T;
      save(path, data);
      return data;
    }
    logEvent("api_fail", { path: pathOnly(path), status: res.status }, `${pathOnly(path)}:${res.status}`);
  } catch (e) {
    // 오프라인이면 아래 저장본으로
    const online = navigator.onLine;
    logEvent("api_fail", { path: pathOnly(path), status: 0, online, msg: e instanceof Error ? e.message : String(e) }, `${pathOnly(path)}:0:${online}`);
  }
  const cached = load<T>(path);
  if (!cached) return null;
  stale.since = Math.min(stale.since ?? Infinity, cached.savedAt);
  return cached.data;
}

function card(title: string, body: string, sub = ""): string {
  return `<section class="card"><h2>${esc(title)}${sub ? `<span class="sub">${esc(sub)}</span>` : ""}</h2>${body}</section>`;
}

const failed = (what: string) =>
  `<p class="empty">${esc(eul(what))} 불러오지 못했어요.</p><button class="retry">다시 시도</button>`;

/** 시각 표시(KST). ISO가 아니면 빈 문자열 */
function kstTime(at: string | number | null | undefined, withDate = false) {
  const d = new Date(at ?? NaN);
  if (Number.isNaN(d.getTime())) return "";
  const k = new Date(d.getTime() + 9 * 3600_000).toISOString();
  return `${withDate ? `${Number(k.slice(5, 7))}/${Number(k.slice(8, 10))} ` : ""}${k.slice(11, 16)}`;
}

/** 특보 종류별 발표 기준(기상청, 육상). [주의보, 경보] */
const WARN_RULE: Record<string, [string, string]> = {
  강풍: ["바람이 초속 14m 이상이거나 순간 초속 20m 이상 예상", "바람이 초속 21m 이상이거나 순간 초속 26m 이상 예상"],
  호우: ["3시간 비 60mm 이상 또는 12시간 110mm 이상 예상", "3시간 비 90mm 이상 또는 12시간 180mm 이상 예상"],
  대설: ["24시간 새로 쌓이는 눈 5cm 이상 예상", "24시간 새로 쌓이는 눈 20cm 이상 예상(산지 30cm)"],
  건조: ["실효습도 35% 이하가 2일 이상 계속 예상", "실효습도 25% 이하가 2일 이상 계속 예상"],
  폭염: ["하루 최고 체감온도 33℃ 이상이 2일 이상 계속 예상", "하루 최고 체감온도 35℃ 이상이 2일 이상 계속 예상"],
  한파: [
    "아침 최저기온이 전날보다 10℃ 이상 내려 3℃ 이하이고 평년보다 3℃ 낮거나, -12℃ 이하가 2일 이상 예상",
    "아침 최저기온이 전날보다 15℃ 이상 내려 3℃ 이하이고 평년보다 3℃ 낮거나, -15℃ 이하가 2일 이상 예상",
  ],
};
const WARN_LINK = "https://www.weather.go.kr/w/weather/warning/status.do";

function warnRule(name: string, level: "주의보" | "경보" | "기타" | null) {
  const kind = name.replace(/(주의보|경보)$/, "");
  const rule = WARN_RULE[kind];
  if (!rule) return "";
  return level === "경보" ? rule[1] : level === "주의보" ? rule[0] : `주의보: ${rule[0]} · 경보: ${rule[1]}`;
}

function renderNow(
  short: ShortRes | null,
  air: AirRes | null,
  dust: DustFcstRes | null,
  daily: DailyRow[],
  normals: NormalsRes | null,
  today: string,
) {
  if (!short) return card("지금", failed("현재 날씨"));
  const v = short.now.values;
  const first = nearHours(short, nowKey())[0]?.values ?? {};
  const todayRow = daily.find((d) => d.date === today);
  const n = normalFor(normals?.days ?? null, today);
  const t = Number(v.T1H);
  const y = short.yesterday?.diff;
  const vsYesterday = typeof y === "number" ? `<div class="now-vs">${yesterdayText(y)}</div>` : "";
  const airChip = (label: string, m: AirRes["pm10"]) => {
    if (!m) return "";
    const g = AIR_GRADES[m.grade] ?? { text: "–", cls: "" };
    return `<span class="chip air ${g.cls}">${label} ${esc(m.value)} · ${g.text}</span>`;
  };
  const brief = todaySummary(short, daily, today, nowKey());
  return `<section class="card now">
    ${brief ? `<p class="now-brief">${esc(brief)}</p>` : ""}
    <div class="now-main">
      <div class="now-icon">${ic(skyIcon(first.SKY, v.PTY !== "0" ? v.PTY : first.PTY))}</div>
      <div>
        <div class="now-temp">${deg(t)}</div>
        <div class="now-sky">${skyText(first.SKY, v.PTY !== "0" ? v.PTY : first.PTY)}</div>
        ${vsYesterday}
      </div>
    </div>
    <div class="now-range">최고 ${deg(todayRow?.tmax)} · 최저 ${deg(todayRow?.tmin)}${
      n ? `<span class="muted"> (평년 ${deg(n.taMax)} / ${deg(n.taMin)})</span>` : ""
    }</div>
    <div class="chips">
      <span class="chip">습도 ${esc(v.REH ?? "–")}%</span>
      <span class="chip">바람 ${esc(v.WSD ?? "–")}m/s</span>
      ${airChip("미세", air?.pm10 ?? null)}
      ${airChip("초미세", air?.pm25 ?? null)}
    </div>
    ${renderDustAhead(dust, today)}
  </section>`;
}

/** 미세먼지 예보 내일·모레 한 줄씩 */
function renderDustAhead(dust: DustFcstRes | null, today: string) {
  const days = dustAhead(dust, today);
  if (!days.length) return "";
  const chip = (label: string, g: string | null) =>
    g ? `<span class="chip air ${airTextCls(g)}">${label} ${esc(g)}</span>` : "";
  const rows = days
    .map((d) => `<div class="dust-day"><span class="dust-when">${dayLabel(d.date, today)}</span>${chip("미세", d.pm10)}${chip("초미세", d.pm25)}</div>`)
    .join("");
  return `<div class="dust-fcst" aria-label="미세먼지 예보 ${esc(dust!.region)}">${rows}</div>`;
}

/** 꽃가루 종류별 오늘·내일·모레. 제공 기간(봄 참나무·소나무, 가을 잡초류)이 아니면 줄 자체를 뺀다 */
function renderPollen(pollen: PollenRes | null | undefined, today: string) {
  if (pollen === undefined) return "";
  if (pollen === null) return `<p class="pollen-note">꽃가루 지수를 불러오지 못했어요</p>`;
  const rows = pollenRows(pollen, today);
  if (!rows.length) return "";
  const html = rows
    .map((r) => {
      const chips = r.days
        .map((d) => {
          const g = pollenGrade(d.grade);
          return `<span class="chip air ${g.cls}">${dayLabel(d.date, today)} ${g.text}</span>`;
        })
        .join("");
      return `<div class="dust-day"><span class="pollen-name">${esc(r.name)}</span>${chips}</div>`;
    })
    .join("");
  return `<div class="dust-fcst pollen" aria-label="꽃가루 위험 지수 ${esc(pollen.area)}"><div class="pollen-title">꽃가루</div>${html}</div>`;
}

/** 체감온도·자외선·일출몰·꽃가루 */
function renderLife(short: ShortRes | null, uv: UvRes | null, pollen: PollenRes | null | undefined, place: Place, today: string) {
  const tile = (label: string, value: string, note: string) =>
    `<div class="tile"><div class="t-name">${label}</div><div class="t-big">${value}</div><div class="t-note">${note}</div></div>`;

  const v = short?.now.values;
  const t = Number(v?.T1H);
  let feels = tile("체감", "–", "");
  if (v && Number.isFinite(t)) {
    const f = feelsLike(t, Number(v.REH), Number(v.WSD), Number(today.slice(5, 7)));
    const gap = Math.abs(Math.round(f.value) - Math.round(t));
    const note =
      f.reason === "wind" ? `바람에 ${gap}° 낮게` : f.reason === "humid" ? `습해서 ${gap}° 높게` : "기온과 비슷";
    feels = tile("체감", deg(f.value), note);
  }

  const hour = Number(nowKey().slice(8, 10));
  const s = uvSummary(uv, today, addDays(today, 1), hour);
  let uvTile = tile("자외선", "–", uv ? "" : "불러오지 못했어요");
  if (s) {
    const shown = s.now ?? s.max;
    const g = uvGrade(shown);
    const name = s.now === null ? `자외선 · ${s.day} 최고` : Math.round(s.max) > Math.round(shown) ? `자외선 · 최고 ${Math.round(s.max)}` : "자외선";
    const when = s.from === null ? "종일 낮음" : `${s.from === s.to ? s.from : `${s.from}~${s.to}`}시 선크림`;
    uvTile = tile(name, `${Math.round(shown)} <span class="chip air ${g.cls}">${g.text}</span>`, s.now === null ? `${s.day} ${when}` : when);
  }

  const sun = sunTimes(place.lat, place.lon, today);
  const sunTile = sun
    ? tile(
        "일출 · 일몰",
        `<span class="t-sun"><span class="t-k">일출</span>${clock(sun.rise)}</span><span class="t-sun"><span class="t-k">일몰</span>${clock(sun.set)}</span>`,
        `낮 ${Math.floor((sun.set - sun.rise) / 60)}시간 ${(sun.set - sun.rise) % 60}분`,
      )
    : "";

  const pollenHtml = renderPollen(pollen, today);
  // 제공 기간 밖이면 꽃가루를 부르지 않으니 출처도 뺀다
  const src = pollen?.season ? "자외선 Open-Meteo · 꽃가루 기상청" : "자외선 Open-Meteo";
  return card("생활", `<div class="tiles">${feels}${uvTile}${sunTile}</div>${pollenHtml}`, src);
}

/** KST 현재 시각 YYYYMMDDHH00 */
function nowKey() {
  const d = new Date(Date.now() + 9 * 3600_000).toISOString();
  return d.slice(0, 10).replace(/-/g, "") + d.slice(11, 13) + "00";
}

/** 특보·강수 임박 배너. 둘 다 없으면 아무것도 그리지 않는다. */
function renderAlerts(alerts: AlertsRes | null, short: ShortRes | null) {
  const rows: string[] = [];
  // 특보는 눌러서 발표·발효 시각, 기준, 기상청 특보 현황을 펼친다
  const more = (rule: string, times: string) =>
    `<div class="alert-more">${times ? `<p>${times}</p>` : ""}${rule ? `<p>기준: ${esc(rule)}</p>` : ""}<a href="${WARN_LINK}" target="_blank" rel="noopener">기상청 특보 현황 보기 ↗</a></div>`;
  const issued = kstTime(alerts?.issuedAt, true);
  const effective = kstTime(alerts?.effectiveAt, true);
  const times = [issued && `발표 ${issued}`, effective && `발효 ${effective}`].filter(Boolean).join(" · ");
  for (const w of alerts?.active ?? []) {
    rows.push(`<details class="alert ${w.level === "경보" ? "severe" : "warn"}" role="alert">
      <summary><b>${esc(w.name)}</b><span>${esc(w.areas.join(", "))}</span><i class="alert-chev" aria-hidden="true"></i></summary>
      ${more(warnRule(w.name, w.level), times)}
    </details>`);
  }
  for (const p of alerts?.preliminary ?? []) {
    rows.push(`<details class="alert pre"><summary><b>${esc(p.name)} 예비특보</b><span>${esc(p.when)} · ${esc(p.areas.join(", "))}</span><i class="alert-chev" aria-hidden="true"></i></summary>
      ${more(warnRule(p.name, null), issued && `발표 ${issued}`)}
    </details>`);
  }
  const rain = rainSoon(short, nowKey());
  // 비 소식은 누르면 시간별 카드로
  if (rain)
    rows.push(`<button class="alert rain" data-goto="hourly"><b>${rain.kind === "start" ? "☔ 비 소식" : "🌂 그침"}</b><span>${esc(rain.text)}</span><i class="alert-chev" aria-hidden="true"></i></button>`);
  return rows.length ? `<section class="alerts" aria-label="기상특보와 강수 알림">${rows.join("")}</section>` : "";
}

function renderHourly(short: ShortRes | null) {
  if (!short) return card("시간별", failed("시간별 예보"));
  // 현재 시각 이후 24시간
  const key = nowKey();
  return card("시간별", hourlyBody(nearHours(short, key).slice(0, 24)), "기상청 초단기·단기예보");
}

/** 최저~최고 막대. lo/hi는 전체 축 범위. */
function bar(min: number | null, max: number | null, lo: number, hi: number, cls = "") {
  if (min === null || max === null) return `<div class="bar" aria-hidden="true"></div>`;
  const span = hi - lo || 1;
  const left = ((min - lo) / span) * 100;
  const width = Math.max(((max - min) / span) * 100, 2);
  return `<div class="bar" aria-hidden="true"><i class="${cls}" style="left:${left}%;width:${width}%"></i></div>`;
}

/** 10일 예보 한 날을 펼친 내용. 단기예보 날짜는 그날 시간별, 중기는 오전·오후 */
function dayDetail(d: DailyRow, short: ShortRes | null, mid: MidRes | null, today: string) {
  const compact = d.date.replace(/-/g, "");
  const key = nowKey();
  const hours = (!short ? [] : d.date === today ? nearHours(short, key) : short.forecast.hours).filter((h) => h.date === compact);
  if (hours.length)
    return `<div class="hours day-hours" tabindex="0" role="region" aria-label="${esc(dayLabel(d.date, today))} 시간별 예보, 옆으로 넘겨 보기">${hourCells(hours, "temp", d.date === today)}</div>`;
  const m = mid?.days.find((x) => addDays(isoFromCompact(mid.tmFc.slice(0, 8)), x.dayOffset) === d.date);
  if (!m) return `<p class="empty">자세한 예보가 아직 없어요.</p>`;
  const half = (label: string, wf: string | null, pop: number | null) =>
    `<div class="half"><span class="half-k">${label}</span>${ic(wfIcon(wf))}<span>${esc(wf ?? "–")}</span><span class="half-pop">${pop !== null ? `비 ${pop}%` : ""}</span></div>`;
  return `<div class="halves">${half("오전", m.wfAm, m.popAm)}${half("오후", m.wfPm, m.popPm)}</div>`;
}

function renderDaily(daily: DailyRow[], today: string, short: ShortRes | null, mid: MidRes | null) {
  if (daily.length === 0) return card("10일 예보", failed("일별 예보"));
  const temps = daily.flatMap((d) => [d.tmin, d.tmax]).filter((t): t is number => t !== null);
  const lo = Math.min(...temps);
  const hi = Math.max(...temps);
  const rows = daily
    .map(
      (d) => `<details class="day-x"><summary class="day">
        <div class="d-label">${dayLabel(d.date, today)}<span>${shortDate(d.date)}</span></div>
        <div class="d-icon">${ic(d.icon)}</div>
        <div class="d-pop">${d.pop && d.pop >= 20 ? `<span class="drop" aria-hidden="true"></span>${d.pop}%` : ""}</div>
        <div class="d-min">${deg(d.tmin)}</div>
        ${bar(d.tmin, d.tmax, lo, hi)}
        <div class="d-max">${deg(d.tmax)}</div>
      </summary>${dayDetail(d, short, mid, today)}</details>`,
    )
    .join("");
  const compare = `<button class="cmp-open"><span aria-hidden="true">⇄</span> 다른 곳과 비교</button>`;
  return card("10일 예보", rows + compare, "날짜를 누르면 자세히");
}

function renderTrend(ens: EnsembleRes | null, normals: NormalsRes | null, today: string) {
  const trends = buildTrends(ens, normals?.days ?? null, today);
  if (trends.length === 0) return "";
  const MAX = 5; // 막대 끝 = ±5℃
  const rows = trends
    .map((t) => {
      const w = (Math.min(Math.abs(t.anomaly), MAX) / MAX) * 50;
      const side = t.anomaly >= 0 ? `left:50%` : `right:50%`;
      return `<div class="trend">
        <div class="t-label">${t.label}<span>${shortDate(t.from)}~${shortDate(t.to)}</span></div>
        <div class="t-text">${trendText(t.anomaly)}</div>
        <div class="t-value">${t.anomaly > 0 ? "+" : ""}${t.anomaly.toFixed(1)}℃</div>
        <div class="t-bar" aria-hidden="true"><i class="${t.anomaly >= 0 ? "warm" : "cold"}" style="${side};width:${w}%"></i></div>
      </div>`;
    })
    .join("");
  return card("평년 대비", rows, "예측 모델 평균 기준 · 참고용");
}

/** 그래프의 표 보기. 중앙값과 80% 범위를 숫자로. */
function rangeRow(r: RangeRow, today: string) {
  const cell = (label: string, b: RangeRow["tmax"]) =>
    `<div class="r-cell"><span class="sr-only">${label} </span>${deg(b.p50)}<span>${deg(b.p10)}~${deg(b.p90)}</span></div>`;
  return `<div class="range">
    <div class="d-label">${dayLabel(r.date, today)}<span>${shortDate(r.date)}</span></div>
    <div class="r-rain">${r.rainRatio >= 0.2 ? `<span class="drop" aria-hidden="true"></span>${Math.round(r.rainRatio * 100)}%` : ""}</div>
    ${cell("최저", r.tmin)}${cell("최고", r.tmax)}
    <div class="r-normal">${r.normal ? `${deg(r.normal.taMin)}~${deg(r.normal.taMax)}` : "–"}</div>
  </div>`;
}

function renderRange(range: RangeRow[], today: string) {
  if (range.length === 0) return card("먼 날짜", failed("장기 예측"));
  const ecmwf = range.filter((r) => r.model === "ECMWF");
  const gfs = range.filter((r) => r.model === "GFS");
  const section = (rows: RangeRow[], title: string) =>
    rows.length
      ? `<div class="r-model">${shortDate(rows[0].date)}~${shortDate(rows[rows.length - 1].date)} · ${title}</div>${rows
          .map((r) => rangeRow(r, today))
          .join("")}`
      : "";
  shownRange = range;
  const legend = `<div class="legend" aria-hidden="true"><span><i class="lg-line hi"></i>최고</span><span><i class="lg-line lo"></i>최저</span><span><i class="lg-q50"></i>절반 확률</span><span><i class="lg-q80"></i>10번 중 8번</span><span><i class="lg-normal"></i>평년</span></div>`;
  const chart = `<div class="fan"><div class="readout" aria-live="polite"><span class="ro-sub">${FAN_HINT}</span></div>${fanSvg(range)}</div>`;
  const ecmwfN = ecmwf[0]?.members;
  const note = `<p class="fan-note">띠가 넓을수록 예측이 엇갈려요.${ecmwfN ? ` 유럽 모델 ${ecmwfN}개` : ""}${
    gfs.length ? ` · 미국 모델 ${gfs[0].members}개` : ""
  } 시나리오 기준.</p>`;
  const list = `<details class="more"><summary>날짜별 숫자 보기</summary><div class="range r-head" aria-hidden="true"><span></span><span>비</span><span>최저</span><span>최고</span><span>평년</span></div>${section(ecmwf, "유럽 모델 · 신뢰도 낮음")}${section(
    gfs,
    "미국 모델 · 참고용",
  )}</details>`;
  return card("먼 날짜", legend + chart + list.replace("</summary>", `</summary>${note}`), "정확한 값 대신 범위");
}

/** 예보 비교: 기상청 시간별과 유럽·미국 모델을 한 시간축에 */
function renderSources(short: ShortRes | null, models: SourcesRes | null, today: string) {
  const v = buildSources(short, models, nowKey());
  shownSources = v && { v, today };
  if (!v) return card("예보 비교", failed("예보 비교"));
  return card("예보 비교", sourcesBody(v, today, models === null), "엇갈리면 불확실해요");
}

let shownSources: { v: SourcesView; today: string } | null = null;
bindSources(app, () => shownSources);

/** 먼 날짜 그래프가 지금 그리고 있는 행. 툴팁이 참조한다. */
let shownRange: RangeRow[] = [];
bindFan(app, () => shownRange);

let places = loadPlaces();
let layout = loadLayout();
let selection = loadSelection(places);
/** 위치를 연달아 바꿀 때 늦게 도착한 이전 응답을 버린다 */
let loadId = 0;

function header(name: string, note: string) {
  return `<header class="top">
    <button class="loc" aria-haspopup="dialog" aria-label="위치 ${esc(name)}, 바꾸기"><h1>${esc(name)}</h1><span aria-hidden="true">▾</span></button>
    <span class="top-right"><span class="muted">${esc(note)}</span><button class="refresh" aria-label="새로고침"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.34-5.66M20 4v5h-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button><button class="settings" aria-haspopup="dialog" aria-label="설정">${GEAR_ICON}</button></span>
  </header>`;
}

/** 선택된 위치. 현재 위치를 못 얻으면 마지막 현재 위치나 첫 저장 지역으로 대신한다.
 *  현재 위치의 지명(Nominatim)은 기다리지 않고 named로 따로 넘긴다. 날씨 요청은 좌표만 있으면 된다. */
async function resolvePlace(): Promise<{ place: Place; note: string; named?: Promise<string> }> {
  if (selection !== "gps") return { place: places[selection], note: "" };
  try {
    const { lat, lon } = await currentPosition();
    const last = lastGps();
    // 거의 같은 자리(같은 API 쿼리)면 지난 지명을 먼저 쓴다
    const same = last !== null && placeQuery(last) === placeQuery({ name: "", lat, lon });
    const place = { name: same ? last.name : "현재 위치", lat, lon };
    const named = reverseName(lat, lon).then((n) => {
      saveGps({ ...place, name: n || place.name });
      return n;
    });
    return { place, note: "", named };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "위치를 찾지 못했어요";
    const last = lastGps();
    return last ? { place: last, note: `${msg} · 마지막 위치` } : { place: places[0], note: msg };
  }
}

interface Data {
  short: ShortRes | null;
  mid: MidRes | null;
  air: AirRes | null;
  normals: NormalsRes | null;
  alerts: AlertsRes | null;
  uv: UvRes | null;
  dust: DustFcstRes | null;
  models: SourcesRes | null;
  /** undefined = 저장본 없음(그리지 않음), null = 실패 */
  pollen?: PollenRes | null;
}

/** 앙상블(먼 날짜·평년 대비) 칸. 가장 느린 응답이라 나머지를 먼저 그리고 나중에 채운다 */
function renderEns(ens: EnsembleRes | null, data: Data, today: string) {
  const daily = buildDaily(data.short, data.mid, today);
  const lastFixed = daily.length ? daily[daily.length - 1].date : addDays(today, 10);
  const range = buildRange(ens, lastFixed, data.normals?.days ?? null);
  return { trend: renderTrend(ens, data.normals, today), range: renderRange(range, today) };
}

/** 앙상블 칸 두 개(평년 대비·먼 날짜) */
const ensSlots = () => app.querySelectorAll<HTMLElement>(".slot.ens");

function fillEns(ens: EnsembleRes | null, data: Data, today: string) {
  const html = renderEns(ens, data, today);
  ensSlots().forEach((s) => (s.innerHTML = html[s.dataset.ens as "trend" | "range"]));
}

function staleNote(since: number | null) {
  if (since === null) return "";
  const offline = navigator.onLine ? "연결 실패" : "오프라인";
  return `<p class="stale" role="status">${offline} · ${esc(savedLabel(since))}에 받은 날씨를 보여주고 있어요.</p>`;
}

/** 화면 전체. ens가 undefined면 앙상블 칸을 비워 두고(지금 있는 칸은 유지) 나중에 fillEns로 채운다 */
function render(place: Place, gps: boolean, note: string, data: Data, ens: EnsembleRes | null | undefined, since: number | null) {
  const { short, air, dust } = data;
  const today = kstToday();
  const daily = buildDaily(short, data.mid, today);
  const updated = fetchedAt ? `${kstTime(fetchedAt)} 업데이트` : "";
  // 같은 위치를 다시 그릴 때는 레이더 지도와 아직 못 받은 앙상블 칸을 옮겨 붙여 다시 만들지 않는다
  const q = placeQuery(place);
  const oldRadar = radarAt === q ? app.querySelector(".card.radar") : null;
  const oldEns = ens === undefined && ensAt === q ? new Map([...ensSlots()].map((s) => [s.dataset.ens, [...s.childNodes]])) : null;
  const ensHtml = ens === undefined ? { trend: "", range: "" } : renderEns(ens, data, today);
  app.innerHTML = [
    header(place.name, note || updated),
    pager(),
    `<div class="slot stale-slot">${staleNote(since)}</div>`,
    renderAlerts(data.alerts, short),
    arrange(layout, {
      now: renderNow(short, air, dust, daily, data.normals, today),
      life: renderLife(short, data.uv, data.pollen, place, today),
      hourly: renderHourly(short),
      radar: radarCard(),
      daily: renderDaily(daily, today, short, data.mid),
      sources: renderSources(short, data.models, today),
      trend: `<div class="slot ens" data-ens="trend">${ensHtml.trend}</div>`,
      range: `<div class="slot ens" data-ens="range">${ensHtml.range}</div>`,
    }),
    `<footer class="muted">기상청 · 에어코리아${air ? ` ${esc(air.station)} 측정소${air.dataTime ? `(${esc(air.dataTime.slice(11))} 측정)` : ""}` : ""}${dust ? `, ${esc(dust.region)} 권역 예보` : ""} · Open-Meteo(ECMWF, GFS) · RainViewer · 평년 1991~2020</footer>`,
  ].join("");
  if (oldEns) ensSlots().forEach((s) => s.replaceChildren(...(oldEns.get(s.dataset.ens) ?? [])));
  else ensAt = ens === undefined ? null : q;
  if (oldRadar) app.querySelector(".card.radar")!.replaceWith(oldRadar);
  else {
    mountRadar(app.querySelector<HTMLElement>(".card.radar"), place.lat, place.lon);
    radarAt = q;
  }
}

/** 지금 화면 날씨를 받은 시각(저장본이면 저장 시각). 머리글에 보인다 */
let fetchedAt: number | null = null;

/** 위치 순서(현재 위치, 저장 지역…). 좌우로 밀어 옮긴다 */
const selections = (): Selection[] => ["gps", ...places.map((_, i) => i)];

/** 지금 몇 번째 위치인지 점으로. 밀어서 바꿀 수 있다는 표시 */
function pager() {
  const keys = selections();
  const at = keys.indexOf(selection);
  return `<div class="pager" aria-hidden="true">${keys.map((k, i) => `<i class="${i === at ? "on" : ""}${k === "gps" ? " gps" : ""}"></i>`).join("")}</div>`;
}

/** 잠깐 떴다 사라지는 안내 */
function toast(text: string) {
  document.querySelector(".toast")?.remove();
  const el = document.createElement("div");
  el.className = "toast";
  el.setAttribute("role", "status");
  el.textContent = text;
  document.body.append(el);
  setTimeout(() => el.remove(), 2500);
}

/** 지금 화면의 레이더·앙상블 칸이 어느 위치(쿼리) 것인지 */
let radarAt: string | null = null;
let ensAt: string | null = null;

/** 머리글에 진행 중 표시 */
function markLoading() {
  app.querySelector(".top .muted")!.textContent = "새로고침 중…";
  app.querySelector(".refresh")?.classList.add("spin");
}

/** 저장본만으로 바로 그린다. 시간별 예보 저장본이 없으면 그리지 않는다 */
function paintSaved(place: Place, gps: boolean): boolean {
  const q = placeQuery(place);
  const saved = <T,>(path: string) => load<T>(`${path}?${q}`)?.data ?? null;
  const short = saved<ShortRes>("/api/short");
  if (!short) return false;
  const data: Data = {
    short,
    mid: saved<MidRes>("/api/mid"),
    air: saved<AirRes>("/api/air"),
    normals: saved<NormalsRes>("/api/normals"),
    alerts: saved<AlertsRes>("/api/alerts"),
    uv: saved<UvRes>("/api/uv"),
    dust: saved<DustFcstRes>("/api/dustfcst"),
    models: load<SourcesRes>(`/api/ensemble?view=models&${q}`)?.data ?? null,
    pollen: saved<PollenRes>("/api/pollen") ?? undefined,
  };
  fetchedAt = load(`/api/short?${q}`)?.savedAt ?? null;
  render(place, gps, "", data, saved<EnsembleRes>("/api/ensemble"), null);
  return true;
}

/** 앱을 연 첫 화면의 시간(ms, 페이지 시작 기준). 한 번만 남긴다 */
let perf: { saved?: number; fresh?: number; ens?: number; gps: boolean } | null = null;
const ms = () => Math.round(performance.now());

function sendPerf(staleShown: boolean) {
  if (!perf) return;
  logEvent("perf", { ...perf, stale: staleShown, standalone: standalone() });
  perf = null;
}

/** 저장본으로 대신 그렸을 때 언제 받은 것이었는지 */
function logStale(view: "home" | "compare", since: number | null) {
  if (since === null) return;
  logEvent("stale", { view, ageMin: Math.round((Date.now() - since) / 60_000), online: navigator.onLine });
}

/** keep이면 지금 화면을 지우지 않고 머리글에만 진행 중을 표시한다(새로고침·복귀).
 *  처음 열 때도 저장본이 있으면 먼저 그려 두고 위치·네트워크 응답을 기다린다. */
async function main(keep = false) {
  const id = ++loadId;
  loadedAt = Date.now();
  const sel = selection;
  const gps = sel === "gps";
  let painted = keep && app.querySelector(".card") !== null;
  if (!painted) {
    const guess = sel === "gps" ? lastGps() : places[sel];
    painted = guess !== null && paintSaved(guess, gps);
    if (painted && perf) perf.saved = ms();
  }
  if (painted) markLoading();
  else app.innerHTML = header(sel === "gps" ? "현재 위치" : places[sel].name, "불러오는 중…");

  const { place, note, named } = await resolvePlace();
  if (id !== loadId) return;
  shown = { place, gps };
  if (!painted) app.innerHTML = header(place.name, note || "불러오는 중…");
  const q = placeQuery(place);
  const stale: Stale = { since: null };
  let ens: EnsembleRes | null | undefined;
  const ensP = get<EnsembleRes>(`/api/ensemble?${q}`, stale).then((v) => (ens = v));
  const [short, mid, air, normals, alerts, uv, dust, models, pollen] = await Promise.all([
    get<ShortRes>(`/api/short?${q}`, stale),
    get<MidRes>(`/api/mid?${q}`, stale),
    get<AirRes>(`/api/air?${q}`, stale),
    get<NormalsRes>(`/api/normals?${q}`, stale),
    get<AlertsRes>(`/api/alerts?${q}`, stale),
    get<UvRes>(`/api/uv?${q}`, stale),
    get<DustFcstRes>(`/api/dustfcst?${q}`, stale),
    get<SourcesRes>(`/api/ensemble?view=models&${q}`, stale),
    get<PollenRes>(`/api/pollen?${q}`, stale),
  ]);
  if (id !== loadId) return;
  fetchedAt = stale.since ?? Date.now();
  const data: Data = { short, mid, air, normals, alerts, uv, dust, models, pollen };
  // 지명이 이미 왔으면 바로 쓰고, 아니면 받는 대로 머리글만 바꾼다
  const setName = (n: string) => {
    if (!n || id !== loadId) return;
    place.name = n;
    const h1 = app.querySelector(".loc h1");
    if (h1) h1.textContent = n;
    app.querySelector(".loc")?.setAttribute("aria-label", `위치 ${n}, 바꾸기`);
  };
  await Promise.race([named?.then(setName), Promise.resolve()]);
  showingStale = stale.since !== null;
  render(place, gps, note, data, ens, stale.since);
  logStale("home", stale.since);
  if (perf) perf.fresh = ms();
  if (ens === undefined) markLoading();
  else if (perf) {
    perf.ens = perf.fresh;
    sendPerf(stale.since !== null);
  }
  named?.then(setName);
  syncPush(place, gps).catch(() => undefined);

  if (ens !== undefined) return;
  await ensP;
  if (id !== loadId) return;
  fillEns(ens ?? null, data, kstToday());
  if (perf) {
    perf.ens = ms();
    sendPerf(stale.since !== null);
  }
  ensAt = q;
  showingStale = stale.since !== null;
  app.querySelector(".slot.stale-slot")!.innerHTML = staleNote(stale.since);
  app.querySelector(".top .muted")!.textContent = note || `${kstTime(fetchedAt)} 업데이트`;
  app.querySelector(".refresh")?.classList.remove("spin");
}

app.addEventListener("change", (e) => {
  const cmp = (e.target as HTMLElement).closest<HTMLSelectElement>("select[data-cmp]");
  if (!cmp) return;
  const pair = [...comparePair()] as [CompareKey, CompareKey];
  pair[Number(cmp.dataset.cmp)] = cmp.value;
  savePair(pair);
  showCompare();
});

/** 지금 화면의 위치(알림 기준 바꾸기용) */
let shown: { place: Place; gps: boolean } | null = null;

const shownKey = () => (selection === "gps" ? "gps" : placeQuery(places[selection]));

/** 지금 보고 있는 화면(일반·비교)을 다시 그린다 */
const reload = (keep = false) => (view === "compare" ? showCompare(keep) : main(keep));

/** 날씨를 다시 받고, 새 앱 버전도 함께 확인한다 */
function refresh(how: "button" | "pull" | "retry") {
  logEvent("usage", { what: "refresh", how });
  checkForUpdate();
  const done = reload(true);
  const id = loadId;
  done.then(() => {
    if (id !== loadId) return;
    toast(showingStale ? "새로 받지 못했어요. 저장된 날씨를 보여드려요" : "날씨를 새로 받았어요");
  });
}

/** 화면 종류. 비교는 #compare로 열어 뒤로 가기(스와이프)로 닫힌다. */
let view: "home" | "compare" = location.hash === "#compare" ? "compare" : "home";

const currentKey = (): CompareKey => (selection === "gps" ? "gps" : keyOf(places[selection]));
const comparePair = () => resolvePair(loadPair(), places, currentKey());

/** 비교 키 → 위치. 현재 위치를 못 얻으면 마지막 현재 위치, 그것도 없으면 첫 저장 지역. */
async function placeOf(key: CompareKey): Promise<Place> {
  if (key !== "gps") return places.find((p) => keyOf(p) === key) ?? places[0];
  try {
    // 열 머리는 "현재 위치"로 충분하다. 지명 조회(Nominatim)를 기다리지 않는다.
    return { name: "현재 위치", ...(await currentPosition()) };
  } catch {
    return lastGps() ?? places[0];
  }
}

function compareHeader(note: string) {
  return `<header class="top">
    <button class="back" aria-label="두 곳 비교 닫기"><span aria-hidden="true">‹</span><h1>두 곳 비교</h1></button>
    <span class="top-right"><span class="muted">${esc(note)}</span><button class="refresh" aria-label="새로고침"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.34-5.66M20 4v5h-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button></span>
  </header>`;
}

/** 두 곳 비교. 단기·중기·미세먼지만 받는다(장기·평년·자외선은 비교에 안 쓴다). */
async function showCompare(keep = false) {
  const id = ++loadId;
  loadedAt = Date.now();
  shown = null;
  // 일반 화면의 레이더·앙상블 칸은 지워지므로 돌아갈 때 새로 그리게 한다
  radarAt = ensAt = null;
  const inPlace = keep && app.querySelector(".card.cmp") !== null;
  if (inPlace) {
    app.querySelector(".top .muted")!.textContent = "새로고침 중…";
    app.querySelector(".refresh")?.classList.add("spin");
  } else app.innerHTML = compareHeader("불러오는 중…");
  const pair = comparePair();
  const [pa, pb] = await Promise.all(pair.map(placeOf));
  if (id !== loadId) return;
  const stale: Stale = { since: null };
  const side = async (place: Place): Promise<Side> => {
    const q = placeQuery(place);
    const [short, mid, air] = await Promise.all([
      get<ShortRes>(`/api/short?${q}`, stale),
      get<MidRes>(`/api/mid?${q}`, stale),
      get<AirRes>(`/api/air?${q}`, stale),
    ]);
    return { place, short, mid, air };
  };
  const [a, b] = await Promise.all([side(pa), side(pb)]);
  if (id !== loadId) return;
  showingStale = stale.since !== null;
  logStale("compare", stale.since);
  const offline = navigator.onLine ? "연결 실패" : "오프라인";
  const staleNote =
    stale.since === null ? "" : `<p class="stale" role="status">${offline} · ${esc(savedLabel(stale.since))}에 받은 날씨를 보여주고 있어요.</p>`;
  const options = [{ key: "gps", name: "현재 위치" }, ...places.map((p) => ({ key: keyOf(p), name: p.name }))];
  app.innerHTML = [
    compareHeader(a.air?.dataTime ? `${a.air.dataTime.slice(11)} 기준` : ""),
    staleNote,
    compareView(a, b, pair, options, nowKey(), kstToday()),
    `<footer class="muted">기상청 · 에어코리아</footer>`,
  ].join("");
}

function openCompare() {
  logEvent("usage", { what: "compare" });
  view = "compare";
  history.pushState({ compare: true }, "", "#compare");
  scrollTo(0, 0);
  showCompare();
}

function closeCompare() {
  // 앱 안에서 연 비교면 뒤로 가기로 닫아 기록을 남기지 않는다
  if (history.state?.compare) return history.back();
  history.replaceState(null, "", location.pathname + location.search);
  view = "home";
  main();
}

window.addEventListener("popstate", () => {
  const next = location.hash === "#compare" ? "compare" : "home";
  if (next === view) return;
  view = next;
  reload();
});

app.addEventListener("click", async (e) => {
  const t = e.target as HTMLElement;
  if (t.closest(".refresh, .retry")) return refresh(t.closest(".retry") ? "retry" : "button");
  if (t.closest(".cmp-open")) return openCompare();
  const tab = t.closest<HTMLElement>(".h-tab");
  if (tab) {
    logEvent("usage", { what: "hourly_tab", tab: tab.dataset.tab });
    return switchTab(tab.closest(".card")!, tab.dataset.tab as Tab);
  }
  const go = t.closest<HTMLElement>("[data-goto]");
  if (go) return app.querySelector(`.slot[data-card="${go.dataset.goto}"] .card`)?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  if ((e.target as HTMLElement).closest(".back")) return closeCompare();
  if ((e.target as HTMLElement).closest(".settings") && shown)
    return openSettings({
      ...shown,
      layout: () => layout,
      onLayout: (next) => {
        logEvent("usage", { what: "layout", hidden: next.hidden, reordered: next.order.join() !== layout.order.join() });
        layout = next;
        saveLayout(layout);
        applyLayout(app, layout);
      },
    });
  if (!(e.target as HTMLElement).closest(".loc")) return;
  openPicker({ places, selection }, (next) => {
    const before = shownKey();
    savePlaces(next.places);
    // 다 지우면 기본 위치(서울)로 돌아간다
    places = loadPlaces();
    selection = next.places.length ? next.selection : 0;
    saveSelection(selection);
    if (shownKey() !== before) {
      logEvent("usage", { what: "place", to: selection === "gps" ? "gps" : "saved", saved: places.length, by: "picker" });
      main();
    }
    return { places, selection };
  }, openCompare);
});

/** 맨 위에서 아래로 당겼다 놓으면 새로고침. 홈 화면 앱에는 브라우저의 당겨서 새로고침이 없다. */
function bindPull() {
  const PULL = 70;
  const tip = document.createElement("div");
  tip.className = "pull";
  tip.setAttribute("aria-hidden", "true");
  document.body.prepend(tip);
  let start: { x: number; y: number } | null = null;
  let ready = false;
  const reset = () => {
    start = null;
    ready = false;
    tip.style.transform = "";
    tip.className = "pull";
  };
  document.addEventListener(
    "touchstart",
    (e) => {
      // 가로 스크롤 영역·위치 시트에서는 당기기를 받지 않는다
      if (window.scrollY > 0 || e.touches.length > 1 || (e.target as HTMLElement).closest(".hours, .fan, .vs, .sheet")) return;
      start = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    },
    { passive: true },
  );
  document.addEventListener(
    "touchmove",
    (e) => {
      if (!start) return;
      const dy = e.touches[0].clientY - start.y;
      const dx = e.touches[0].clientX - start.x;
      if (dy <= 0 || Math.abs(dx) > dy) return reset();
      const d = Math.min(dy * 0.5, PULL + 20);
      ready = d >= PULL;
      tip.style.transform = `translate(-50%, ${d}px)`;
      tip.className = ready ? "pull on ready" : "pull on";
    },
    { passive: true },
  );
  document.addEventListener("touchend", () => {
    if (ready) refresh("pull");
    reset();
  });
  document.addEventListener("touchcancel", reset);
}

/** 본문을 좌우로 밀면 이전·다음 위치로. 가로 스크롤 영역·지도·시트와 화면 왼쪽 끝(뒤로 가기 제스처)은 뺀다 */
function bindSwipe() {
  let start: { x: number; y: number; at: number } | null = null;
  document.addEventListener(
    "touchstart",
    (e) => {
      start = null;
      const x = e.touches[0].clientX;
      if (view !== "home" || e.touches.length > 1 || x < 24 || x > innerWidth - 24) return;
      if ((e.target as HTMLElement).closest(".hours, .fan, .vs, .radar-map, .radar-bar, .sheet, input, select")) return;
      start = { x, y: e.touches[0].clientY, at: Date.now() };
    },
    { passive: true },
  );
  document.addEventListener("touchend", (e) => {
    if (!start) return;
    const dx = e.changedTouches[0].clientX - start.x;
    const dy = e.changedTouches[0].clientY - start.y;
    const quick = Date.now() - start.at < 600;
    start = null;
    if (!quick || Math.abs(dx) < 70 || Math.abs(dy) > Math.abs(dx) / 2) return;
    const keys = selections();
    const next = keys[keys.indexOf(selection) + (dx < 0 ? 1 : -1)];
    if (next === undefined) return;
    selection = next;
    saveSelection(selection);
    logEvent("usage", { what: "place", to: selection === "gps" ? "gps" : "saved", saved: places.length, by: "swipe" });
    main();
  });
}

prune();
initTelemetry();
// iOS는 user-scalable=no를 무시하므로 핀치 확대를 직접 막음. 레이더 지도는 두 손가락 확대 유지
for (const t of ["gesturestart", "gesturechange"]) {
  document.addEventListener(t, (e) => {
    if (!(e.target as Element | null)?.closest?.(".radar-map")) e.preventDefault();
  }, { passive: false });
}
// 앱을 열 때마다 한 번: 어떤 환경·설정으로 쓰는지(저장 위치 수, 숨긴 카드)
logEvent("usage", { what: "open", standalone: standalone(), gps: selection === "gps", saved: places.length, hidden: layout.hidden, view });
if (view === "home") perf = { gps: selection === "gps" };
let loadedAt = Date.now();
reload();
initUpdates();
bindPull();
bindSwipe();
// 연결이 돌아오면 새로 받는다
window.addEventListener("online", () => showingStale && reload(true));

// 홈 화면 앱은 백그라운드에서 오래 살아 있으므로, 돌아왔을 때 10분이 지났으면 다시 불러온다
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && Date.now() - loadedAt > 10 * 60_000) reload(true);
});
