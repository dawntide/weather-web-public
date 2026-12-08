// 11~33일: Open-Meteo 앙상블. ECMWF(~15일)와 GFS 0.5°(~33일)를 각각 요약한다.
// 모델 갱신이 6시간 주기라 캐시 30분. 키 불필요(비상업 용도 한정).
// view=models면 예보 비교용 결정론 예보(server/models.ts). 함수 개수 한도(Hobby 12개) 때문에 여기서 함께 받는다.
import { summarizeEnsemble, type EnsembleHourly } from "../server/ensemble.js";
import { badShape } from "../server/anomaly.js";
import { fetchJson, handle, HttpError, numParam } from "../server/http.js";
import { DEFAULT_LOCATION } from "../server/location.js";
import { fetchModels } from "../server/models.js";
import { tracked } from "../server/monitor.js";

const MODELS = { ecmwf: "ecmwf_ifs025", gfs: "gfs05" } as const;

async function model(lat: number, lon: number, name: string) {
  const qs = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lon),
    hourly: "temperature_2m,precipitation",
    models: name,
    forecast_days: "35",
    timezone: "Asia/Seoul",
  });
  const data = await tracked("openMeteo", name, () =>
    fetchJson<{ hourly: EnsembleHourly }>(`https://ensemble-api.open-meteo.com/v1/ensemble?${qs}`),
  );
  // 대조 멤버 키가 없으면 멤버01로 확인(모델마다 다를 수 있다)
  const sfx = data?.hourly && "temperature_2m" in data.hourly ? "" : "_member01";
  if (
    badShape("openMeteo", name, data, ["hourly"]) ||
    badShape("openMeteo", name, data.hourly, ["time", `temperature_2m${sfx}`, `precipitation${sfx}`], "hourly.")
  )
    throw new HttpError(502, `응답 형식 변경: ${name}`);
  return summarizeEnsemble(data.hourly);
}

export const GET = handle(1800, async (url) => {
  const lat = numParam(url, "lat", DEFAULT_LOCATION.lat);
  const lon = numParam(url, "lon", DEFAULT_LOCATION.lon);
  if (url.searchParams.get("view") === "models") return fetchModels(lat, lon);
  const [ecmwf, gfs] = await Promise.all([model(lat, lon, MODELS.ecmwf), model(lat, lon, MODELS.gfs)]);
  return { ecmwf, gfs };
});
