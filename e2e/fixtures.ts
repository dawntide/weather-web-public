// /api/* 목 응답. 시계를 NOW로 고정하고 그 날짜에 맞춰 만든다(외부 API·키 없이 화면만 검증).
import type { AirRes, AlertsRes, DustFcstRes, EnsembleDay, EnsembleRes, MidRes, ModelSeries, NormalsRes, PollenRes, RadarRes, RainFcstRes, ShortRes, SourcesRes, UvRes } from "../src/types";

/** 2026-10-27 09:30 KST */
export const NOW = new Date("2026-10-27T00:30:00Z");
const TODAY = "2026-10-27";

const iso = (n: number) => {
  const d = new Date(`${TODAY}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const compact = (n: number) => iso(n).replace(/-/g, "");
const hh = (h: number) => `${String(h).padStart(2, "0")}00`;

function shortRes(): ShortRes {
  const hours: ShortRes["forecast"]["hours"] = [];
  for (let d = 0; d < 3; d++)
    for (let h = 0; h < 24; h++) {
      const values: Record<string, string> = {
        TMP: String(Math.round(10 + 6 * Math.sin(((h - 9) / 24) * 2 * Math.PI))),
        SKY: h < 12 ? "1" : "3",
        PTY: d === 1 && h >= 15 && h <= 18 ? "1" : "0",
        POP: d === 1 && h >= 15 && h <= 18 ? "70" : "10",
        // 오늘 12~14시는 초단기 강수 배너와 맞춘 강수량(13시 3mm)
        PCP: d === 0 && h >= 12 && h <= 14 ? (h === 13 ? "3.0mm" : "1mm 미만") : d === 1 && h >= 15 && h <= 18 ? "5.0mm" : "강수없음",
        REH: String(50 + (h % 6) * 5),
        // 오늘 15시는 강한 바람(초속 10m) 북서풍
        WSD: d === 0 && h === 15 ? "10.2" : "2.4",
        VEC: d === 0 && h === 15 ? "315" : "200",
      };
      if (h === 6) values.TMN = "5.0";
      if (h === 15) values.TMX = "16.0";
      hours.push({ date: compact(d), time: hh(h), values });
    }
  return {
    now: { values: { T1H: "18.6", REH: "55", WSD: "2.1", PTY: "0" } },
    yesterday: { diff: -2.3 },
    // 12시부터 비 → 강수 배너
    soon: {
      hours: [10, 11, 12, 13, 14, 15].map((h) => ({
        date: compact(0),
        time: hh(h),
        // 단기예보 12~14시 강수량과 같게 둔다. 시간별 띠 앞 6시간은 이 값으로 덮어쓴다
        values: { PTY: h >= 12 && h <= 14 ? "1" : "0", RN1: h === 13 ? "3.0mm" : h >= 12 && h <= 14 ? "1mm 미만" : "강수없음" },
      })),
    },
    forecast: { hours },
  };
}

const mid: MidRes = {
  tmFc: `${compact(0)}0600`,
  days: [4, 5, 6, 7, 8, 9, 10].map((dayOffset) => ({
    dayOffset,
    wfAm: "맑음",
    wfPm: dayOffset === 6 ? "흐리고 비" : "구름많음",
    popAm: 10,
    popPm: dayOffset === 6 ? 60 : 20,
    tmin: 4 + (dayOffset % 3),
    tmax: 14 + (dayOffset % 3),
  })),
};

const band = (mid: number, w: number) => ({ p10: mid - w, p25: mid - w / 2, p50: mid, p75: mid + w / 2, p90: mid + w });
const ensDay = (n: number, members: number): EnsembleDay => ({
  date: iso(n),
  members,
  tmax: band(15 - n * 0.2, 1 + n * 0.15),
  tmin: band(5 - n * 0.2, 1 + n * 0.15),
  rainRatio: n % 4 === 0 ? 0.4 : 0.1,
});
const ensemble: EnsembleRes = {
  ecmwf: Array.from({ length: 15 }, (_, i) => ensDay(i + 1, 51)),
  gfs: Array.from({ length: 33 }, (_, i) => ensDay(i + 1, 31)),
};

const air: AirRes = {
  station: "종로구",
  dataTime: `${TODAY} 09:00`,
  pm10: { value: "35", grade: "2" },
  pm25: { value: "18", grade: "2" },
};

// 10~12월 평년값
const normals: NormalsRes = {
  days: [10, 11, 12].flatMap((mm) =>
    Array.from({ length: 31 }, (_, i) => {
      const ta = 15 - (mm - 10) * 6 - i * 0.2;
      return { mm, dd: i + 1, ta, taMax: ta + 5, taMin: ta - 5, rn: 1 };
    }),
  ),
};

const alerts: AlertsRes = {
  area: "서울",
  issuedAt: `${compact(0)}0800`,
  active: [{ name: "강풍주의보", level: "주의보", areas: ["서울"] }],
  preliminary: [],
};

const uv: UvRes = {
  days: [0, 1].map((n) => ({
    date: iso(n),
    hours: Array.from({ length: 13 }, (_, i) => ({ hour: i + 6, uv: Math.max(0, 5 - Math.abs(i + 6 - 12)) })),
  })),
};

const dust: DustFcstRes = {
  region: "서울",
  issued: `${TODAY} 05시 발표`,
  days: [
    { date: iso(1), pm10: "보통", pm25: "나쁨" },
    { date: iso(2), pm10: "좋음", pm25: "보통" },
  ],
};

/** 아침이라 어제 18시 발표분: 어제 날짜는 화면에서 빠진다 */
const pollen: PollenRes = {
  area: "서울",
  season: true,
  issued: `${compact(-1)}18`,
  types: [{ key: "weeds", name: "잡초류", days: [-1, 0, 1, 2].map((n) => ({ date: iso(n), grade: [1, 2, 1, 0][n + 1] })) }],
};

// 예보 비교: 유럽은 기상청보다 1° 높고 내일 오후 비만 같고, 미국은 2° 낮고 비가 없다 → 오늘 낮 비(기상청만)가 "엇갈려요"
const tmp = (h: number) => Math.round(10 + 6 * Math.sin(((h - 9) / 24) * 2 * Math.PI));
const series = (dt: number, rainy: boolean): ModelSeries => {
  const out: ModelSeries = { time: [], temp: [], rain: [] };
  for (let d = 0; d < 6; d++)
    for (let h = 0; h < 24; h++) {
      out.time.push(compact(d) + hh(h));
      out.temp.push(tmp(h) + dt);
      out.rain.push(rainy && d === 1 && h >= 15 && h <= 18 ? 2.4 : 0);
    }
  return out;
};
const models: SourcesRes = { ecmwf: series(1, true), gfs: series(-2, false) };

const t0 = Math.floor(NOW.getTime() / 1000) - 3600;
const radar: RadarRes = {
  frames: Array.from({ length: 7 }, (_, i) => ({ time: t0 + i * 600, base: `https://tilecache.rainviewer.com/v2/radar/${t0 + i * 600}` })),
};

/** 9×9 격자, 다음 정시부터 6시간. 서쪽에서 들어오는 비 */
const h0 = Math.ceil(NOW.getTime() / 3_600_000) * 3600;
const rainfcst: RainFcstRes = {
  model: "jma_seamless",
  bounds: [
    [36.1, 125],
    [38.9, 129],
  ],
  rows: 9,
  cols: 9,
  frames: Array.from({ length: 6 }, (_, i) => ({
    time: h0 + i * 3600,
    mm: Array.from({ length: 81 }, (_, k) => (k % 9 <= i ? 2.5 : 0)),
  })),
};

export const API: Record<string, unknown> = {
  short: shortRes(),
  mid,
  ensemble,
  air,
  normals,
  alerts,
  uv,
  dustfcst: dust,
  pollen,
  radar,
  rainfcst,
  models,
};

/** 지명 검색(Nominatim) 결과 하나 */
export const SEARCH_HAEUNDAE = [
  {
    name: "해운대구",
    display_name: "해운대구, 부산광역시, 대한민국",
    lat: "35.163",
    lon: "129.163",
    addresstype: "borough",
    address: { borough: "해운대구", city: "부산광역시" },
  },
];

/** 투명 1×1 PNG(지도·레이더 타일 대용) */
export const PNG_1PX = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);
