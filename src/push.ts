// 닫힌 앱 푸시 구독. iOS는 홈 화면에 추가한 앱(16.4+)에서만 PushManager가 생긴다.
import { loadPlaces, type Place } from "./places";

const KEY = "wx.push";
const PREFS_KEY = "wx.push.prefs";
/** 저장 지역 전체 알림이면 마지막으로 서버에 보낸 다른 지역 목록, 아니면 없음 */
const ALL_KEY = "wx.push.all";
/** 서버 MAX_EXTRA_PLACES와 같다 */
export const MAX_EXTRA_PLACES = 5;

/** 알림 종류, 조용한 시간(KST 시, [시작, 끝)), 아침 브리핑 시각. 서버 server/push-rules.ts PushPrefs와 같은 모양 */
export interface PushPrefs {
  rain: boolean;
  warn: boolean;
  dust: boolean;
  quiet: [number, number] | null;
  brief: number | null;
}
const DEFAULT_PREFS: PushPrefs = { rain: true, warn: true, dust: true, quiet: [23, 6], brief: null };

export function pushPrefs(): PushPrefs {
  try {
    return { ...DEFAULT_PREFS, ...(JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}") as Partial<PushPrefs>) };
  } catch {
    return DEFAULT_PREFS;
  }
}

function rememberPrefs(p: PushPrefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p));
  } catch {
    // 서버에는 저장됐다
  }
}

/** 알림 기준 위치. gps면 현재 위치를 따라가고, 아니면 켤 때(또는 '이 위치로') 고른 곳에 고정된다. */
export interface PushPlace extends Place {
  gps: boolean;
}

// 서버 격자·지점 매핑에는 소수 2자리면 충분하고, 현재 위치가 조금 흔들릴 때마다 갱신하지 않게 한다
const round = (p: Place, gps: boolean): PushPlace => ({
  name: p.name,
  lat: Math.round(p.lat * 100) / 100,
  lon: Math.round(p.lon * 100) / 100,
  gps,
});
const same = (a: PushPlace, b: PushPlace) => a.lat === b.lat && a.lon === b.lon && a.name === b.name && a.gps === b.gps;

export type PushStatus = "unsupported" | "install" | "denied" | "on" | "off";

const standalone = () =>
  matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
const ios = () => /iPhone|iPad|iPod/.test(navigator.userAgent);

export function pushPlace(): PushPlace | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "null") as PushPlace | null;
  } catch {
    return null;
  }
}

function remember(p: PushPlace | null) {
  try {
    if (p) localStorage.setItem(KEY, JSON.stringify(p));
    else localStorage.removeItem(KEY);
  } catch {
    // 저장 못 해도 구독 자체는 서버에 있다
  }
}

function read<T>(k: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(k) ?? "null") as T | null;
  } catch {
    return null;
  }
}

function write(k: string, v: unknown) {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, JSON.stringify(v));
  } catch {
    // 서버에는 저장됐다
  }
}

/** 저장 지역 전체 알림이 켜져 있나 */
export const pushAll = () => read<Place[]>(ALL_KEY) !== null;

/** 기준 위치 말고 알릴 저장 지역(좌표 반올림, 기준·중복 제외, 최대 MAX_EXTRA_PLACES곳) */
export function extraPlaces(primary: PushPlace | null = pushPlace()): Place[] {
  const seen = new Set(primary ? [`${primary.lat},${primary.lon}`] : []);
  const out: Place[] = [];
  for (const p of loadPlaces()) {
    const r = round(p, false);
    const k = `${r.lat},${r.lon}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ name: r.name, lat: r.lat, lon: r.lon });
  }
  return out.slice(0, MAX_EXTRA_PLACES);
}

export function pushStatus(): PushStatus {
  const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  if (!supported) return ios() && !standalone() ? "install" : "unsupported";
  if (Notification.permission === "denied") return "denied";
  return Notification.permission === "granted" && pushPlace() ? "on" : "off";
}

/** 보고 있는 위치가 알림 기준과 같은가 */
export const isPushPlace = (place: Place, gps: boolean) => {
  const p = pushPlace();
  return p !== null && same(p, round(place, gps));
};

function key(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob((b64 + "=".repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

async function post(sub: PushSubscription, place: PushPlace, prefs = pushPrefs(), all = pushAll()) {
  const places = all ? extraPlaces(place) : [];
  const res = await fetch("/api/push", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ subscription: sub.toJSON(), place: { name: place.name, lat: place.lat, lon: place.lon }, prefs, places }),
  });
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "구독 저장 실패");
  remember(place);
  rememberPrefs(prefs);
  write(ALL_KEY, all ? places : null);
}

/** 켜진 상태에서 저장 지역 전체 알림 켜기·끄기 */
export async function setPushAll(all: boolean): Promise<void> {
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  const place = pushPlace();
  if (!sub || !place) throw new Error("알림이 꺼져 있어요");
  await post(sub, place, pushPrefs(), all);
}

/** 켜진 상태에서 알림 종류·조용한 시간 바꾸기 */
export async function setPushPrefs(prefs: PushPrefs): Promise<void> {
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  const place = pushPlace();
  if (!sub || !place) throw new Error("알림이 꺼져 있어요");
  await post(sub, place, prefs);
}

/** 사용자 탭에서 불러야 한다(iOS는 제스처 없이 권한 요청을 막는다) */
/** 켜기, 또는 켜진 상태에서 기준 위치 바꾸기 */
export async function enablePush(place: Place, gps: boolean): Promise<void> {
  if ((await Notification.requestPermission()) !== "granted") throw new Error("알림 권한이 없어요");
  const reg = await navigator.serviceWorker.ready;
  const res = await fetch("/api/push");
  const { publicKey, error } = (await res.json()) as { publicKey?: string; error?: string };
  if (!publicKey) throw new Error(error ?? "알림 서버 설정이 아직 안 됐어요");
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key(publicKey) }));
  await post(sub, round(place, gps));
}

export async function disablePush(): Promise<void> {
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  remember(null);
  write(ALL_KEY, null);
  if (!sub) return;
  await fetch("/api/push", {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ endpoint: sub.endpoint }),
  }).catch(() => undefined);
  await sub.unsubscribe();
}

/**
 * 앱을 열 때마다: 구독이 사라졌으면 표시를 끄고, 현재 위치 기준이면 새 위치로 옮긴다.
 * 저장 지역 전체 알림이면 지역을 추가·삭제했을 때 서버 목록도 맞춘다.
 */
export async function syncPush(place: Place, gps: boolean): Promise<void> {
  if (pushStatus() !== "on") return;
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return remember(null);
  const p = pushPlace()!;
  const next = p.gps && gps && !same(p, round(place, true)) ? round(place, true) : p;
  const sent = read<Place[]>(ALL_KEY);
  const placesChanged = sent !== null && JSON.stringify(sent) !== JSON.stringify(extraPlaces(next));
  if (next === p && !placesChanged) return;
  await post(sub, next).catch(() => undefined);
}
