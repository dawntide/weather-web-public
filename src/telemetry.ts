// 디버깅용 이벤트를 모아 POST /api/status로 보낸다(서버 weather.event_log, 30일 보존).
// 좌표·지명은 보내지 않는다. 오프라인에서 쌓인 것은 localStorage(wx.log)에 두었다가 연결되면 보낸다.
export type Kind = "error" | "api_fail" | "stale" | "perf" | "sw_fail" | "push_fail" | "usage";

interface Ev {
  kind: Kind;
  t: number;
  d: Record<string, unknown>;
}

const KEY = "wx.log";
/** 한 화면(세션)에서 남길 최대 건수. 오류가 루프로 반복돼도 이 이상은 보내지 않는다 */
const SESSION_CAP = 60;
const QUEUE_CAP = 100;

let count = 0;
const seen = new Set<string>();
let timer: ReturnType<typeof setTimeout> | undefined;

type KV = Pick<Storage, "getItem" | "setItem" | "removeItem">;
function store(): KV | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function readQueue(s = store()): Ev[] {
  try {
    const q = JSON.parse(s?.getItem(KEY) ?? "[]") as unknown;
    return Array.isArray(q) ? (q as Ev[]) : [];
  } catch {
    return [];
  }
}

function writeQueue(q: Ev[], s = store()) {
  try {
    if (q.length) s?.setItem(KEY, JSON.stringify(q.slice(-QUEUE_CAP)));
    else s?.removeItem(KEY);
  } catch {
    // 저장 못 하면 이번 이벤트는 버린다
  }
}

/** URL 쿼리(좌표)를 지운 경로 */
export const pathOnly = (url: string) => url.replace(/[?#].*$/, "");

/** 이벤트 하나를 남긴다. once 키가 같으면 이 세션에서 한 번만 */
export function logEvent(kind: Kind, d: Record<string, unknown> = {}, once?: string) {
  if (count >= SESSION_CAP) return;
  if (once !== undefined) {
    const k = `${kind}:${once}`;
    if (seen.has(k)) return;
    seen.add(k);
  }
  count++;
  writeQueue([...readQueue(), { kind, t: Date.now(), d }]);
  clearTimeout(timer);
  timer = setTimeout(flush, 10_000);
}

/** 쌓인 이벤트를 보낸다. 실패해도 큐는 지운다(sendBeacon은 결과를 모른다) — 오프라인이면 보내지 않고 둔다 */
export function flush() {
  clearTimeout(timer);
  if (!navigator.onLine) return;
  const q = readQueue();
  if (!q.length) return;
  const body = JSON.stringify({ events: q.slice(0, 20), app: __APP_BUILD__ });
  const blob = new Blob([body], { type: "application/json" });
  let sent = false;
  try {
    sent = navigator.sendBeacon?.("/api/status", blob) ?? false;
  } catch {
    sent = false;
  }
  if (!sent) fetch("/api/status", { method: "POST", body, keepalive: true, headers: { "content-type": "application/json" } }).catch(() => undefined);
  writeQueue(q.slice(20));
  if (q.length > 20) timer = setTimeout(flush, 1000);
}

/** 전역 오류·홈 화면 앱 여부·보내기 시점을 연결한다 */
export function initTelemetry() {
  addEventListener("error", (e) => {
    // 이미지·스크립트 로드 실패는 target이 요소다(레이더 타일 등). 그건 JS 오류가 아니라 뺀다
    if (!(e instanceof ErrorEvent)) return;
    const msg = String(e.message || e.error).slice(0, 200);
    logEvent("error", { msg, at: `${pathOnly(e.filename ?? "").split("/").pop()}:${e.lineno}:${e.colno}`, stack: stackHead(e.error) }, msg);
  });
  addEventListener("unhandledrejection", (e) => {
    const r = e.reason as unknown;
    const msg = String(r instanceof Error ? r.message : r).slice(0, 200);
    logEvent("error", { msg, unhandled: true, stack: stackHead(r) }, msg);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flush();
  });
  addEventListener("online", () => flush());
  // 지난번에 못 보낸 것
  if (readQueue().length) timer = setTimeout(flush, 5000);
}

function stackHead(e: unknown): string | undefined {
  if (!(e instanceof Error) || !e.stack) return undefined;
  return e.stack.split("\n").slice(0, 4).map(pathOnly).join("\n").slice(0, 400);
}

/** 홈 화면 앱으로 열었는지(사파리 탭과 구분) */
export const standalone = () =>
  matchMedia?.("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
