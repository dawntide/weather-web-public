import { hhmm, shiftDays, toKst, yyyymmdd } from "./kst.js";

// 단기예보 발표 시각. 발표 후 약 10분이 지나야 API에 반영된다.
const VILAGE_BASE_HOURS = [2, 5, 8, 11, 14, 17, 20, 23];
const VILAGE_DELAY_MIN = 10;

/** 지금 조회 가능한 가장 최근 단기예보 base_date/base_time. */
export function vilageBaseTime(now: Date): { baseDate: string; baseTime: string } {
  const kst = toKst(new Date(now.getTime() - VILAGE_DELAY_MIN * 60 * 1000));
  const hour = [...VILAGE_BASE_HOURS].reverse().find((h) => h <= kst.hour);
  if (hour === undefined) {
    // 00:00~02:10 사이는 전날 23시 발표분
    return { baseDate: yyyymmdd(shiftDays(kst, -1)), baseTime: hhmm(23) };
  }
  return { baseDate: yyyymmdd(kst), baseTime: hhmm(hour) };
}

/** 초단기실황은 매시 정각 발표, 약 40분 후 반영. */
export function ultraNowcastBaseTime(now: Date): { baseDate: string; baseTime: string } {
  const kst = toKst(new Date(now.getTime() - 40 * 60 * 1000));
  return { baseDate: yyyymmdd(kst), baseTime: hhmm(kst.hour) };
}

// 중기예보는 06시·18시 발표. 반영 지연은 실측 전이므로 30분 여유를 둔다.
const MID_DELAY_MIN = 30;

/** 중기예보 tmFc (YYYYMMDDHHmm). */
export function midTmFc(now: Date): string {
  const kst = toKst(new Date(now.getTime() - MID_DELAY_MIN * 60 * 1000));
  if (kst.hour >= 18) return `${yyyymmdd(kst)}1800`;
  if (kst.hour >= 6) return `${yyyymmdd(kst)}0600`;
  return `${yyyymmdd(shiftDays(kst, -1))}1800`;
}

/** 초단기예보는 매시 30분 발표, 약 15분 후 반영. base_time은 HH30. */
export function ultraFcstBaseTime(now: Date): { baseDate: string; baseTime: string } {
  let t = new Date(now.getTime() - 15 * 60 * 1000);
  if (toKst(t).minute < 30) t = new Date(t.getTime() - 3600 * 1000);
  const kst = toKst(t);
  return { baseDate: yyyymmdd(kst), baseTime: `${hhmm(kst.hour).slice(0, 2)}30` };
}
