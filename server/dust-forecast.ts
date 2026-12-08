// 에어코리아 대기질 예보통보(getMinuDustFrcstDspth). 하루 4번(5·11·17·23시) 전국 권역 등급을 한 줄 텍스트로 발표한다.
// informGrade 예: "서울 : 보통,제주 : 좋음,…,경기북부 : 나쁨". 17·23시 발표에만 모레가 들어 있다.
import { callDataGoKr } from "./datagokr.js";
import { shiftDays, toKst } from "./kst.js";

const ENDPOINT = "https://apis.data.go.kr/B552584/ArpltnInforInqireSvc/getMinuDustFrcstDspth";
/** 발표가 6시간 간격이라 1시간이면 충분하다. 에어코리아 한도(하루 500회)를 실시간 측정과 나눠 쓴다 */
const TTL_MS = 3600_000;

export interface DustFcstRow {
  dataTime: string; // "2026-10-27 17시 발표"
  informCode: string; // PM10 | PM25 | O3
  informData: string; // 예보 대상일 "2026-10-28"
  informGrade: string;
  informOverall?: string;
}

/** 권역 → 등급 텍스트 */
export function parseGrades(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of s.split(",")) {
    const m = part.match(/^\s*(.+?)\s*:\s*(.+?)\s*$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

/** "2026-10-27 17시 발표" → 정렬용 "2026-10-27 17" (시가 한 자리여도 맞춘다) */
const issueKey = (dataTime: string) => {
  const m = dataTime.match(/^(\d{4}-\d{2}-\d{2})\s*(\d{1,2})시/);
  return m ? `${m[1]} ${m[2].padStart(2, "0")}` : dataTime;
};

export interface DustDay {
  date: string;
  /** 권역별 등급 텍스트 */
  grades: Record<string, string>;
  issued: string;
  overall?: string;
}

/** 대상일마다 가장 최근 발표만 남긴다 */
export function latestByDate(rows: DustFcstRow[]): DustDay[] {
  const best = new Map<string, DustFcstRow>();
  for (const r of rows) {
    if (!r.informData || !r.informGrade) continue;
    const prev = best.get(r.informData);
    if (!prev || issueKey(r.dataTime) > issueKey(prev.dataTime)) best.set(r.informData, r);
  }
  return [...best.values()]
    .sort((a, b) => a.informData.localeCompare(b.informData))
    .map((r) => ({
      date: r.informData,
      grades: parseGrades(r.informGrade),
      issued: issueKey(r.dataTime),
      overall: r.informOverall?.trim() || undefined,
    }));
}

const isoDate = (p: ReturnType<typeof toKst>) =>
  `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;

async function fetchCode(code: "PM10" | "PM25", now: Date): Promise<DustDay[]> {
  const today = toKst(now);
  const query = (p: ReturnType<typeof toKst>) =>
    callDataGoKr<DustFcstRow>(ENDPOINT, { searchDate: isoDate(p), InformCode: code, ver: "1.1", pageNo: 1, numOfRows: 100 });
  let rows = await query(today);
  // 5시 첫 발표 전에는 오늘 날짜로 나온 게 없다
  if (rows.length === 0) rows = await query(shiftDays(today, -1));
  return latestByDate(rows.filter((r) => r.informCode === code));
}

let cache: { at: number; data: Promise<{ pm10: DustDay[]; pm25: DustDay[] }> } | null = null;

/** 전국 권역 예보. 위치와 무관하므로 인스턴스 메모리에 1시간 둔다 */
export function dustForecast(now = new Date()) {
  if (!cache || now.getTime() - cache.at > TTL_MS) {
    const data = Promise.all([fetchCode("PM10", now), fetchCode("PM25", now)]).then(([pm10, pm25]) => ({ pm10, pm25 }));
    cache = { at: now.getTime(), data };
    data.catch(() => (cache = null));
  }
  return cache.data;
}
