// 화면용 데이터 가공. DOM에 의존하지 않아 테스트에서 직접 쓴다.
import type { DustFcstRes, EnsembleDay, EnsembleRes, MidRes, NormalDay, ShortRes } from "./types";

const KST_OFFSET_MS = 9 * 3600_000;

/** KST 기준 오늘 (YYYY-MM-DD). */
export function kstToday(now = new Date()): string {
  return new Date(now.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
}

export function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400_000);
}

/** YYYYMMDD → YYYY-MM-DD */
export const isoFromCompact = (s: string) => `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

export function dayLabel(iso: string, today: string): string {
  const diff = daysBetween(today, iso);
  if (diff === 0) return "오늘";
  if (diff === 1) return "내일";
  if (diff === 2) return "모레";
  return WEEKDAYS[new Date(`${iso}T00:00:00Z`).getUTCDay()];
}

export function shortDate(iso: string): string {
  return `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
}

type Hour = ShortRes["forecast"]["hours"][number];

// 초단기실황·초단기예보 카테고리 → 단기예보 카테고리. 초단기에는 강수확률(POP)이 없다
const ULTRA_TO_VILAGE: Record<string, string> = { T1H: "TMP", RN1: "PCP", SKY: "SKY", PTY: "PTY", REH: "REH", WSD: "WSD", VEC: "VEC" };

function overlay(values: Record<string, string>, src: Record<string, string>) {
  for (const [from, to] of Object.entries(ULTRA_TO_VILAGE)) {
    const x = src[from];
    if (x !== undefined && x !== "") values[to] = x;
  }
}

/**
 * nowKey(KST YYYYMMDDHH00) 이후 시간별 예보. 단기예보는 3시간마다 발표라 발표 뒤 시작된 비를 놓치므로
 * 앞 6시간은 매시 갱신되는 초단기예보로, 지금 칸은 초단기실황으로 덮어쓴다.
 * 최신 단기예보에 지금 시각 칸이 없으면(발표 시각 칸은 빠진다) 실황으로 만들어 앞에 붙인다.
 */
export function nearHours(short: ShortRes, nowKey: string): Hour[] {
  const ultra = new Map((short.soon?.hours ?? []).map((h) => [h.date + h.time, h.values]));
  const now = short.now.values;
  const hours = short.forecast.hours.filter((h) => h.date + h.time >= nowKey);
  if (hours[0]?.date + hours[0]?.time !== nowKey && now.T1H !== undefined && now.T1H !== "")
    hours.unshift({ date: nowKey.slice(0, 8), time: nowKey.slice(8, 12), values: {} });
  return hours.map((h) => {
    const key = h.date + h.time;
    const u = ultra.get(key);
    if (!u && key !== nowKey) return h;
    const values = { ...h.values };
    if (u) overlay(values, u);
    if (key === nowKey) overlay(values, now); // 실황에는 SKY가 없어 초단기예보 값이 남는다
    return { ...h, values };
  });
}

/** 단기예보 SKY(하늘)·PTY(강수형태) 코드 → 아이콘 */
export function skyIcon(sky?: string, pty?: string): string {
  switch (pty) {
    case "1":
    case "5": // 빗방울(초단기)
      return "🌧️";
    case "2":
    case "6": // 빗방울·눈날림(초단기)
      return "🌨️";
    case "3":
    case "7": // 눈날림(초단기)
      return "❄️";
    case "4":
      return "🌦️";
  }
  if (sky === "4") return "☁️";
  if (sky === "3") return "⛅";
  return "☀️";
}

export function skyText(sky?: string, pty?: string): string {
  const ptyText: Record<string, string> = { "1": "비", "2": "비/눈", "3": "눈", "4": "소나기", "5": "빗방울", "6": "빗방울·눈날림", "7": "눈날림" };
  if (pty && ptyText[pty]) return ptyText[pty];
  if (sky === "4") return "흐림";
  if (sky === "3") return "구름많음";
  return "맑음";
}

/** 중기예보 날씨 문구 → 아이콘 */
export function wfIcon(wf: string | null): string {
  if (!wf) return "·";
  if (wf.includes("소나기")) return "🌦️";
  if (wf.includes("비") && wf.includes("눈")) return "🌨️";
  if (wf.includes("눈")) return "❄️";
  if (wf.includes("비")) return "🌧️";
  if (wf.includes("흐림")) return "☁️";
  if (wf.includes("구름")) return "⛅";
  return "☀️";
}

