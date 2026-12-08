// 외부 API 호출 집계. 호출마다 구조화 로그 한 줄을 남기고(Vercel 런타임 로그),
// DB가 있으면 weather.api_quota에 KST 날짜·서비스별 호출·오류 수를 쌓는다. Hobby 로그는 1시간만 보존되기 때문.
import { db } from "./db.js";
import { toKst, yyyymmdd } from "./kst.js";

export const dbConfigured = () => Boolean(process.env.WEATHER_DATABASE_URL);

/** 일일 한도: data.go.kr 개발계정 기준(각 서비스 상세 페이지, 2026-10 확인). null = 확인 못 함 */
export const SERVICES = {
  vilage: { name: "기상청 단기예보", limit: 10000 },
  mid: { name: "기상청 중기예보", limit: 10000 },
  warn: { name: "기상청 기상특보", limit: 10000 },
  pollen: { name: "기상청 꽃가루농도위험지수", limit: 10000 },
  air: { name: "에어코리아 대기오염정보", limit: 500 },
  airStation: { name: "에어코리아 측정소정보", limit: 500 },
  normals: { name: "기상청 API허브 평년값", limit: null },
  // 비상업 무료 한도(앙상블·자외선·예측 강수 합산). 35일·멤버 응답과 예측 강수 격자(81지점)는
  // 여러 회로 집계되므로 실제 소모는 이 수보다 크다
  openMeteo: { name: "Open-Meteo", limit: 10000 },
  // 프레임 목록만 서버가 받는다(CDN 캐시 2분). 타일은 사용자 IP로 직접 받아 IP당 분당 100회
  rainviewer: { name: "RainViewer 레이더", limit: null },
} as const satisfies Record<string, { name: string; limit: number | null }>;

export type Service = keyof typeof SERVICES;

const PATH_SERVICE: [string, Service][] = [
  ["/VilageFcstInfoService", "vilage"],
  ["/MidFcstInfoService", "mid"],
  ["/WthrWrnInfoService", "warn"],
  ["/HealthWthrIdxService", "pollen"],
  ["/ArpltnInforInqireSvc", "air"],
  ["/MsrstnInfoInqireSvc", "airStation"],
];

export function dataGoKrService(endpoint: string): Service {
  const hit = PATH_SERVICE.find(([p]) => endpoint.includes(p));
  if (!hit) throw new Error(`집계 대상이 아닌 엔드포인트: ${endpoint}`);
  return hit[1];
}

export const kstDay = (now = new Date()) => yyyymmdd(toKst(now));

/** 집계 쓰기를 호출마다 기다리지 않고, 핸들러가 끝날 때 flushMonitor로 한꺼번에 기다린다 */
const pending = new Set<Promise<unknown>>();

/** DB 쓰기를 등록해 flushMonitor가 기다리게 한다(server/events.ts도 쓴다) */
export function track(p: Promise<unknown>) {
  pending.add(p);
  p.finally(() => pending.delete(p));
}

function persist(svc: Service, ok: boolean, error?: { code?: string; message: string }) {
  if (!dbConfigured()) return;
  const sql = db();
  track(sql<{ calls: number | null }[]>`
    select weather.bump_quota(${svc}, ${ok}, ${error ? sql.json(error) : null}) as calls`
    .then(([row]) => {
      const limit = SERVICES[svc].limit;
      // 80%를 넘는 순간 한 번 경고 (Vercel 로그에서 level=warning으로 거른다)
      if (limit && row?.calls === Math.ceil(limit * 0.8)) {
        console.warn(JSON.stringify({ evt: "quota_high", svc, calls: row.calls, limit }));
      }
    })
    .catch((e) => console.error(JSON.stringify({ evt: "monitor_db_error", err: String(e) }))));
}

/**
 * 응답 이상. shape = 기대한 필드·구조가 없음(형식 변경), format = JSON이 아님,
 * rejected = 서비스 폐기·키 만료·한도 초과처럼 사람이 손봐야 하는 거부. 푸시는 server/anomaly.ts
 */
export type AnomalyKind = "shape" | "format" | "rejected";

