// 어제 같은 시각 대비 기온 차. 기상청 초단기실황은 정확히 24시간 전 발표분을 "최근 1일 간의 자료만 제공"으로 거절하므로
// Open-Meteo 시간별 기온(past_days=1)에서 오늘·어제 같은 시각 값을 뺀다. 같은 모델끼리 비교라 편차가 상쇄된다.
import { toKst } from "./kst.js";

export interface TempHourly {
  time: string[]; // "YYYY-MM-DDTHH:00" (timezone=Asia/Seoul)
  temperature_2m: (number | null)[];
}

const pad = (n: number) => String(n).padStart(2, "0");
const key = (d: Date) => {
  const k = toKst(d);
  return `${k.year}-${pad(k.month)}-${pad(k.day)}T${pad(k.hour)}:00`;
};

/** 지금 시각 기온 − 24시간 전 기온(℃, 소수 1자리). 둘 중 하나라도 없으면 null. */
export function yesterdayDiff(hourly: TempHourly, now: Date): number | null {
  const at = (d: Date) => {
    const v = hourly.temperature_2m[hourly.time.indexOf(key(d))];
    return typeof v === "number" && Number.isFinite(v) ? v : null;
  };
  const today = at(now);
  const yest = at(new Date(now.getTime() - 24 * 3600_000));
  if (today === null || yest === null) return null;
  return Math.round((today - yest) * 10) / 10;
}
