// 클라이언트 이벤트 수집(src/telemetry.ts가 모아서 sendBeacon). 한 번에 최대 20건, 하루 상한을 넘으면 버린다.
// Hobby는 배포당 함수 12개 제한이라 따로 api 파일을 두지 않고 POST /api/status로 받는다.
import { db } from "./db.js";
import { CLIENT_KINDS, logEvent, type ClientKind } from "./events.js";
import { json } from "./http.js";
import { dbConfigured, flushMonitor } from "./monitor.js";

const MAX_BATCH = 20;
/** 개인용이라 평소엔 하루 수십 건. 고장 난 루프나 남용으로 테이블이 불어나지 않게 막는다 */
export const DAILY_CAP = 2000;

const isKind = (k: unknown): k is ClientKind => CLIENT_KINDS.includes(k as ClientKind);

async function todayCount(): Promise<number> {
  if (!dbConfigured()) return 0;
  const [row] = await db()<{ n: number }[]>`
    select count(*)::int as n from weather.event_log
    where source = 'client' and at >= (date_trunc('day', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul')`;
  return row?.n ?? 0;
}

export async function ingest(request: Request): Promise<Response> {
  try {
    const text = await request.text();
    if (text.length > 30_000) return json({ error: "too large" }, { sMaxAge: 0, status: 413 });
    const { events, app } = JSON.parse(text) as { events?: unknown; app?: unknown };
    if (!Array.isArray(events)) return json({ error: "events 배열이 필요합니다" }, { sMaxAge: 0, status: 400 });
    const valid = events
      .slice(0, MAX_BATCH)
      .filter((e): e is { kind: ClientKind; t?: unknown; d?: unknown } => isKind((e as { kind?: unknown })?.kind));
    const room = DAILY_CAP - (await todayCount().catch(() => 0));
    const kept = valid.slice(0, Math.max(0, room));
    for (const e of kept) {
      const d = typeof e.d === "object" && e.d !== null ? e.d : {};
      // 기기 시각(t)은 오프라인에서 쌓였다가 늦게 온 이벤트의 실제 시각
      logEvent("client", e.kind, { ...d, t: typeof e.t === "number" ? new Date(e.t).toISOString() : undefined, app });
    }
    await flushMonitor();
    return json({ ok: true, kept: kept.length, dropped: events.length - kept.length }, { sMaxAge: 0 });
  } catch {
    return json({ error: "JSON 본문이 필요합니다" }, { sMaxAge: 0, status: 400 });
  }
}
