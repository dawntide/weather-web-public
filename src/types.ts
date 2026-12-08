// 프록시(/api/*) 응답 형태. 서버 코드의 반환값과 맞춘다.

export interface ShortRes {
  now: { values: Record<string, string> };
  /** 지금 − 어제 같은 시각 기온(℃). 실패하거나 이 필드가 생기기 전 저장본이면 없다 */
  yesterday?: { diff: number } | null;
  /** 초단기예보 6시간. 실패하면 null */
  soon: { hours: { date: string; time: string; values: Record<string, string> }[] } | null;
  forecast: {
    hours: { date: string; time: string; values: Record<string, string> }[];
    /** 오늘 최저·최고가 최신 발표분에서 빠졌을 때 당일 02시 발표분에서 보충한 값. 없으면 생략 */
    extremes?: Record<string, { TMN?: string; TMX?: string }>;
  };
}

export interface AlertsRes {
  area: string;
  issuedAt: string | null;
  /** 발효 시각. 이 필드가 생기기 전 저장본에는 없다 */
  effectiveAt?: string | null;
  active: { name: string; level: "주의보" | "경보" | "기타"; areas: string[] }[];
  preliminary: { name: string; when: string; areas: string[] }[];
}

export interface MidRes {
  tmFc: string;
  days: {
    dayOffset: number;
    wfAm: string | null;
    wfPm: string | null;
    popAm: number | null;
    popPm: number | null;
    tmin: number | null;
    tmax: number | null;
  }[];
}

export interface Band {
  p10: number;
  /** 사분위. 이 필드가 생기기 전 저장본에는 없다 */
  p25?: number;
  p50: number;
  p75?: number;
  p90: number;
}

export interface EnsembleDay {
  date: string; // YYYY-MM-DD
  members: number;
  tmax: Band;
  tmin: Band;
  rainRatio: number;
}

export interface EnsembleRes {
  ecmwf: EnsembleDay[];
  gfs: EnsembleDay[];
}

export interface AirRes {
  station: string;
  dataTime: string | null;
  pm10: { value: string; grade: string } | null;
  pm25: { value: string; grade: string } | null;
}

export interface NormalDay {
  mm: number;
  dd: number;
  ta: number;
  taMax: number;
  taMin: number;
  rn: number;
}

export interface NormalsRes {
  days: NormalDay[];
}

export interface UvRes {
  days: { date: string; hours: { hour: number; uv: number }[] }[];
}

export interface RadarRes {
  frames: { time: number; base: string }[];
}

/** 예측 강수 격자(/api/rainfcst). mm는 남쪽 줄부터 서쪽→동쪽 순서 */
export interface RainFcstRes {
  model: string;
  bounds: [[number, number], [number, number]];
  rows: number;
  cols: number;
  frames: { time: number; mm: number[] }[];
}

/** 대기질 예보 등급 텍스트(좋음·보통·나쁨·매우나쁨) */
export interface DustFcstRes {
  region: string;
  days: { date: string; pm10: string | null; pm25: string | null }[];
  issued: string | null;
}

/** 꽃가루 농도 위험 지수(기상청). grade 0 낮음·1 보통·2 높음·3 매우높음. season=false면 제공 기간 밖 */
export interface PollenRes {
  area: string;
  season: boolean;
  issued: string | null;
  types: { key: "oak" | "pine" | "weeds"; name: string; days: { date: string; grade: number }[] }[];
}

/** 예보 비교용 결정론 모델 예보. time은 "YYYYMMDDHHmm" KST, 모델 기간이 끝나면 잘린다 */
export interface ModelSeries {
  time: string[];
  temp: (number | null)[];
  rain: (number | null)[];
}

export interface SourcesRes {
  ecmwf: ModelSeries;
  gfs: ModelSeries;
}
