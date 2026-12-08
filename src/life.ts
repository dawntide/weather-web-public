// 생활지수: 체감온도·자외선·일출몰. DOM에 의존하지 않아 테스트에서 직접 쓴다.
import type { PollenRes, UvRes } from "./types";

const RAD = Math.PI / 180;

export interface FeelsLike {
  value: number;
  /** 실제 기온과 1℃ 이상 차이 날 때 그 이유 */
  reason: "wind" | "humid" | null;
}

/**
 * 기상청 체감온도. 5~9월은 여름철 식(기온·습도, 습구온도는 Stull 근사),
 * 그 밖에는 겨울철 식(기온 10℃ 이하·풍속 4.8km/h 이상일 때만, 아니면 기온 그대로).
 */
export function feelsLike(t: number, rh: number, windMs: number, month: number): FeelsLike {
  let value = t;
  if (month >= 5 && month <= 9) {
    const tw =
      t * Math.atan(0.151977 * Math.sqrt(rh + 8.313659)) +
      Math.atan(t + rh) -
      Math.atan(rh - 1.67633) +
      0.00391838 * rh ** 1.5 * Math.atan(0.023101 * rh) -
      4.686035;
    value = -0.2442 + 0.55399 * tw + 0.45535 * t - 0.0022 * tw * tw + 0.00278 * tw * t + 3.0;
  } else {
    const v = windMs * 3.6;
    if (t <= 10 && v >= 4.8) value = 13.12 + 0.6215 * t - 11.37 * v ** 0.16 + 0.3965 * v ** 0.16 * t;
  }
  value = Math.round(value * 10) / 10;
  const diff = value - t;
  return { value, reason: diff <= -1 ? "wind" : diff >= 1 ? "humid" : null };
}

/** 기상청 자외선지수 단계. cls는 미세먼지 등급 색 토큰을 같이 쓴다. */
export function uvGrade(uv: number): { text: string; cls: string } {
  const n = Math.round(uv);
  if (n >= 11) return { text: "위험", cls: "worst" };
  if (n >= 8) return { text: "매우높음", cls: "worst" };
  if (n >= 6) return { text: "높음", cls: "bad" };
  if (n >= 3) return { text: "보통", cls: "normal" };
  return { text: "낮음", cls: "good" };
}

export interface UvSummary {
  /** 지금 지수. 저녁 이후 내일 기준이면 null */
  now: number | null;
  day: "오늘" | "내일";
  max: number;
  /** 지수 3(보통) 이상인 첫·마지막 시각. 없으면 null */
  from: number | null;
  to: number | null;
}

/** 오늘 남은 낮 기준 요약. 18시 이후면 내일. */
export function uvSummary(uv: UvRes | null, today: string, tomorrow: string, hour: number): UvSummary | null {
  const pick = hour >= 18 ? tomorrow : today;
  const day = uv?.days.find((d) => d.date === pick);
  if (!day || day.hours.length === 0) return null;
  const strong = day.hours.filter((h) => Math.round(h.uv) >= 3);
  return {
    now: pick === today ? (day.hours.find((h) => h.hour === hour)?.uv ?? null) : null,
    day: pick === today ? "오늘" : "내일",
    max: Math.max(...day.hours.map((h) => h.uv)),
    from: strong.length ? strong[0].hour : null,
    to: strong.length ? strong[strong.length - 1].hour : null,
  };
}

const POLLEN_GRADES = [
  { text: "낮음", cls: "good" },
  { text: "보통", cls: "normal" },
  { text: "높음", cls: "bad" },
  { text: "매우높음", cls: "worst" },
] as const;

/** 꽃가루 위험 단계(0~3). cls는 미세먼지 등급 색 토큰 */
export const pollenGrade = (g: number) => POLLEN_GRADES[Math.min(3, Math.max(0, Math.round(g)))];

/** 화면용: 종류별 오늘부터 3일. 지난 날짜는 뺀다(18시 발표 전 아침엔 어제 발표분을 쓴다) */
export function pollenRows(p: PollenRes | null, today: string): { name: string; days: { date: string; grade: number }[] }[] {
  if (!p) return [];
  return p.types
    .map((t) => ({ name: t.name, days: t.days.filter((d) => d.date >= today).slice(0, 3) }))
    .filter((t) => t.days.length > 0);
}

/**
 * 일출·일몰(KST 자정부터 분). 일출 방정식(태양 고도 -0.833°, 대기 굴절·태양 반지름 보정).
 * 오차 1~2분. 백야·극야면 null.
 */
export function sunTimes(lat: number, lon: number, iso: string): { rise: number; set: number } | null {
  const jdNoon = Date.parse(`${iso}T12:00:00Z`) / 86400_000 + 2440587.5;
  const n = Math.round(jdNoon - 2451545.0 + 0.0008);
  const jStar = n - lon / 360;
  const m = (357.5291 + 0.98560028 * jStar) % 360;
  const c = 1.9148 * Math.sin(m * RAD) + 0.02 * Math.sin(2 * m * RAD) + 0.0003 * Math.sin(3 * m * RAD);
  const lambda = (m + c + 180 + 102.9372) % 360;
  const transit = 2451545.0 + jStar + 0.0053 * Math.sin(m * RAD) - 0.0069 * Math.sin(2 * lambda * RAD);
  const sinDec = Math.sin(lambda * RAD) * Math.sin(23.4397 * RAD);
  const cosDec = Math.cos(Math.asin(sinDec));
  const cosW = (Math.sin(-0.833 * RAD) - Math.sin(lat * RAD) * sinDec) / (Math.cos(lat * RAD) * cosDec);
  if (cosW < -1 || cosW > 1) return null;
  const w = Math.acos(cosW) / RAD / 360;
  const toKstMin = (jd: number) => {
    const ms = (jd - 2440587.5) * 86400_000 + 9 * 3600_000;
    return Math.round((((ms % 86400_000) + 86400_000) % 86400_000) / 60_000);
  };
  return { rise: toKstMin(transit - w), set: toKstMin(transit + w) };
}

/** 분 → "HH:MM" */
export const clock = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
