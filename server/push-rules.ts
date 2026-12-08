// 닫힌 앱 푸시: 비 시작·특보 발효·미세먼지 나쁨을 언제 알릴지. 상태는 구독마다 DB(weather.push_subs)에 저장하고, 여기서는 순수 판단만 한다.
import type { ActiveWarning, PreliminaryWarning } from "./warnings.js";
import type { VilageHour } from "./vilage.js";

export interface PushState {
  /** idle: 비 알림 대기. notified: 이번 비는 이미 알림(건조해질 때까지 다시 안 알림) */
  rain: "idle" | "notified";
  /** 마지막으로 본 특보 키 목록 */
  warn: string[];
  /** 마지막으로 알린 미세먼지 등급(0: 없음, 3: 나쁨, 4: 매우나쁨)과 그 KST 날짜 */
  dust: number;
  dustDay: string;
  /** 가까운 에어코리아 측정소. 측정소 목록 호출(하루 500회 한도)을 아끼려고 기억한다. 위치가 바뀌면 상태째 비운다. */
  station?: string;
  /** 아침 브리핑을 보낸 KST 날짜(YYYYMMDD). 하루 한 번만 보낸다 */
  briefDay?: string;
}

export const INITIAL_STATE: PushState = { rain: "idle", warn: [], dust: 0, dustDay: "" };

/** 구독마다 고르는 알림 종류와 조용한 시간(KST 시, [시작, 끝)). quiet가 null이면 쉬지 않는다. */
export interface PushPrefs {
  rain: boolean;
  warn: boolean;
  dust: boolean;
  quiet: [number, number] | null;
  /** 아침 브리핑 시각(KST 시). null이면 안 보낸다 */
  brief: number | null;
}

export const DEFAULT_PREFS: PushPrefs = { rain: true, warn: true, dust: true, quiet: [23, 6], brief: null };

const hourOk = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= 23;

/** 클라이언트·DB 값을 믿지 않고 빠진 칸은 기본값으로 채운다 */
export function normalizePrefs(v: unknown): PushPrefs {
  const o = (v && typeof v === "object" ? v : {}) as Partial<Record<keyof PushPrefs, unknown>>;
  const bool = (k: "rain" | "warn" | "dust") => (typeof o[k] === "boolean" ? (o[k] as boolean) : DEFAULT_PREFS[k]);
  let quiet = DEFAULT_PREFS.quiet;
  if (o.quiet === null) quiet = null;
  else if (Array.isArray(o.quiet) && hourOk(o.quiet[0]) && hourOk(o.quiet[1]))
    quiet = o.quiet[0] === o.quiet[1] ? null : [o.quiet[0], o.quiet[1]];
  const brief = hourOk(o.brief) ? o.brief : null;
  return { rain: bool("rain"), warn: bool("warn"), dust: bool("dust"), quiet, brief };
}

export interface PushMessage {
  title: string;
  body: string;
  /** 같은 tag는 알림 센터에서 덮어쓴다 */
  tag: string;
  /** 푸시 서비스 보관 시간(초). 늦게 도착하면 의미 없는 알림이라 짧게 */
  ttl: number;
  urgency: "normal" | "high";
}

const PTY_WORD: Record<string, string> = { "1": "비", "2": "비나 눈", "3": "눈", "4": "소나기", "5": "빗방울", "6": "빗방울·눈날림", "7": "눈날림" };
/** 앞으로 몇 시간 안의 강수 시작을 알릴지 */
const RAIN_LEAD_HOURS = 2;

/** 조용한 시간에는 비·미세먼지 알림을 미룬다. 특보는 시간과 상관없이 보낸다. 자정을 넘는 구간(23~6)도 된다. */
export function isQuietHour(quiet: PushPrefs["quiet"], kstHour: number): boolean {
  if (!quiet) return false;
  const [from, to] = quiet;
  return from < to ? kstHour >= from && kstHour < to : kstHour >= from || kstHour < to;
}

const wet = (pty: string | undefined) => pty !== undefined && pty !== "0";

/**
 * 비 알림. nowPty는 초단기실황 PTY, soon은 초단기예보 시각별(6시간), nowKey는 KST YYYYMMDDHH00.
 * 맑은 상태에서 지금 비가 오거나 2시간 안에 시작하면 한 번 알리고, 실황·예보가 모두 마른 뒤에야 다시 대기로 돌아간다.
 */