export interface DailyRow {
  date: string;
  icon: string;
  tmin: number | null;
  tmax: number | null;
  pop: number | null;
  source: "단기" | "중기";
}

/** 단기예보 시간별 → 날짜별 최저/최고·최대 강수확률·대표 하늘 */
export function dailyFromShort(hours: ShortRes["forecast"]["hours"], extremes: ShortRes["forecast"]["extremes"] = {}): DailyRow[] {
  const byDate = new Map<string, ShortRes["forecast"]["hours"]>();
  for (const h of hours) {
    const list = byDate.get(h.date) ?? [];
    list.push(h);
    byDate.set(h.date, list);
  }
  // 23시 발표분처럼 오늘 시각이 하나도 안 남은 날도 보충한 최저·최고로 행은 만든다
  const bare: DailyRow[] = Object.entries(extremes)
    .filter(([date, e]) => !byDate.has(date) && e.TMN && e.TMX)
    .map(([date, e]) => ({ date: isoFromCompact(date), icon: "·", tmin: Number(e.TMN), tmax: Number(e.TMX), pop: null, source: "단기" as const }));
  return [...bare, ...[...byDate.entries()]
    // 예보 끝자락처럼 몇 시간만 있는 날은 최저/최고가 왜곡되므로 뺀다
    .filter(
      ([date, list]) =>
        list.length >= 6 || ((list.some((h) => h.values.TMN) || extremes[date]?.TMN) && (list.some((h) => h.values.TMX) || extremes[date]?.TMX)),
    )
    .map(([date, list]) => {
    const temps = list.map((h) => Number(h.values.TMP)).filter(Number.isFinite);
    const tmn = list.find((h) => h.values.TMN)?.values.TMN ?? extremes[date]?.TMN;
    const tmx = list.find((h) => h.values.TMX)?.values.TMX ?? extremes[date]?.TMX;
    const pops = list.map((h) => Number(h.values.POP)).filter(Number.isFinite);
    // 비·눈이 한 번이라도 있으면 그걸 대표로, 아니면 낮 12시(없으면 첫 시각) 하늘
    const wet = list.find((h) => h.values.PTY && h.values.PTY !== "0");
    const rep = wet ?? list.find((h) => h.time === "1200") ?? list[0];
    return {
      date: isoFromCompact(date),
      icon: skyIcon(rep.values.SKY, rep.values.PTY),
      tmin: tmn ? Number(tmn) : temps.length ? Math.min(...temps) : null,
      tmax: tmx ? Number(tmx) : temps.length ? Math.max(...temps) : null,
      pop: pops.length ? Math.max(...pops) : null,
      source: "단기" as const,
    };
  })];
}

/** 0~3일 단기 + 4~10일 중기를 날짜순 한 목록으로. 겹치면 단기 우선. */
export function buildDaily(short: ShortRes | null, mid: MidRes | null, today: string): DailyRow[] {
  const rows = new Map<string, DailyRow>();
  if (mid) {
    const base = isoFromCompact(mid.tmFc.slice(0, 8));
    for (const d of mid.days) {
      const date = addDays(base, d.dayOffset);
      rows.set(date, {
        date,
        icon: wfIcon(d.wfPm ?? d.wfAm),
        tmin: d.tmin,
        tmax: d.tmax,
        pop: Math.max(d.popAm ?? 0, d.popPm ?? 0),
        source: "중기",
      });
    }
  }
  if (short) for (const r of dailyFromShort(short.forecast.hours, short.forecast.extremes)) rows.set(r.date, r);
  return [...rows.values()].filter((r) => r.date >= today).sort((a, b) => a.date.localeCompare(b.date));
}

export interface RangeRow extends EnsembleDay {
  model: "ECMWF" | "GFS";
  normal: NormalDay | null;
}

export function normalFor(normals: NormalDay[] | null, iso: string): NormalDay | null {
  if (!normals) return null;
  const mm = Number(iso.slice(5, 7));
  const dd = Number(iso.slice(8, 10));
  return normals.find((n) => n.mm === mm && n.dd === dd) ?? null;
}