/** 하루·서비스·오퍼레이션·종류마다 한 행에 횟수를 쌓는다(weather.api_anomaly). 호출 흐름은 막지 않는다 */
export function reportAnomaly(svc: Service, op: string, kind: AnomalyKind, detail: string) {
  detail = detail.slice(0, 300);
  console.warn(JSON.stringify({ evt: "upstream_anomaly", svc, op, kind, detail }));
  if (!dbConfigured()) return;
  const sql = db();
  track(
    sql`
    insert into weather.api_anomaly (day, service, op, kind, detail)
    values ((now() at time zone 'Asia/Seoul')::date, ${svc}, ${op}, ${kind}, ${detail})
    on conflict (day, service, op, kind) do update set
      count = weather.api_anomaly.count + 1, detail = excluded.detail, last_at = now()`.catch((e) =>
      console.error(JSON.stringify({ evt: "monitor_db_error", err: String(e) })),
    ),
  );
}

export async function flushMonitor(timeoutMs = 1500): Promise<void> {
  if (pending.size === 0) return;
  await Promise.race([Promise.allSettled([...pending]), new Promise((r) => setTimeout(r, timeoutMs))]);
}

/** 오류에서 data.go.kr 결과코드(예: "22")를 꺼낸다. 메시지는 "<코드> <설명>" 형식 */
const errorCode = (e: unknown) => (e instanceof Error ? /^(\d{2})\b/.exec(e.message)?.[1] : undefined);

/** 외부 호출 하나를 감싸 집계한다. 실패해도 원래 오류를 그대로 던진다 */
export async function tracked<T>(svc: Service, op: string, fn: () => Promise<T>): Promise<T> {
  const started = Date.now();
  try {
    const result = await fn();
    console.log(JSON.stringify({ evt: "upstream", svc, op, ok: true, ms: Date.now() - started }));
    persist(svc, true);
    return result;
  } catch (e) {
    const message = (e instanceof Error ? e.message : String(e)).slice(0, 300);
    const code = errorCode(e);
    console.error(JSON.stringify({ evt: "upstream", svc, op, ok: false, ms: Date.now() - started, code, err: message }));
    persist(svc, false, { code, message });
    throw e;
  }
}

export interface ServiceStatus {
  svc: Service;
  name: string;
  limit: number | null;
  calls: number;
  errors: number;
  /** 한도 대비 사용률 0~1, 한도 모르면 null */
  used: number | null;
  lastError: { code?: string; message: string } | null;
}

export interface QuotaRow {
  service: string;
  calls: number;
  errors: number;
  last_error: ServiceStatus["lastError"];
}

export function summarize(rows: QuotaRow[]): ServiceStatus[] {
  return (Object.keys(SERVICES) as Service[]).map((svc) => {
    const { name, limit } = SERVICES[svc];
    const r = rows.find((x) => x.service === svc);
    const calls = r?.calls ?? 0;
    return {
      svc,
      name,
      limit,
      calls,
      errors: r?.errors ?? 0,
      used: limit ? Math.round((calls / limit) * 1000) / 1000 : null,
      lastError: r?.last_error ?? null,
    };
  });
}

export async function readStatus(now = new Date()) {
  const date = kstDay(now);
  // api/*마다 함수가 따로라 메모리 집계는 의미가 없다. DB가 없으면 한도만 보여준다
  if (!dbConfigured()) {
    return {
      store: "none" as const,
      note: "DB 미연결: 일일 집계 없음. 최근 1시간 호출은 Vercel 런타임 로그에서 evt=upstream으로 검색",
      date,
      services: summarize([]),
      anomalies: [],
    };
  }
  const day = `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}`;
  const sql = db();
  const [rows, anomalies] = await Promise.all([
    sql<QuotaRow[]>`select service, calls, errors, last_error from weather.api_quota where day = ${day}::date`,
    sql<{ service: string; op: string; kind: AnomalyKind; detail: string; count: number; notified: boolean }[]>`
      select service, op, kind, detail, count, notified_at is not null as notified
      from weather.api_anomaly where day = ${day}::date order by last_at desc`.catch(() => []), // 테이블 적용 전에도 집계는 보이게
  ]);
  return { store: "db" as const, date, services: summarize(rows), anomalies };
}