export function decideRain(
  state: PushState["rain"],
  nowPty: string | undefined,
  soon: VilageHour[],
  nowKey: string,
  quiet: boolean,
  place: string,
): { rain: PushState["rain"]; message: PushMessage | null } {
  const hours = soon.filter((h) => h.date + h.time >= nowKey && h.values.PTY !== undefined);
  const rainingNow = wet(nowPty);
  if (state === "notified") {
    const dry = !rainingNow && !hours.some((h) => wet(h.values.PTY));
    return { rain: dry ? "idle" : "notified", message: null };
  }
  if (quiet) return { rain: "idle", message: null };
  if (rainingNow) {
    const word = PTY_WORD[nowPty!] ?? "비";
    return {
      rain: "notified",
      message: { title: `☔ ${place}`, body: `지금 ${word} 와요`, tag: "rain", ttl: 1800, urgency: "normal" },
    };
  }
  const i = hours.slice(0, RAIN_LEAD_HOURS).findIndex((h) => wet(h.values.PTY));
  if (i < 0) return { rain: "idle", message: null };
  const h = hours[i];
  const word = PTY_WORD[h.values.PTY] ?? "비";
  const rn = h.values.RN1 && h.values.RN1 !== "강수없음" ? ` (${h.values.RN1})` : "";
  const when = i === 0 ? "1시간 안에" : `${Number(h.time.slice(0, 2))}시쯤`;
  return {
    rain: "notified",
    message: { title: `☔ ${place}`, body: `${when} ${word} 시작 예상${rn}`, tag: "rain", ttl: 1800, urgency: "normal" },
  };
}

const activeKey = (w: ActiveWarning) => `A:${w.name}`;
const preKey = (p: PreliminaryWarning) => `P:${p.name}|${p.when}`;

/** 특보 알림. 새로 생긴 특보·예비특보와 해제된 특보를 한 알림으로 묶는다. */
export function decideWarnings(
  prev: string[],
  active: ActiveWarning[],
  preliminary: PreliminaryWarning[],
  place: string,
): { warn: string[]; message: PushMessage | null } {
  const keys = [...active.map(activeKey), ...preliminary.map(preKey)];
  const seen = new Set(prev);
  const lines: string[] = [];
  const titles: string[] = [];
  for (const w of active) {
    if (seen.has(activeKey(w))) continue;
    titles.push(`${w.name} 발효`);
    lines.push(`${w.name} 발효 · ${w.areas.join(", ")}`);
  }
  for (const p of preliminary) {
    if (seen.has(preKey(p))) continue;
    titles.push(`${p.name} 예비특보`);
    lines.push(`${p.name} 예비특보 · ${p.when}`);
  }
  const now = new Set(keys);
  for (const k of prev) {
    if (!k.startsWith("A:") || now.has(k)) continue;
    titles.push(`${k.slice(2)} 해제`);
    lines.push(`${k.slice(2)} 해제`);
  }
  if (lines.length === 0) return { warn: keys, message: null };
  const severe = active.some((w) => w.level === "경보" && !seen.has(activeKey(w)));
  return {
    warn: keys,
    message: {
      title: `${severe ? "🚨" : "⚠️"} ${place} · ${titles.length === 1 ? titles[0] : `특보 ${titles.length}건`}`,
      body: lines.join("\n"),
      tag: "warn",
      ttl: 6 * 3600,
      urgency: severe ? "high" : "normal",
    },
  };
}

const DUST_WORD: Record<number, string> = { 3: "나쁨", 4: "매우나쁨" };

export interface DustReading {
  /** 에어코리아 등급 1 좋음 ~ 4 매우나쁨. 측정 중단이면 빈 문자열 */
  pm10Grade: string;
  pm25Grade: string;
  pm10Value: string;
  pm25Value: string;
}

/**
 * 미세먼지 알림. 미세먼지·초미세먼지 중 나쁜 쪽이 '나쁨' 이상이 되면 알리고, '매우나쁨'으로 올라가면 한 번 더 알린다.
 * 나쁨↔보통을 오가며 여러 번 울리지 않게, 알린 날이 지나고 보통 이하일 때만 대기로 돌아간다.
 */
