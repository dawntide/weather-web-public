// Open-Meteo 예보의 시간별 자외선지수를 오늘·내일 날짜별로 묶는다.

export interface UvHourly {
  time: string[]; // "YYYY-MM-DDTHH:00" (timezone=Asia/Seoul)
  uv_index: (number | null)[];
}

export interface UvDay {
  date: string;
  /** 시각(0~23)별 지수. 값이 없는 시각은 뺀다 */
  hours: { hour: number; uv: number }[];
}

export function groupUv(hourly: UvHourly): UvDay[] {
  const byDate = new Map<string, UvDay["hours"]>();
  hourly.time.forEach((t, i) => {
    const uv = hourly.uv_index[i];
    if (uv === null || uv === undefined || !Number.isFinite(uv)) return;
    const date = t.slice(0, 10);
    const list = byDate.get(date) ?? [];
    list.push({ hour: Number(t.slice(11, 13)), uv: Math.round(uv * 10) / 10 });
    byDate.set(date, list);
  });
  return [...byDate.entries()].map(([date, hours]) => ({ date, hours }));
}
