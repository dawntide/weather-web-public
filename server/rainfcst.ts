// 예측 강수 지도: 위치 주변 격자점마다 Open-Meteo 시간별 강수량을 받아 프레임(시각별 격자)으로 묶는다.
// 기상청 초단기 강수예측(API허브 nph-qpf_ana_img)은 지도·범례가 박힌 PNG라 겹쳐 그릴 수 없어서 쓰지 않는다.
// Open-Meteo의 KMA 모델은 2026-03 KIM 전환 뒤 갱신이 멈춰 있어 한반도를 덮는 JMA MSM(5km, 3시간 갱신)을 쓴다.

/** 격자: 위도 9줄 × 경도 9칸. 지점 하나가 Open-Meteo 호출 1회로 집계되므로 늘리면 한도를 그만큼 쓴다 */
export const ROWS = 9;
export const COLS = 9;
const LAT_STEP = 0.35;
const LON_STEP = 0.5;
/** 중심을 0.5° 단위로 맞춰 가까운 위치끼리 CDN 캐시를 같이 쓴다 */
const SNAP = 0.5;

export interface RainGrid {
  /** 남서·북동 꼭짓점 [위도, 경도] (격자점 중심 기준) */
  bounds: [[number, number], [number, number]];
  rows: number;
  cols: number;
  /** 지점 순서: 남쪽 줄부터, 줄 안에서는 서쪽부터 */
  points: { lat: number; lon: number }[];
}

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

export function rainGrid(lat: number, lon: number): RainGrid {
  const cLat = Math.round(lat / SNAP) * SNAP;
  const cLon = Math.round(lon / SNAP) * SNAP;
  const s = round(cLat - (LAT_STEP * (ROWS - 1)) / 2);
  const w = round(cLon - (LON_STEP * (COLS - 1)) / 2);
  const points: RainGrid["points"] = [];
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < COLS; c++) points.push({ lat: round(s + r * LAT_STEP), lon: round(w + c * LON_STEP) });
  return {
    bounds: [
      [s, w],
      [round(s + LAT_STEP * (ROWS - 1)), round(w + LON_STEP * (COLS - 1))],
    ],
    rows: ROWS,
    cols: COLS,
    points,
  };
}

/** Open-Meteo 여러 지점 응답 한 칸(timeformat=unixtime) */
export interface PointHourly {
  hourly?: { time?: number[]; precipitation?: (number | null)[] };
}

export interface RainFrame {
  /** 이 시각까지 1시간 강수량(Unix 초, 정시) */
  time: number;
  /** 지점 순서대로 mm(0.1 단위) */
  mm: number[];
}

/** 지금 이후 정시부터 n개 프레임. 지점마다 시각 배열이 같다고 보지 않고 첫 지점 기준으로 찾아 맞춘다 */
export function rainFrames(points: PointHourly[], nowSec: number, n: number): RainFrame[] {
  const times = (points[0]?.hourly?.time ?? []).filter((t) => t > nowSec).slice(0, n);
  return times.map((time) => ({
    time,
    mm: points.map((p) => {
      const i = p.hourly?.time?.indexOf(time) ?? -1;
      const v = i >= 0 ? p.hourly?.precipitation?.[i] : null;
      return typeof v === "number" && v > 0 ? round(v, 1) : 0;
    }),
  }));
}
