// 위치 목록·선택 상태(localStorage), 현재 위치, 지명 검색. 지명 검색·역지오코딩은 OSM Nominatim.
export interface Place {
  name: string;
  lat: number;
  lon: number;
}

/** 선택: 저장 목록의 인덱스, 또는 "gps"(현재 위치) */
export type Selection = number | "gps";

const KEY_PLACES = "wx.places";
const KEY_SELECTED = "wx.selected";
const KEY_GPS = "wx.gps";
export const DEFAULT_PLACE: Place = { name: "서울 종로", lat: 37.57, lon: 126.98 };

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 사파리 개인 정보 보호 모드 등: 저장 없이 계속 쓴다
  }
}

export function loadPlaces(): Place[] {
  const list = read<Place[]>(KEY_PLACES, []);
  return Array.isArray(list) && list.length ? list : [DEFAULT_PLACE];
}

export const savePlaces = (list: Place[]) => write(KEY_PLACES, list);

export function loadSelection(places: Place[]): Selection {
  const s = read<Selection>(KEY_SELECTED, 0);
  return s === "gps" || (typeof s === "number" && s >= 0 && s < places.length) ? s : 0;
}

export const saveSelection = (s: Selection) => write(KEY_SELECTED, s);

/** 마지막으로 얻은 현재 위치. 권한 거부·실패 시 이걸로 먼저 보여준다. */
export const lastGps = () => read<Place | null>(KEY_GPS, null);

/** API 쿼리. 소수 2자리(약 1km)로 반올림해 CDN 캐시를 공유하고 정확한 위치는 보내지 않는다. */
export const placeQuery = (p: Place) => `lat=${p.lat.toFixed(2)}&lon=${p.lon.toFixed(2)}`;

export function currentPosition(): Promise<{ lat: number; lon: number }> {
  return new Promise((resolve, reject) => {
    if (!("geolocation" in navigator)) return reject(new Error("이 브라우저는 위치를 지원하지 않아요"));
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
      (err) => reject(new Error(err.code === err.PERMISSION_DENIED ? "위치 권한이 꺼져 있어요" : "위치를 찾지 못했어요")),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 10 * 60_000 },
    );
  });
}

const NOMINATIM = "https://nominatim.openstreetmap.org";

interface NominatimAddress {
  city?: string;
  county?: string;
  borough?: string;
  city_district?: string;
  suburb?: string;
  quarter?: string;
  town?: string;
  village?: string;
}

/** 역지오코딩 주소 → "종로구 사직동" 같은 짧은 이름 */
export function shortName(a: NominatimAddress): string {
  const district = a.borough ?? a.city_district ?? a.county ?? a.city;
  const local = a.suburb ?? a.quarter ?? a.town ?? a.village;
  return [district, local].filter(Boolean).join(" ");
}

export const saveGps = (p: Place) => write(KEY_GPS, p);

/** 좌표 → 짧은 지명. 실패하면 "" (이름 없이도 날씨는 보여준다) */
export async function reverseName(lat: number, lon: number): Promise<string> {
  try {
    const qs = new URLSearchParams({ lat: String(lat), lon: String(lon), format: "jsonv2", zoom: "14", "accept-language": "ko" });
    const res = await fetch(`${NOMINATIM}/reverse?${qs}`);
    return res.ok ? shortName(((await res.json()) as { address?: NominatimAddress }).address ?? {}) : "";
  } catch {
    return "";
  }
}

export interface SearchResult extends Place {
  /** 종류 · 상위 행정구역 (예: "도로 · 경기도 시흥시 은행동") */
  detail: string;
  /** 번지까지 맞은 결과인지 */
  exact: boolean;
}

interface NominatimRow {
  name: string;
  display_name: string;
  lat: string;
  lon: string;
  addresstype?: string;
  address?: NominatimAddress & { road?: string; house_number?: string };
}

const KIND: Record<string, string> = {
  road: "도로",
  building: "건물",
  house: "건물",
  amenity: "장소",
  shop: "장소",
  tourism: "장소",
  leisure: "장소",
  railway: "역",
  station: "역",
  neighbourhood: "동네",
  quarter: "동네",
  suburb: "동네",
  village: "동네",
  hamlet: "동네",
  city_district: "행정구역",
  borough: "행정구역",
  county: "행정구역",
  town: "행정구역",
  city: "행정구역",
  province: "행정구역",
  state: "행정구역",
};

/** Nominatim 결과 → 화면용. 같은 이름·같은 동네는 하나로 합친다(OSM은 도로를 구간마다 따로 돌려준다). */
export function toResults(rows: NominatimRow[]): SearchResult[] {
  const seen = new Set<string>();
  const out: SearchResult[] = [];
  for (const r of rows) {
    const a = r.address ?? {};
    // display_name: "18, 검바위2로, 은행동, 시흥시, 경기도, 14905, 대한민국" → 행정구역만 큰 단위부터
    const parts = r.display_name.split(",").map((s) => s.trim());
    const skip = new Set([r.name, a.road, a.house_number, "대한민국"]);
    const area = parts
      .filter((s) => !skip.has(s) && !/^\d{5}$/.test(s))
      .reverse()
      .join(" ");
    const exact = Boolean(a.house_number);
    const street = [a.road, a.house_number].filter(Boolean).join(" ");
    // 건물·장소는 그 이름을, 도로는 "도로명 번지"를 제목으로. 건물의 도로명주소는 상세 줄로 내린다.
    const named = r.name && r.name !== a.road;
    const name = named ? r.name : street || parts[0];
    const where = named && street ? `${area} ${street}` : area;
    const key = `${name}|${where}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const kind = KIND[r.addresstype ?? ""];
    out.push({ name, detail: [kind, where].filter(Boolean).join(" · "), exact, lat: Number(r.lat), lon: Number(r.lon) });
  }
  return out;
}

/** 지명 검색(국내). Nominatim 정책상 입력마다가 아니라 제출할 때만 부른다. */
export async function searchPlaces(q: string): Promise<SearchResult[]> {
  const qs = new URLSearchParams({
    q,
    format: "jsonv2",
    countrycodes: "kr",
    addressdetails: "1",
    limit: "10",
    "accept-language": "ko",
  });
  const res = await fetch(`${NOMINATIM}/search?${qs}`);
  if (!res.ok) throw new Error(`검색 실패 (${res.status})`);
  return toResults((await res.json()) as NominatimRow[]);
}
