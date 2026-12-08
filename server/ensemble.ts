// Open-Meteo 앙상블 응답(시간별, 멤버별)을 날짜별 범위·비 시나리오 비율로 요약한다.
// 응답 키 형식: "temperature_2m"(대조 멤버), "temperature_2m_member01" ... — 실호출로 재확인 필요.

export interface EnsembleHourly {
  time: string[];
  [key: string]: (number | null)[] | string[];
}

export interface Band {
  p10: number;
  p25: number;
  p50: number;
  p75: number;
  p90: number;
}

export interface EnsembleDay {
  date: string;
  members: number;
  tmax: Band;
  tmin: Band;
  /** 일강수 ≥1mm 시나리오 비율 (0~1) */
  rainRatio: number;
}

const RAIN_MM = 1;

function quantile(sorted: number[], q: number): number {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

const round1 = (n: number) => Math.round(n * 10) / 10;

function band(values: number[]): Band {
  const s = [...values].sort((a, b) => a - b);
  const q = (p: number) => round1(quantile(s, p));
  return { p10: q(0.1), p25: q(0.25), p50: q(0.5), p75: q(0.75), p90: q(0.9) };
}

export function summarizeEnsemble(hourly: EnsembleHourly): EnsembleDay[] {
  const suffixes = Object.keys(hourly)
    .map((k) => /^temperature_2m(_member\d+)?$/.exec(k))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => m[1] ?? "");

  // date -> member -> 집계
  const byDate = new Map<string, Map<string, { max: number; min: number; rain: number; n: number }>>();

  hourly.time.forEach((t, i) => {
    const date = t.slice(0, 10);
    for (const sfx of suffixes) {
      const temp = (hourly[`temperature_2m${sfx}`] as (number | null)[])[i];
      if (temp === null || temp === undefined) continue;
      const rain = ((hourly[`precipitation${sfx}`] as (number | null)[] | undefined)?.[i] ?? 0) || 0;
      let members = byDate.get(date);
      if (!members) byDate.set(date, (members = new Map()));
      const agg = members.get(sfx);
      if (!agg) members.set(sfx, { max: temp, min: temp, rain, n: 1 });
      else {
        agg.max = Math.max(agg.max, temp);
        agg.min = Math.min(agg.min, temp);
        agg.rain += rain;
        agg.n += 1;
      }
    }
  });

  const days: EnsembleDay[] = [];
  for (const [date, members] of byDate) {
    // 하루 일부만 있는 멤버(예보 끝자락)는 최고/최저가 왜곡되므로 제외
    const full = [...members.values()].filter((m) => m.n >= 20);
    if (full.length === 0) continue;
    days.push({
      date,
      members: full.length,
      tmax: band(full.map((m) => m.max)),
      tmin: band(full.map((m) => m.min)),
      rainRatio: round1(full.filter((m) => m.rain >= RAIN_MM).length / full.length),
    });
  }
  return days.sort((a, b) => a.date.localeCompare(b.date));
}
