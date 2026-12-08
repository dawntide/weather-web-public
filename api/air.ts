// 미세먼지: 에어코리아 측정소별 실시간 측정정보. 매시 갱신이고 개발계정 한도가 하루 500회라 캐시 30분.
import { airNow } from "../server/air.js";
import { handle } from "../server/http.js";
import { nearestAirStations } from "../server/air-stations.js";
import { DEFAULT_LOCATION, pointParam } from "../server/location.js";

const measured = (v: string | undefined) => v !== undefined && Number.isFinite(Number(v));

export const GET = handle(1800, async (url) => {
  const p = pointParam(url);
  const named = url.searchParams.get("station");
  // 측정소가 점검 중이면 값이 "-"로 온다 → 위치로 찾은 경우에 한해 가까운 다음 측정소로 빈 항목을 채운다
  const stations = named ? [named] : p ? await nearestAirStations(p.lat, p.lon, 3) : [DEFAULT_LOCATION.airStation];
  let station = stations[0];
  let r = await airNow(station);
  let pm10 = r && measured(r.pm10Value) ? { value: r.pm10Value, grade: r.pm10Grade } : null;
  let pm25 = r && measured(r.pm25Value) ? { value: r.pm25Value, grade: r.pm25Grade } : null;
  for (const s of stations.slice(1)) {
    if (pm10 && pm25) break;
    const o = await airNow(s).catch(() => undefined);
    if (!o) continue;
    if (!pm10 && measured(o.pm10Value)) pm10 = { value: o.pm10Value, grade: o.pm10Grade };
    if (!pm25 && measured(o.pm25Value)) pm25 = { value: o.pm25Value, grade: o.pm25Grade };
  }
  return { station, dataTime: r?.dataTime ?? null, pm10, pm25 };
});