/** 확정 예보(단기·중기)가 끝난 다음 날부터 앙상블 범위. ECMWF가 있으면 ECMWF, 없으면 GFS. */
export function buildRange(ens: EnsembleRes | null, after: string, normals: NormalDay[] | null): RangeRow[] {
  if (!ens) return [];
  const ecmwf = new Map(ens.ecmwf.map((d) => [d.date, d]));
  return ens.gfs
    .map((g) => g.date)
    .concat(ens.ecmwf.map((e) => e.date))
    .filter((d, i, all) => all.indexOf(d) === i && d > after)
    .sort()
    .map((date) => {
      const e = ecmwf.get(date);
      const day = e ?? ens.gfs.find((g) => g.date === date)!;
      return { ...day, model: e ? "ECMWF" : "GFS", normal: normalFor(normals, date) } as RangeRow;
    });
}

export interface Trend {
  label: string;
  from: string;
  to: string;
  anomaly: number; // 평년 대비 일평균기온 편차(℃)
}

/** 앙상블 중앙값 일평균((최고+최저)/2)과 평년 일평균기온 비교. */
export function buildTrends(ens: EnsembleRes | null, normals: NormalDay[] | null, today: string): Trend[] {
  if (!ens || !normals) return [];
  const ecmwf = new Map(ens.ecmwf.map((d) => [d.date, d]));
  const gfs = new Map(ens.gfs.map((d) => [d.date, d]));
  const windows = [
    { label: "앞으로 1~2주", start: 1, end: 14 },
    { label: "앞으로 3~4주", start: 15, end: 28 },
  ];
  const out: Trend[] = [];
  for (const w of windows) {
    const diffs: number[] = [];
    for (let i = w.start; i <= w.end; i++) {
      const date = addDays(today, i);
      const day = ecmwf.get(date) ?? gfs.get(date);
      const n = normalFor(normals, date);
      if (day && n) diffs.push((day.tmax.p50 + day.tmin.p50) / 2 - n.ta);
    }
    // 창의 절반 이상 데이터가 있을 때만 의미 있다고 본다
    if (diffs.length >= (w.end - w.start + 1) / 2) {
      out.push({
        label: w.label,
        from: addDays(today, w.start),
        to: addDays(today, w.end),
        anomaly: Math.round((diffs.reduce((a, b) => a + b, 0) / diffs.length) * 10) / 10,
      });
    }
  }
  return out;
}

export function trendText(anomaly: number): string {
  if (Math.abs(anomaly) < 0.5) return "평년과 비슷";
  return anomaly > 0 ? `평년보다 ${anomaly.toFixed(1)}℃ 따뜻` : `평년보다 ${Math.abs(anomaly).toFixed(1)}℃ 쌀쌀`;
}

/** "어제보다 3° 낮아요". diff = 지금 − 어제. 반올림해서 0이면 비슷하다고 한다. */
export function yesterdayText(diff: number): string {
  const d = Math.round(diff);
  if (d === 0) return "어제와 비슷해요";
  return d > 0 ? `어제보다 ${d}° 높아요` : `어제보다 ${-d}° 낮아요`;
}

export const AIR_GRADES: Record<string, { text: string; cls: string }> = {
  "1": { text: "좋음", cls: "good" },
  "2": { text: "보통", cls: "normal" },
  "3": { text: "나쁨", cls: "bad" },
  "4": { text: "매우나쁨", cls: "worst" },
};

/** 예보통보 등급 텍스트 → 칩 색 */
const AIR_TEXT_CLS: Record<string, string> = { 좋음: "good", 보통: "normal", 나쁨: "bad", 매우나쁨: "worst" };
export const airTextCls = (text: string) => AIR_TEXT_CLS[text.replace(/\s/g, "")] ?? "";

/** 미세먼지 예보 중 내일·모레만 (오늘은 실시간 측정이 대신한다) */
export function dustAhead(res: DustFcstRes | null, today: string) {
  if (!res) return [];
  return res.days.filter((d) => d.date > today && d.date <= addDays(today, 2) && (d.pm10 || d.pm25));
}

const PTY_WORD: Record<string, string> = { "1": "비", "2": "비나 눈", "3": "눈", "4": "소나기", "5": "빗방울", "6": "빗방울·눈날림", "7": "눈날림" };

