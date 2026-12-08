// 위경도 → 각 API의 지점 코드. 위치를 안 주면 서울(종로) 기준.
export const DEFAULT_LOCATION = {
  lat: 37.57,
  lon: 126.98,
  /** 중기 육상예보 구역 (서울·인천·경기) */
  midLandRegId: "11B00000",
  /** 중기 기온 지점 (서울) */
  midTaRegId: "11B10101",
  /** 에어코리아 측정소 */
  airStation: "종로구",
  /** ASOS 지점번호 (평년값) */
  asosStn: 108,
  /** 기상특보 시·도 구역 */
  warnArea: "서울",
  /** 대기질 예보 권역 */
  dustRegion: "서울",
};

interface Point {
  lat: number;
  lon: number;
}

/** 가까운 순 비교용 거리 제곱(km²). 국내 범위라 등장방형 근사로 충분하다. */
function dist2(a: Point, b: Point): number {
  const kx = 111.32 * Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
  const dx = (a.lon - b.lon) * kx;
  const dy = (a.lat - b.lat) * 110.57;
  return dx * dx + dy * dy;
}

export function nearest<T extends Point>(p: Point, list: readonly T[]): T {
  let best = list[0];
  let bestD = Infinity;
  for (const item of list) {
    const d = dist2(p, item);
    if (d < bestD) {
      best = item;
      bestD = d;
    }
  }
  return best;
}

/** 중기 기온 지점과 그 지점이 속한 육상예보 구역 (중기예보 활용가이드의 주요 도시) */
const MID_CITIES = [
  { name: "서울", lat: 37.57, lon: 126.98, ta: "11B10101", land: "11B00000" },
  { name: "인천", lat: 37.46, lon: 126.71, ta: "11B20201", land: "11B00000" },
  { name: "수원", lat: 37.26, lon: 127.03, ta: "11B20601", land: "11B00000" },
  { name: "파주", lat: 37.76, lon: 126.78, ta: "11B20305", land: "11B00000" },
  { name: "춘천", lat: 37.88, lon: 127.73, ta: "11D10301", land: "11D10000" },
  { name: "원주", lat: 37.34, lon: 127.92, ta: "11D10401", land: "11D10000" },
  { name: "강릉", lat: 37.75, lon: 128.88, ta: "11D20501", land: "11D20000" },
  { name: "대전", lat: 36.35, lon: 127.38, ta: "11C20401", land: "11C20000" },
  { name: "서산", lat: 36.78, lon: 126.45, ta: "11C20101", land: "11C20000" },
  { name: "세종", lat: 36.48, lon: 127.29, ta: "11C20404", land: "11C20000" },
  { name: "청주", lat: 36.64, lon: 127.49, ta: "11C10301", land: "11C10000" },
  { name: "광주", lat: 35.16, lon: 126.85, ta: "11F20501", land: "11F20000" },
  { name: "목포", lat: 34.81, lon: 126.39, ta: "21F20801", land: "11F20000" },
  { name: "여수", lat: 34.76, lon: 127.66, ta: "11F20401", land: "11F20000" },
  { name: "전주", lat: 35.82, lon: 127.15, ta: "11F10201", land: "11F10000" },
  { name: "군산", lat: 35.97, lon: 126.74, ta: "21F10501", land: "11F10000" },
  { name: "부산", lat: 35.18, lon: 129.08, ta: "11H20201", land: "11H20000" },
  { name: "울산", lat: 35.54, lon: 129.31, ta: "11H20101", land: "11H20000" },
  { name: "창원", lat: 35.23, lon: 128.68, ta: "11H20301", land: "11H20000" },
  { name: "대구", lat: 35.87, lon: 128.6, ta: "11H10701", land: "11H10000" },
  { name: "안동", lat: 36.57, lon: 128.73, ta: "11H10501", land: "11H10000" },
  { name: "포항", lat: 36.02, lon: 129.34, ta: "11H10201", land: "11H10000" },
  { name: "제주", lat: 33.5, lon: 126.53, ta: "11G00201", land: "11G00000" },
  { name: "서귀포", lat: 33.25, lon: 126.56, ta: "11G00401", land: "11G00000" },
] as const;

