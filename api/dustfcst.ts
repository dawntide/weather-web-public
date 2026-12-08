// 미세먼지 예보: 에어코리아 대기질 예보통보. 전국 응답을 서버 메모리에 1시간 두고 위치의 권역만 돌려준다.
import { dustForecast, type DustDay } from "../server/dust-forecast.js";
import { handle } from "../server/http.js";
import { DEFAULT_LOCATION, dustRegion, pointParam } from "../server/location.js";

const pick = (days: DustDay[], region: string) => days.map((d) => ({ date: d.date, grade: d.grades[region] ?? null, issued: d.issued }));

export const GET = handle(3600, async (url) => {
  const p = pointParam(url);
  const region = url.searchParams.get("region") ?? (p ? dustRegion(p) : DEFAULT_LOCATION.dustRegion);
  const { pm10, pm25 } = await dustForecast();
  const dates = [...new Set([...pm10, ...pm25].map((d) => d.date))].sort();
  const a = pick(pm10, region);
  const b = pick(pm25, region);
  return {
    region,
    days: dates.map((date) => ({
      date,
      pm10: a.find((d) => d.date === date)?.grade ?? null,
      pm25: b.find((d) => d.date === date)?.grade ?? null,
    })),
    issued: [...pm10, ...pm25].map((d) => d.issued).sort().at(-1) ?? null,
  };
});