export interface RainSoon {
  kind: "start" | "stop";
  text: string;
}

/** 초단기예보로 앞으로 6시간 안의 강수 시작·그침을 한 줄로. nowKey는 KST YYYYMMDDHH00. */
export function rainSoon(short: ShortRes | null, nowKey: string): RainSoon | null {
  if (!short?.soon) return null;
  const hours = short.soon.hours.filter((h) => h.date + h.time >= nowKey && h.values.PTY !== undefined);
  if (hours.length === 0) return null;
  const raining = (short.now.values.PTY ?? "0") !== "0";
  const at = (t: string, i: number) => (i === 0 ? "1시간 안에" : `${Number(t.slice(0, 2))}시쯤`);
  if (!raining) {
    const i = hours.findIndex((h) => h.values.PTY !== "0");
    if (i < 0) return null;
    const h = hours[i];
    const word = PTY_WORD[h.values.PTY] ?? "비";
    const rn = h.values.RN1 && h.values.RN1 !== "강수없음" ? ` (${h.values.RN1})` : "";
    return { kind: "start", text: `${at(h.time, i)} ${word} 시작 예상${rn}` };
  }
  const i = hours.findIndex((h) => h.values.PTY === "0");
  if (i < 0) return { kind: "stop", text: "앞으로 6시간 넘게 이어질 것 같아요" };
  return { kind: "stop", text: `${at(hours[i].time, i)} 그칠 것 같아요` };
}

const ampm = (h: number) => (h === 0 ? "자정" : h < 12 ? `오전 ${h}시` : h === 12 ? "정오" : `오후 ${h - 12}시`);

/**
 * 첫 화면 맨 위 오늘 요약 한 줄. 남은 오늘(없으면 내일)의 비 시작·그침 + 내일 기온 변화나 큰 일교차, 최대 두 마디.
 * today는 YYYY-MM-DD, nowKey는 KST YYYYMMDDHH00. 단기예보가 없으면 null
 */
export function todaySummary(short: ShortRes | null, daily: DailyRow[], today: string, nowKey: string): string | null {
  if (!short) return null;
  const ymd = today.replace(/-/g, "");
  const tomorrow = addDays(today, 1);
  const ahead = nearHours(short, nowKey).filter((h) => h.values.PTY !== undefined);
  const wet = (h: (typeof ahead)[number]) => h.values.PTY !== "0";
  const at = (h: (typeof ahead)[number]) => `${h.date === ymd ? "" : "내일 "}${ampm(Number(h.time.slice(0, 2)))}`;
  const within = ahead.filter((h) => h.date <= tomorrow.replace(/-/g, ""));
  const parts: string[] = [];

  if ((short.now.values.PTY ?? "0") !== "0") {
    const dry = within.find((h) => !wet(h));
    parts.push(dry ? `${at(dry)}쯤 그쳐요` : "내일까지 비가 이어져요");
  } else {
    const rest = within.filter((h) => h.date === ymd);
    // 오늘 남은 시간이 적으면 내일까지 본다
    const span = rest.length >= 3 ? rest : within;
    const h = span.find(wet);
    const pop = Math.max(0, ...span.map((x) => Number(x.values.POP)).filter(Number.isFinite));
    if (h) parts.push(`${at(h)}부터 ${PTY_WORD[h.values.PTY] ?? "비"}`);
    else if (pop >= 40) parts.push(`비 올 확률 최대 ${pop}%`);
    else parts.push(span === rest ? "남은 하루 비 소식 없어요" : "내일까지 비 소식 없어요");
  }

  const d0 = daily.find((d) => d.date === today);
  const d1 = daily.find((d) => d.date === tomorrow);
  const dHigh = d0?.tmax != null && d1?.tmax != null ? Math.round(d1.tmax - d0.tmax) : 0;
  const swing = d0?.tmax != null && d0.tmin != null ? Math.round(d0.tmax - d0.tmin) : 0;
  if (Math.abs(dHigh) >= 3) parts.push(`내일 낮은 오늘보다 ${Math.abs(dHigh)}° ${dHigh > 0 ? "따뜻해요" : "쌀쌀해요"}`);
  else if (swing >= 10) parts.push(`일교차 ${swing}°, 겉옷 챙기세요`);

  return parts.join(" · ");
}