export function midRegion(p: Point) {
  const c = nearest(p, MID_CITIES);
  return { name: c.name, landRegId: c.land, taRegId: c.ta };
}

/** 1991~2020 평년값이 있는 ASOS 지점(1973년 이전 관측 시작) */
const ASOS_STATIONS: readonly (Point & { stn: number; name: string })[] = [
  [90, "속초", 38.25, 128.56], [95, "철원", 38.15, 127.3], [98, "동두천", 37.9, 127.06], [99, "파주", 37.89, 126.77],
  [100, "대관령", 37.68, 128.72], [101, "춘천", 37.9, 127.74], [102, "백령도", 37.97, 124.71], [105, "강릉", 37.75, 128.89],
  [106, "동해", 37.51, 129.12], [108, "서울", 37.57, 126.97], [112, "인천", 37.48, 126.62], [114, "원주", 37.34, 127.95],
  [115, "울릉도", 37.48, 130.9], [119, "수원", 37.26, 126.98], [121, "영월", 37.18, 128.46], [127, "충주", 36.97, 127.95],
  [129, "서산", 36.78, 126.49], [130, "울진", 36.99, 129.41], [131, "청주", 36.64, 127.44], [133, "대전", 36.37, 127.37],
  [135, "추풍령", 36.22, 127.99], [136, "안동", 36.57, 128.71], [137, "상주", 36.41, 128.16], [138, "포항", 36.03, 129.38],
  [140, "군산", 36.0, 126.76], [143, "대구", 35.88, 128.65], [146, "전주", 35.82, 127.15], [152, "울산", 35.58, 129.33],
  [155, "창원", 35.17, 128.57], [156, "광주", 35.17, 126.89], [159, "부산", 35.1, 129.03], [162, "통영", 34.85, 128.44],
  [165, "목포", 34.82, 126.38], [168, "여수", 34.74, 127.74], [169, "흑산도", 34.69, 125.45], [170, "완도", 34.4, 126.7],
  [184, "제주", 33.51, 126.53], [185, "고산", 33.29, 126.16], [188, "성산", 33.39, 126.88], [189, "서귀포", 33.25, 126.57],
  [192, "진주", 35.16, 128.04], [201, "강화", 37.71, 126.45], [202, "양평", 37.49, 127.49], [203, "이천", 37.26, 127.48],
  [211, "인제", 38.06, 128.17], [212, "홍천", 37.68, 127.88], [216, "태백", 37.17, 128.99], [221, "제천", 37.16, 128.19],
  [226, "보은", 36.49, 127.73], [232, "천안", 36.76, 127.29], [235, "보령", 36.33, 126.56], [236, "부여", 36.27, 126.92],
  [238, "금산", 36.11, 127.48], [243, "부안", 35.73, 126.72], [244, "임실", 35.61, 127.29], [245, "정읍", 35.56, 126.87],
  [247, "남원", 35.41, 127.33], [248, "장수", 35.66, 127.52], [260, "장흥", 34.69, 126.92], [261, "해남", 34.55, 126.57],
  [262, "고흥", 34.62, 127.28], [271, "봉화", 36.94, 128.91], [272, "영주", 36.87, 128.52], [273, "문경", 36.63, 128.15],
  [277, "영덕", 36.53, 129.41], [278, "의성", 36.36, 128.69], [279, "구미", 36.13, 128.32], [281, "영천", 35.98, 128.95],
  [284, "거창", 35.67, 127.91], [285, "합천", 35.57, 128.17], [288, "밀양", 35.49, 128.74], [289, "산청", 35.41, 127.88],
  [294, "거제", 34.89, 128.6], [295, "남해", 34.82, 127.93],
].map(([stn, name, lat, lon]) => ({ stn: stn as number, name: name as string, lat: lat as number, lon: lon as number }));