export function decideDust(
  state: Pick<PushState, "dust" | "dustDay">,
  r: DustReading,
  today: string,
  quiet: boolean,
  place: string,
): { dust: number; dustDay: string; message: PushMessage | null } {
  const grade = (g: string) => (/^[1-4]$/.test(g) ? Number(g) : 0);
  const g10 = grade(r.pm10Grade);
  const g25 = grade(r.pm25Grade);
  const level = Math.max(g10, g25);
  const keep = { dust: state.dust, dustDay: state.dustDay, message: null };
  if (level === 0) return keep; // 측정값이 없으면 판단하지 않는다
  if (level <= 2) return state.dustDay === today ? keep : { dust: 0, dustDay: state.dustDay, message: null };
  if (level <= state.dust || quiet) return keep;
  const part = (name: string, g: number, v: string) => (g >= 3 ? `${name} ${DUST_WORD[g]}(${v}㎍/㎥)` : "");
  const body = [part("초미세먼지", g25, r.pm25Value), part("미세먼지", g10, r.pm10Value)].filter(Boolean).join(" · ");
  return {
    dust: level,
    dustDay: today,
    message: {
      title: `😷 ${place} · 미세먼지 ${DUST_WORD[level]}`,
      body: `${body}. 마스크를 챙기세요.`,
      tag: "dust",
      ttl: 3 * 3600,
      urgency: "normal",
    },
  };
}

/** 브리핑 시각이 된 첫 회차에 보낸다. 실패하면 같은 시간 안의 다음 회차가 다시 시도하고, 그 시간이 지나면 그날은 건너뛴다 */
export const briefDue = (brief: PushPrefs["brief"], briefDay: string | undefined, kstHour: number, today: string) =>
  brief !== null && kstHour === brief && briefDay !== today;

const SKY_WORD: Record<string, string> = { "1": "맑음", "3": "구름많음", "4": "흐림" };
/** 에어코리아 예보 등급 → 짧은 말. 낮을수록 좋다 */
const DUST_RANK: Record<string, number> = { 좋음: 1, 보통: 2, 나쁨: 3, 매우나쁨: 4 };

const ampm = (h: number) => (h === 0 ? "자정" : h < 12 ? `오전 ${h}시` : h === 12 ? "정오" : `오후 ${h - 12}시`);

/**
 * 아침 브리핑 한 통. hours는 단기예보 시각별, today는 KST YYYYMMDD, dust는 오늘 권역 예보 등급 텍스트(없으면 null).
 * 오늘 예보가 하나도 없으면 null(보내지 않는다)
 */
export function briefMessage(
  hours: VilageHour[],
  today: string,
  dust: { pm10: string | null; pm25: string | null } | null,
  place: string,
): PushMessage | null {
  const day = hours.filter((h) => h.date === today);
  const temps = day.map((h) => Number(h.values.TMP)).filter(Number.isFinite);
  if (temps.length === 0) return null;
  // TMN·TMX는 발표 시각에 따라 빠질 수 있어 남은 시각별 기온으로 채운다
  const pick = (k: "TMN" | "TMX") => {
    const v = Number(day.find((h) => h.values[k] !== undefined)?.values[k]);
    return Number.isFinite(v) ? v : null;
  };
  const low = Math.round(pick("TMN") ?? Math.min(...temps));
  const high = Math.round(pick("TMX") ?? Math.max(...temps));

  const parts: string[] = [];
  const wetHour = day.find((h) => wet(h.values.PTY));
  const pop = Math.max(0, ...day.map((h) => Number(h.values.POP)).filter(Number.isFinite));
  if (wetHour) {
    parts.push(`${ampm(Number(wetHour.time.slice(0, 2)))}부터 ${PTY_WORD[wetHour.values.PTY] ?? "비"} (${pop}%)`);
  } else {
    const noon = day.find((h) => h.time === "1200") ?? day[Math.floor(day.length / 2)];
    const sky = SKY_WORD[noon.values.SKY] ?? "";
    parts.push(pop >= 30 ? `${sky ? `${sky}, ` : ""}비 올 확률 ${pop}%` : sky || "비 소식 없음");
  }
  if (dust && (dust.pm10 || dust.pm25)) {
    const worst = [dust.pm10, dust.pm25].reduce<string | null>(
      (a, b) => ((DUST_RANK[b ?? ""] ?? 0) > (DUST_RANK[a ?? ""] ?? 0) ? b : a),
      null,
    );
    if (worst) parts.push(`미세먼지 ${worst}`);
  }
  return {
    title: `🌅 ${place} · ${low}° / ${high}°`,
    body: parts.join(" · "),
    tag: "brief",
    ttl: 3 * 3600,
    urgency: "normal",
  };
}
