// 0~3일: 기상청 초단기실황(현재) + 초단기예보(6시간, 강수 임박 판단) + 단기예보(시간별) + 어제 대비 기온 차(Open-Meteo). 캐시 10분.
import { ultraFcstBaseTime, ultraNowcastBaseTime } from "../server/base-time.js";
import { callDataGoKr } from "../server/datagokr.js";
import { fetchJson, handle, numParam } from "../server/http.js";
import { latLonToGrid } from "../server/kma-grid.js";
import { DEFAULT_LOCATION } from "../server/location.js";
import { tracked } from "../server/monitor.js";
import { groupVilage, vilageFcst, type VilageItem } from "../server/vilage.js";
import { yesterdayDiff, type TempHourly } from "../server/yesterday.js";

const BASE = "https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0";

function vsYesterday(lat: number, lon: number, now: Date) {
  const qs = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lon),
    hourly: "temperature_2m",
    past_days: "1",
    forecast_days: "1",
    timezone: "Asia/Seoul",
  });
  return tracked("openMeteo", "temperature_2m", () =>
    fetchJson<{ hourly: TempHourly }>(`https://api.open-meteo.com/v1/forecast?${qs}`),
  ).then((d) => yesterdayDiff(d.hourly, now));
}

export const GET = handle(600, async (url) => {
  const lat = numParam(url, "lat", DEFAULT_LOCATION.lat);
  const lon = numParam(url, "lon", DEFAULT_LOCATION.lon);
  const { nx, ny } = latLonToGrid(lat, lon);
  const now = new Date();
  const nc = ultraNowcastBaseTime(now);
  const uf = ultraFcstBaseTime(now);

  const [fcst, ncst, ultra, diff] = await Promise.all([
    vilageFcst(nx, ny, now),
    callDataGoKr<{ category: string; obsrValue: string }>(`${BASE}/getUltraSrtNcst`, {
      base_date: nc.baseDate,
      base_time: nc.baseTime,
      nx,
      ny,
      pageNo: 1,
      numOfRows: 20,
    }),
    // 실패해도 나머지는 보여준다
    callDataGoKr<VilageItem>(`${BASE}/getUltraSrtFcst`, {
      base_date: uf.baseDate,
      base_time: uf.baseTime,
      nx,
      ny,
      pageNo: 1,
      numOfRows: 60,
    }).catch(() => null),
    vsYesterday(lat, lon, now).catch(() => null),
  ]);

  return {
    grid: { nx, ny },
    now: { base: nc, values: Object.fromEntries(ncst.map((i) => [i.category, i.obsrValue])) },
    yesterday: diff === null ? null : { diff },
    soon: ultra ? { base: uf, hours: groupVilage(ultra) } : null,
    forecast: { base: { baseDate: fcst.baseDate, baseTime: fcst.baseTime }, hours: groupVilage(fcst.items), extremes: fcst.extremes },
  };
});
