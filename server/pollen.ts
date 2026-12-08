// 기상청 꽃가루농도위험지수(data.go.kr "기상청_꽃가루농도위험지수 조회서비스(3.0)", 옛 보건기상지수).
// 하루 2번(06·18시) 발표, 오늘~글피 등급 0 낮음·1 보통·2 높음·3 매우높음. 제공 기간 밖이면 결과코드 99.
// 지역은 10자리 행정구역코드(areaNo). 시·군·구 표가 크고 코드가 자주 바뀌어 시·도 단위로만 맞춘다.
import { callDataGoKr } from "./datagokr.js";
import { HttpError } from "./http.js";
import { shiftDays, toKst, yyyymmdd, type KstParts } from "./kst.js";

const BASE = "https://apis.data.go.kr/1360000/HealthWthrIdxServiceV3";
/** 발표가 12시간 간격이라 3시간이면 충분하다 */
const TTL_MS = 3 * 3600_000;

export type PollenKey = "oak" | "pine" | "weeds";

/** months: 기상청 제공 기간(참나무·소나무 3~6월, 잡초류 8~10월). 기간 밖은 부르지 않는다 */
export const POLLEN_TYPES: readonly { key: PollenKey; name: string; op: string; months: readonly number[] }[] = [
  { key: "pine", name: "소나무", op: "getPinePollenRiskIdxV3", months: [3, 4, 5, 6] },
  { key: "oak", name: "참나무", op: "getOakPollenRiskIdxV3", months: [3, 4, 5, 6] },
  // 오퍼레이션 이름의 "Riskndx"는 기상청 원문 철자
  { key: "weeds", name: "잡초류", op: "getWeedsPollenRiskndxV3", months: [8, 9, 10] },
];

export interface PollenRow {
  code?: string;
  areaNo: string;
  date: string; // 발표 YYYYMMDDHH
  today: string;
  tomorrow: string;
  dayaftertomorrow: string;
  twodaysaftertomorrow?: string;
}

/** 기상특보 시·도 구역(server/location.ts warnArea) → 시·도 행정구역코드 */
export const AREA_NO: Record<string, string> = {
  서울: "1100000000",
  부산: "2600000000",
  대구: "2700000000",
  인천: "2800000000",
  서해5도: "2800000000",
  광주: "2900000000",
  대전: "3000000000",
  울산: "3100000000",
  경기도: "4100000000",
  강원도: "5100000000",
  충청북도: "4300000000",
  충청남도: "4400000000",
  전북자치도: "5200000000",
  전라남도: "4600000000",
  경상북도: "4700000000",
  "울릉도.독도": "4700000000",
  경상남도: "4800000000",
  제주도: "5000000000",
};
/** 특별자치도 전환 전 코드. 새 코드로 자료가 없으면 한 번 더 묻는다 */
const OLD_AREA_NO: Record<string, string> = { "5100000000": "4200000000", "5200000000": "4500000000" };

/** 지금 받을 수 있는 가장 최근 발표 시각(YYYYMMDDHH). 발표 직후엔 자료가 늦게 올라와 30분 여유를 둔다 */
export function pollenIssue(now: KstParts): string {
  const min = now.hour * 60 + now.minute;
  if (min >= 18 * 60 + 30) return `${yyyymmdd(now)}18`;
  if (min >= 6 * 60 + 30) return `${yyyymmdd(now)}06`;
  return `${yyyymmdd(shiftDays(now, -1))}18`;
}

/** 한 발표 전 */
export function prevIssue(time: string): string {
  if (time.endsWith("18")) return `${time.slice(0, 8)}06`;
  const d = time.slice(0, 8);
  const p = shiftDays({ year: +d.slice(0, 4), month: +d.slice(4, 6), day: +d.slice(6, 8), hour: 0, minute: 0 }, -1);
  return `${yyyymmdd(p)}18`;
}

const grade = (v: string | undefined): number | null => {
  if (v === undefined || v.trim() === "") return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= 3 ? n : null;
};

const iso = (yyyymmdd8: string, plus: number) => {
  const d = new Date(Date.UTC(+yyyymmdd8.slice(0, 4), +yyyymmdd8.slice(4, 6) - 1, +yyyymmdd8.slice(6, 8) + plus));
  return d.toISOString().slice(0, 10);
};

/** 발표일 기준 오늘~글피를 날짜별 등급으로. 값 없는 날은 뺀다 */
export function pollenDays(row: PollenRow): { date: string; grade: number }[] {
  const base = row.date.slice(0, 8);
  return [row.today, row.tomorrow, row.dayaftertomorrow, row.twodaysaftertomorrow]
    .map((v, i) => ({ date: iso(base, i), grade: grade(v) }))
    .filter((d): d is { date: string; grade: number } => d.grade !== null);
}

/** 제공 기간 밖(99)·자료 없음(03) */
const isOffSeason = (e: unknown) => e instanceof HttpError && /^99\b/.test(e.message);
const isNoData = (e: unknown) => e instanceof HttpError && /^0?3\b/.test(e.message);

const cache = new Map<string, { at: number; row: PollenRow | null }>();

/** 한 종류·지역의 최근 발표 한 줄. 제공 기간 밖이면 null */
async function fetchRow(op: string, areaNo: string, time: string): Promise<PollenRow | null> {
  const k = `${op}:${areaNo}:${time}`;
  const hit = cache.get(k);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.row;
  let row: PollenRow | null = null;
  for (const t of [time, prevIssue(time)]) {
    try {
      const items = await callDataGoKr<PollenRow>(`${BASE}/${op}`, { pageNo: 1, numOfRows: 10, areaNo, time: t });
      row = items[0] ?? null;
    } catch (e) {
      if (isOffSeason(e)) break;
      if (!isNoData(e)) throw e;
    }
    if (row) break;
  }
  if (!row && OLD_AREA_NO[areaNo]) row = await fetchRow(op, OLD_AREA_NO[areaNo], time);
  cache.set(k, { at: Date.now(), row });
  return row;
}

export interface PollenType {
  key: PollenKey;
  name: string;
  days: { date: string; grade: number }[];
}

/**
 * 제공 기간인 종류만 받는다. season=false면 지금은 꽃가루 예보 기간이 아니다.
 * 기간인 종류가 모두 실패하면 오류로 끝내 화면에 실패를 알린다.
 */
export async function pollenForecast(areaNo: string, now = new Date()) {
  const kst = toKst(now);
  const types = POLLEN_TYPES.filter((t) => t.months.includes(kst.month));
  const time = pollenIssue(kst);
  const results = await Promise.allSettled(types.map((t) => fetchRow(t.op, areaNo, time)));
  const failed = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
  if (types.length > 0 && failed.length === types.length) throw failed[0].reason;
  const out: PollenType[] = [];
  let issued: string | null = null;
  results.forEach((r, i) => {
    if (r.status !== "fulfilled" || !r.value) return;
    const days = pollenDays(r.value);
    if (!days.length) return;
    out.push({ key: types[i].key, name: types[i].name, days });
    if (!issued || r.value.date > issued) issued = r.value.date;
  });
  return { season: types.length > 0, issued, types: out };
}
