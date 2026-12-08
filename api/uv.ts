// 자외선지수: Open-Meteo 예보. 기상청 생활기상지수(getUVIdxV4)는 행정구역 코드 매핑과 별도 활용신청이 필요해 쓰지 않는다.
// 시간별 값이라 캐시 30분. 키 불필요(비상업 용도 한정).
// /api/pollen(꽃가루, 기상청)도 여기서 받는다: Hobby 함수 12개 제한이라 vercel.json에서 ?kind=pollen으로 다시 쓴다.
import { badShape } from "../server/anomaly.js";
import { fetchJson, handle, HttpError, numParam } from "../server/http.js";
import { DEFAULT_LOCATION, pointParam, warnArea } from "../server/location.js";
import { tracked } from "../server/monitor.js";
import { AREA_NO, pollenForecast } from "../server/pollen.js";
import { groupUv, type UvHourly } from "../server/uv.js";

/** 꽃가루 농도 위험 지수: 위치의 시·도 코드로 제공 기간인 종류만 묻는다. 발표가 12시간 간격이라 캐시 1시간 */
const pollen = handle(3600, async (url) => {
  const area = warnArea(pointParam(url) ?? DEFAULT_LOCATION);
  return { area, ...(await pollenForecast(AREA_NO[area] ?? AREA_NO.서울)) };
});

export const GET = (request: Request) =>
  new URL(request.url).searchParams.get("kind") === "pollen" ? pollen(request) : uv(request);

const uv = handle(1800, async (url) => {
  const lat = numParam(url, "lat", DEFAULT_LOCATION.lat);
  const lon = numParam(url, "lon", DEFAULT_LOCATION.lon);
  const qs = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lon),
    hourly: "uv_index",
    forecast_days: "2",
    timezone: "Asia/Seoul",
  });
  const data = await tracked("openMeteo", "uv_index", () =>
    fetchJson<{ hourly: UvHourly }>(`https://api.open-meteo.com/v1/forecast?${qs}`),
  );
  if (badShape("openMeteo", "uv_index", data, ["hourly"]) || badShape("openMeteo", "uv_index", data.hourly, ["time", "uv_index"], "hourly."))
    throw new HttpError(502, "응답 형식 변경: uv_index");
  return { days: groupUv(data.hourly) };
});