export function asosStation(p: Point) {
  const s = nearest(p, ASOS_STATIONS);
  return { stn: s.stn, name: s.name };
}

/** 쿼리의 lat/lon이 둘 다 있으면 위치로 본다 */
export function pointParam(url: URL): Point | null {
  const lat = Number(url.searchParams.get("lat"));
  const lon = Number(url.searchParams.get("lon"));
  if (!url.searchParams.has("lat") || !url.searchParams.has("lon") || !Number.isFinite(lat) || !Number.isFinite(lon))
    return null;
  return { lat, lon };
}

// ASOS 지점 → 기상특보 발효현황의 최상위 구역 이름(시·도, 서해5도, 울릉도.독도)
const WARN_AREA: Record<string, string> = {
  ...Object.fromEntries(["철원", "대관령", "춘천", "강릉", "동해", "원주", "영월", "인제", "홍천", "태백", "속초"].map((n) => [n, "강원도"])),
  ...Object.fromEntries(["동두천", "파주", "수원", "양평", "이천"].map((n) => [n, "경기도"])),
  ...Object.fromEntries(["충주", "청주", "추풍령", "제천", "보은"].map((n) => [n, "충청북도"])),
  ...Object.fromEntries(["서산", "천안", "보령", "부여", "금산"].map((n) => [n, "충청남도"])),
  ...Object.fromEntries(["군산", "전주", "부안", "임실", "정읍", "남원", "장수"].map((n) => [n, "전북자치도"])),
  ...Object.fromEntries(["목포", "여수", "흑산도", "완도", "장흥", "해남", "고흥"].map((n) => [n, "전라남도"])),
  ...Object.fromEntries(
    ["울진", "안동", "상주", "포항", "봉화", "영주", "문경", "영덕", "의성", "구미", "영천"].map((n) => [n, "경상북도"]),
  ),
  ...Object.fromEntries(["창원", "통영", "진주", "거창", "합천", "밀양", "산청", "거제", "남해"].map((n) => [n, "경상남도"])),
  ...Object.fromEntries(["제주", "고산", "성산", "서귀포"].map((n) => [n, "제주도"])),
  강화: "인천",
  백령도: "서해5도",
  울릉도: "울릉도.독도",
};

/** 위치의 기상특보 시·도 구역. 시·군 단위는 구역 이름이 지점명과 달라 맞추지 않는다. */
export function warnArea(p: Point): string {
  const name = asosStation(p).name;
  return WARN_AREA[name] ?? name; // 서울·인천·대전·광주·대구·부산·울산은 지점명이 곧 구역명
}

// 기상특보 시·도 구역 → 대기질 예보 권역. 경기·강원은 다시 둘로 나뉜다.
const DUST_REGION: Record<string, string> = {
  경기도: "경기남부",
  강원도: "영서",
  충청북도: "충북",
  충청남도: "충남",
  전북자치도: "전북",
  전라남도: "전남",
  경상북도: "경북",
  경상남도: "경남",
  제주도: "제주",
  서해5도: "인천",
  "울릉도.독도": "경북",
};
const DUST_NORTH_GYEONGGI = new Set(["동두천", "파주"]);
const DUST_YEONGDONG = new Set(["속초", "강릉", "동해", "태백"]);

/** 위치의 대기질 예보 권역(서울, 경기북부, 영동 등). 세종은 ASOS 지점이 없어 대전·청주로 잡힌다. */
export function dustRegion(p: Point): string {
  const name = asosStation(p).name;
  if (DUST_NORTH_GYEONGGI.has(name)) return "경기북부";
  if (DUST_YEONGDONG.has(name)) return "영동";
  const area = warnArea(p);
  return DUST_REGION[area] ?? area;
}
