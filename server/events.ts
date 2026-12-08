// 디버깅용 이벤트 기록(weather.event_log, 30일 보존). Vercel Hobby 런타임 로그는 1시간만 남기 때문에
// 나중에 "왜 안 됐지"를 되짚을 일(클라이언트 오류·저장본 표시·첫 화면 시간·푸시 발송 결과 등)만 짧게 남긴다.
// 좌표·지명·구독 endpoint 같은 개인정보는 넣지 않는다.
import { db } from "./db.js";
import { dbConfigured, track } from "./monitor.js";

export type EventSource = "client" | "push" | "cron";

/** 클라이언트가 보낼 수 있는 종류. 나머지는 서버만 남긴다 */
export const CLIENT_KINDS = ["error", "api_fail", "stale", "perf", "sw_fail", "push_fail", "usage"] as const;
export type ClientKind = (typeof CLIENT_KINDS)[number];

const MAX_DETAIL = 1000;

/** 문자열은 줄이고, URL 쿼리(좌표가 들어 있다)는 지운다. 너무 크면 잘라 둔다 */
export function scrub(detail: unknown): Record<string, unknown> {
  const clean = (v: unknown, depth: number): unknown => {
    if (typeof v === "string") return v.replace(/\?[^\s"')]*/g, "").slice(0, 300);
    if (typeof v === "number" || typeof v === "boolean" || v === null) return v;
    if (depth > 2) return undefined;
    if (Array.isArray(v)) return v.slice(0, 20).map((x) => clean(x, depth + 1));
    if (typeof v === "object")
      return Object.fromEntries(
        Object.entries(v as Record<string, unknown>)
          .slice(0, 20)
          .filter(([k]) => !/^(lat|lon|lng|endpoint|keys)$/i.test(k))
          .map(([k, x]) => [k.slice(0, 40), clean(x, depth + 1)]),
      );
    return undefined;
  };
  const out = (clean(detail ?? {}, 0) ?? {}) as Record<string, unknown>;
  const obj = typeof out === "object" && !Array.isArray(out) ? out : { value: out };
  const text = JSON.stringify(obj);
  return text.length > MAX_DETAIL ? { truncated: text.slice(0, MAX_DETAIL) } : obj;
}

/** 한 줄 구조화 로그 + DB 한 행. 호출 흐름은 막지 않는다(핸들러 끝에서 flushMonitor) */
export function logEvent(source: EventSource, kind: string, detail: unknown = {}) {
  const d = scrub(detail);
  console.log(JSON.stringify({ evt: "event", source, kind, ...d }));
  if (!dbConfigured()) return;
  const sql = db();
  track(
    sql`insert into weather.event_log (source, kind, detail) values (${source}, ${kind}, ${sql.json(d as never)})`.catch((e) =>
      console.error(JSON.stringify({ evt: "monitor_db_error", err: String(e) })),
    ),
  );
}

export interface EventSummary {
  /** 최근 7일 KST 날짜·출처·종류별 건수 */
  counts: { day: string; source: string; kind: string; count: number }[];
  /** 첫 화면 시간 중앙값(ms, 최근 7일) */
  perf: { metric: string; p50: number; n: number }[];
  /** 최근 오류성 이벤트 30건(usage·perf 제외) */
  recent: { at: string; source: string; kind: string; detail: Record<string, unknown> }[];
}

/** /api/status용 요약. 테이블 적용 전이면 null */
export async function readEvents(): Promise<EventSummary | null> {
  if (!dbConfigured()) return null;
  const sql = db();
  try {
    const [counts, perf, recent] = await Promise.all([
      sql<EventSummary["counts"]>`
        select to_char((at at time zone 'Asia/Seoul')::date, 'YYYY-MM-DD') as day, source, kind, count(*)::int as count
        from weather.event_log where at > now() - interval '7 days'
        group by 1, 2, 3 order by 1 desc, 4 desc`,
      sql<EventSummary["perf"]>`
        select m.key as metric, percentile_disc(0.5) within group (order by (m.value)::numeric)::int as p50, count(*)::int as n
        from weather.event_log e, jsonb_each(e.detail) m
        where e.kind = 'perf' and e.at > now() - interval '7 days' and jsonb_typeof(m.value) = 'number'
        group by 1 order by 1`,
      sql<EventSummary["recent"]>`
        select at, source, kind, detail from weather.event_log
        where kind not in ('usage', 'perf') order by at desc limit 30`,
    ]);
    return { counts, perf, recent };
  } catch {
    return null;
  }
}
