// 기상청 단기예보 응답(카테고리별 행 목록)을 시각별 객체로 묶는다.
import { vilageBaseTime } from "./base-time.js";
import { callDataGoKr } from "./datagokr.js";
import { HttpError } from "./http.js";
import { toKst, yyyymmdd } from "./kst.js";

const BASE = "https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0";

export interface VilageItem {
  category: string;
  fcstDate: string;
  fcstTime: string;
  fcstValue: string;
}

export interface VilageHour {
  date: string; // YYYYMMDD
  time: string; // HHmm
  /** 카테고리 코드 → 값. TMP 기온, SKY 하늘, PTY 강수형태, POP 강수확률, PCP 강수량, REH 습도, WSD 풍속, TMN/TMX 최저/최고 */
  values: Record<string, string>;
}

export function groupVilage(items: VilageItem[]): VilageHour[] {
  const map = new Map<string, VilageHour>();
  for (const it of items) {
    const key = it.fcstDate + it.fcstTime;
    let h = map.get(key);
    if (!h) map.set(key, (h = { date: it.fcstDate, time: it.fcstTime, values: {} }));
    h.values[it.category] = it.fcstValue;
  }
  return [...map.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, h]) => h);
}

export type DayExtremes = Record<string, { TMN?: string; TMX?: string }>;

/** 오늘의 TMN(06시)·TMX(15시)는 그 시각이 지난 발표분에서는 빠진다. 당일 02시 발표분에서 보충한다 */
async function todayExtremes(nx: number, ny: number, today: string, items: VilageItem[]): Promise<DayExtremes> {
  const has = (c: string) => items.some((i) => i.fcstDate === today && i.category === c && i.fcstValue);
  if (has("TMN") && has("TMX")) return {};
  const early = await callDataGoKr<VilageItem>(`${BASE}/getVilageFcst`, {
    base_date: today,
    base_time: "0200",
    nx,
    ny,
    pageNo: 1,
    numOfRows: 1200,
  }).catch(() => []);
  const out: DayExtremes = {};
  for (const i of early) {
    if (i.fcstDate !== today || (i.category !== "TMN" && i.category !== "TMX") || has(i.category)) continue;
    (out[today] ??= {})[i.category] = i.fcstValue;
  }
  return out;
}

/** 가장 최근 단기예보(약 3일, 시각별). 지금 화면(/api/short)과 아침 브리핑 푸시가 함께 쓴다 */
export async function vilageFcst(nx: number, ny: number, now: Date) {
  const tryBase = (at: Date) => {
    const { baseDate, baseTime } = vilageBaseTime(at);
    return callDataGoKr<VilageItem>(`${BASE}/getVilageFcst`, {
      base_date: baseDate,
      base_time: baseTime,
      nx,
      ny,
      pageNo: 1,
      numOfRows: 1200,
    }).then((items) => ({ baseDate, baseTime, items }));
  };
  let latest;
  try {
    latest = await tryBase(now);
  } catch (e) {
    // 03 NO_DATA: 발표 직후 반영 전 → 직전 발표분으로 물러난다
    if (e instanceof HttpError && e.message.startsWith("03")) latest = await tryBase(new Date(now.getTime() - 3 * 3600_000));
    else throw e;
  }
  const today = yyyymmdd(toKst(now));
  const extremes = latest.baseDate === today && latest.baseTime > "0200" ? await todayExtremes(nx, ny, today, latest.items) : {};
  return { ...latest, extremes };
}
