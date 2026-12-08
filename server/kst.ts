// 서버리스 런타임은 UTC로 돈다. 기상청 시각 계산은 모두 KST 기준이므로 고정 오프셋으로 변환한다.
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

export interface KstParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

export function toKst(date: Date): KstParts {
  const d = new Date(date.getTime() + KST_OFFSET_MS);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
  };
}

const pad = (n: number) => String(n).padStart(2, "0");

export function yyyymmdd(p: KstParts): string {
  return `${p.year}${pad(p.month)}${pad(p.day)}`;
}

export function hhmm(hour: number): string {
  return `${pad(hour)}00`;
}

/** KST 기준 n일 전/후 날짜. */
export function shiftDays(p: KstParts, days: number): KstParts {
  const utc = Date.UTC(p.year, p.month - 1, p.day + days, p.hour, p.minute);
  const d = new Date(utc);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
  };
}
