// 강수 레이더 프레임 목록(RainViewer, 개인·비상업 무료, 키 불필요). 새 프레임이 10분마다 나와 캐시 2분.
// 무료 한도: 타일 최대 줌 7, 색 Universal Blue만, IP당 분당 100회(2026-01 전환 공지).
// 예측 강수 격자(/api/rainfcst → ?fcst=1, vercel.json 리라이트)도 여기서 처리한다. Hobby는 배포당 함수 12개까지라서.
import { badShape } from "../server/anomaly.js";
import { fetchJson, handle, HttpError, numParam } from "../server/http.js";
import { DEFAULT_LOCATION } from "../server/location.js";
import { reportAnomaly, tracked } from "../server/monitor.js";
import { radarFrames, type RainViewerMaps } from "../server/radar.js";
import { rainFrames, rainGrid, type PointHourly } from "../server/rainfcst.js";

/** 최근 1시간. 프레임마다 타일을 따로 받으므로 IP당 분당 한도를 넘지 않게 줄인다 */
const FRAMES = 7;

const radar = handle(120, async () => {
  const maps = await tracked("rainviewer", "weather-maps", () =>
    fetchJson<RainViewerMaps>("https://api.rainviewer.com/public/weather-maps.json"),
  );
  return { frames: radarFrames(maps, FRAMES) };
});

const HOURS = 6;
const MODEL = "jma_seamless";

/** 앞으로 6시간 예측 강수 격자. 모델이 3시간마다 갱신되고 격자 호출(81지점)이 무거워 캐시 30분 */
const forecast = handle(1800, async (url) => {
  const grid = rainGrid(numParam(url, "lat", DEFAULT_LOCATION.lat), numParam(url, "lon", DEFAULT_LOCATION.lon));
  const qs = new URLSearchParams({
    latitude: grid.points.map((p) => p.lat).join(","),
    longitude: grid.points.map((p) => p.lon).join(","),
    hourly: "precipitation",
    models: MODEL,
    forecast_hours: String(HOURS + 1),
    timeformat: "unixtime",
  });
  const data = await tracked("openMeteo", "rain_grid", () =>
    fetchJson<PointHourly[]>(`https://api.open-meteo.com/v1/forecast?${qs}`),
  );
  if (!Array.isArray(data) || data.length !== grid.points.length) {
    badShape("openMeteo", "rain_grid", {}, ["points"]);
    throw new HttpError(502, "응답 형식 변경: rain_grid");
  }
  if (badShape("openMeteo", "rain_grid", data[0]?.hourly, ["time", "precipitation"], "hourly."))
    throw new HttpError(502, "응답 형식 변경: rain_grid");
  // 모델이 이 변수를 안 주면 null만 와서 "비 없음"처럼 보이므로 형식 이상으로 본다
  if (!data.some((p) => p.hourly?.precipitation?.some((v) => typeof v === "number"))) {
    reportAnomaly("openMeteo", "rain_grid", "shape", `${MODEL} precipitation 전부 null`);
    throw new HttpError(502, "강수 값 없음: rain_grid");
  }
  const { bounds, rows, cols } = grid;
  return { model: MODEL, bounds, rows, cols, frames: rainFrames(data, Date.now() / 1000, HOURS) };
});

export const GET = (request: Request) => (new URL(request.url).searchParams.has("fcst") ? forecast(request) : radar(request));
