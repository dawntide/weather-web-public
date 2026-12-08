// 외부 API 응답 형식 검증과 이상 알림. 앱이 실제로 읽는 필드가 빠지면 화면은 조용히 빈칸이 되므로,
// 응답마다 필드를 확인해 weather.api_anomaly에 남기고 /api/push-check가 하루 한 번씩 푸시한다.
import { db } from "./db.js";
import { reportAnomaly, SERVICES, type AnomalyKind, type Service } from "./monitor.js";
import type { PushMessage } from "./push-rules.js";

/** data.go.kr 오퍼레이션별로 코드가 읽는 필드. 첫 항목에 하나라도 없으면 형식이 바뀐 것으로 본다 */
export const EXPECTED_FIELDS: Record<string, string[]> = {
  getVilageFcst: ["category", "fcstDate", "fcstTime", "fcstValue"],
  getUltraSrtFcst: ["category", "fcstDate", "fcstTime", "fcstValue"],
  getUltraSrtNcst: ["category", "obsrValue"],
  // 18시 발표는 4일차를 단기예보(17시 이후 발표가 4일 뒤까지)에 넘기고 5일차부터 준다. 두 발표 모두 있는 5일차로 본다
  getMidLandFcst: ["wf5Am", "wf5Pm", "rnSt5Am", "rnSt5Pm", "wf10", "rnSt10"],
  getMidTa: ["taMin5", "taMax5", "taMin10", "taMax10"],
  getMsrstnAcctoRltmMesureDnsty: ["dataTime", "pm10Value", "pm25Value", "pm10Grade", "pm25Grade"],
  getMsrstnList: ["stationName", "dmX", "dmY"],
  getPwnStatus: ["tmFc"],
  getPinePollenRiskIdxV3: ["date", "today", "tomorrow"],
  getOakPollenRiskIdxV3: ["date", "today", "tomorrow"],
  getWeedsPollenRiskndxV3: ["date", "today", "tomorrow"],
};

/** obj에 없는 키 목록 */
export const missingFields = (obj: unknown, keys: string[]) =>
  obj && typeof obj === "object" ? keys.filter((k) => !(k in obj)) : keys;

/** 빈 목록은 판단하지 않는다(03 NO_DATA·특보 없음 같은 정상 응답) */
export function checkItems(svc: Service, op: string, items: unknown[]) {
  const keys = EXPECTED_FIELDS[op];
  if (!keys || items.length === 0) return;
  const miss = missingFields(items[0], keys);
  if (miss.length) reportAnomaly(svc, op, "shape", `필드 없음: ${miss.join(", ")}`);
}

/** 형식 이상이면 기록하고 true. 호출한 쪽은 그 응답을 쓰지 않고 오류로 끝낸다 */
export function badShape(svc: Service, op: string, obj: unknown, keys: string[], where = "") {
  const miss = missingFields(obj, keys);
  if (miss.length === 0) return false;
  reportAnomaly(svc, op, "shape", `필드 없음: ${miss.map((k) => where + k).join(", ")}`);
  return true;
}

/**
 * 사람이 손봐야 하는 거부(서비스 폐기·접근 거부·한도·키 문제). 01~05(03 NO_DATA 포함)는 일시 장애,
 * 10·11 요청 인자 오류는 발표 시각 경계에서 실제로 가끔 나므로("10 최근 1일 간의 자료만 제공합니다") 뺀다
 */
const REJECT_CODES = new Set(["12", "20", "21", "22", "30", "31", "32", "33"]);
export const isRejection = (code: string | undefined) => code !== undefined && REJECT_CODES.has(code.padStart(2, "0"));

export interface AnomalyRow {
  day: string;
  service: string;
  op: string;
  kind: AnomalyKind;
  detail: string;
  count: number;
}

/** JSON 아님은 점검 페이지 같은 일시 응답일 수 있어 하루 3번부터 알린다 */
const MIN_COUNT: Record<AnomalyKind, number> = { shape: 1, format: 3, rejected: 1 };

export const shouldNotify = (r: Pick<AnomalyRow, "kind" | "count">) => r.count >= (MIN_COUNT[r.kind] ?? 1);

/** 아직 안 알린 이상. 밤사이(조용한 시간) 쌓인 전날 것도 포함 */
export async function unnotifiedAnomalies(): Promise<AnomalyRow[]> {
  if (!process.env.WEATHER_DATABASE_URL) return [];
  const rows = await db()<AnomalyRow[]>`
    select to_char(day, 'YYYYMMDD') as day, service, op, kind, detail, count from weather.api_anomaly
    where notified_at is null and day >= (now() at time zone 'Asia/Seoul')::date - 1
    order by last_at desc`;
  return rows.filter(shouldNotify);
}

export async function markNotified(rows: AnomalyRow[]): Promise<void> {
  const sql = db();
  for (const r of rows) {
    await sql`
      update weather.api_anomaly set notified_at = now()
      where day = to_date(${r.day}, 'YYYYMMDD') and service = ${r.service} and op = ${r.op} and kind = ${r.kind}`;
  }
}

const KIND_WORD: Record<AnomalyKind, string> = { shape: "응답 형식 변경", format: "JSON 아닌 응답", rejected: "요청 거부" };

export function anomalyMessage(rows: AnomalyRow[]): PushMessage {
  const [first] = rows;
  const name = SERVICES[first.service as Service]?.name ?? first.service;
  const more = rows.length > 1 ? ` 외 ${rows.length - 1}건` : "";
  return {
    title: `날씨 데이터 이상: ${name}`,
    body: `${KIND_WORD[first.kind] ?? first.kind} (${first.op}) ${first.detail}${more}. /api/status에서 확인`,
    tag: "api-anomaly",
    ttl: 6 * 3600,
    urgency: "normal",
  };
}
