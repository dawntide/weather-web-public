// 예보 비교용 결정론 예보(Open-Meteo forecast API). ECMWF IFS 0.25°와 GFS를 한 번에 받아 모델별 시간 열로 나눈다.
// 시각 키는 기상청 단기예보와 같은 "YYYYMMDDHHmm"(KST)로 맞춰 화면에서 바로 겹쳐 그린다.
// Vercel Hobby 함수 12개 한도 때문에 엔드포인트를 따로 두지 않고 /api/ensemble?view=models로 받는다.
import { badShape } from "./anomaly.js";
import { fetchJson, HttpError } from "./http.js";
import { tracked } from "./monitor.js";

export const FCST_MODELS = { ecmwf: "ecmwf_ifs025", gfs: "gfs_seamless" } as const;
export type FcstModel = keyof typeof FCST_MODELS;

export interface ModelHourly {
  time: string[]; // "YYYY-MM-DDTHH:00" (timezone=Asia/Seoul)
  [key: string]: (number | null)[] | string[];
}

export interface ModelSeries {
  /** "YYYYMMDDHHmm" KST */
  time: string[];
  /** 기온 ℃(소수 1자리). 모델 예보 기간이 끝나면 null */
  temp: (number | null)[];
  /** 1시간 강수량 mm */
  rain: (number | null)[];
}

/** 응답에 있어야 하는 hourly 키 */
export const modelKeys = (m: FcstModel) => [`temperature_2m_${FCST_MODELS[m]}`, `precipitation_${FCST_MODELS[m]}`];

const num = (v: unknown, digits: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.round(v * 10 ** digits) / 10 ** digits : null;

/** 한 모델 열을 꺼낸다. 끝쪽의 값 없는 시각(모델 기간 밖)은 잘라낸다 */
export function splitModel(hourly: ModelHourly, m: FcstModel): ModelSeries {
  const [tk, rk] = modelKeys(m);
  const temps = (hourly[tk] ?? []) as (number | null)[];
  const rains = (hourly[rk] ?? []) as (number | null)[];
  let end = hourly.time.length;
  while (end > 0 && num(temps[end - 1], 1) === null) end--;
  const out: ModelSeries = { time: [], temp: [], rain: [] };
  for (let i = 0; i < end; i++) {
    out.time.push(hourly.time[i].replace(/[-T:]/g, ""));
    out.temp.push(num(temps[i], 1));
    out.rain.push(num(rains[i], 1));
  }
  return out;
}

export async function fetchModels(lat: number, lon: number) {
  const qs = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lon),
    hourly: "temperature_2m,precipitation",
    models: Object.values(FCST_MODELS).join(","),
    forecast_days: "6",
    timezone: "Asia/Seoul",
  });
  const data = await tracked("openMeteo", "forecast_models", () =>
    fetchJson<{ hourly: ModelHourly }>(`https://api.open-meteo.com/v1/forecast?${qs}`),
  );
  if (
    badShape("openMeteo", "forecast_models", data, ["hourly"]) ||
    badShape("openMeteo", "forecast_models", data.hourly, ["time", ...modelKeys("ecmwf"), ...modelKeys("gfs")], "hourly.")
  )
    throw new HttpError(502, "응답 형식 변경: forecast_models");
  return { ecmwf: splitModel(data.hourly, "ecmwf"), gfs: splitModel(data.hourly, "gfs") };
}
