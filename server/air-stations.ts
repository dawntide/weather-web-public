// 에어코리아 측정소 목록(측정소정보 서비스)에서 가장 가까운 측정소를 찾는다.
// 목록은 거의 바뀌지 않으므로 함수 인스턴스가 살아 있는 동안 하루 메모리에 둔다.
import { callDataGoKr } from "./datagokr.js";
import { nearest } from "./location.js";

const ENDPOINT = "https://apis.data.go.kr/B552584/MsrstnInfoInqireSvc/getMsrstnList";
const TTL_MS = 86400_000;

interface StationRow {
  stationName: string;
  dmX: string;
  dmY: string;
  mangName?: string;
}

export interface AirStation {
  name: string;
  lat: number;
  lon: number;
}

/** dmX/dmY 중 위도를 범위로 가린다 (국내 위도 33~39, 경도 124~132) */
export function toStations(rows: StationRow[]): AirStation[] {
  return rows
    // 도로변 측정소는 생활권 대기를 대표하지 않으므로 뺀다
    .filter((r) => r.mangName !== "도로변대기")
    .map((r) => {
      const a = Number(r.dmX);
      const b = Number(r.dmY);
      return a < b ? { name: r.stationName, lat: a, lon: b } : { name: r.stationName, lat: b, lon: a };
    })
    .filter((s) => s.name && Number.isFinite(s.lat) && Number.isFinite(s.lon) && s.lat > 30 && s.lat < 40);
}

let cache: { at: number; list: Promise<AirStation[]> } | null = null;

function stations(): Promise<AirStation[]> {
  if (!cache || Date.now() - cache.at > TTL_MS) {
    const list = callDataGoKr<StationRow>(ENDPOINT, { pageNo: 1, numOfRows: 1000 }).then(toStations);
    cache = { at: Date.now(), list };
    // 실패한 조회는 캐시에 남기지 않는다
    list.catch(() => (cache = null));
  }
  return cache.list;
}

export async function nearestAirStation(lat: number, lon: number): Promise<string> {
  const list = await stations();
  if (list.length === 0) throw new Error("측정소 목록이 비어 있습니다");
  return nearest({ lat, lon }, list).name;
}

/** 가까운 순 측정소 n곳. 가장 가까운 곳이 측정값을 못 줄 때 다음 곳으로 채운다 */
export async function nearestAirStations(lat: number, lon: number, n: number): Promise<string[]> {
  const list = await stations();
  if (list.length === 0) throw new Error("측정소 목록이 비어 있습니다");
  const d = (s: AirStation) => (s.lat - lat) ** 2 + (s.lon - lon) ** 2;
  return [...list].sort((a, b) => d(a) - d(b)).slice(0, n).map((s) => s.name);
}
