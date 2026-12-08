import { flushMonitor } from "./monitor.js";

/** 캐시 정책. s-maxage는 Vercel CDN이 지키고, stale-while-revalidate로 만료 직후에도 즉시 응답한다. */
export function json(body: unknown, opts: { sMaxAge: number; status?: number }): Response {
  const cache =
    opts.status && opts.status >= 400
      ? "no-store"
      : `public, max-age=0, s-maxage=${opts.sMaxAge}, stale-while-revalidate=${opts.sMaxAge * 2}`;
  return new Response(JSON.stringify(body), {
    status: opts.status ?? 200,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": cache },
  });
}

export function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new HttpError(503, `${name} 환경변수가 설정되지 않았습니다`);
  return v;
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    /** 업스트림 원문(파싱 실패 시). 오류 코드를 다시 꺼낼 때 쓴다 */
    public body?: string,
  ) {
    super(message);
  }
}

/** 핸들러 공통 래퍼: 오류를 JSON으로 바꾸고 캐시하지 않는다. */
export function handle(sMaxAge: number, fn: (url: URL) => Promise<unknown>) {
  return async (request: Request): Promise<Response> => {
    try {
      return json(await fn(new URL(request.url)), { sMaxAge });
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 502;
      return json({ error: e instanceof Error ? e.message : String(e) }, { sMaxAge, status });
    } finally {
      await flushMonitor();
    }
  };
}

export async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  const text = await res.text();
  if (!res.ok) throw new HttpError(502, `upstream ${res.status}: ${text.slice(0, 200)}`);
  try {
    return JSON.parse(text) as T;
  } catch {
    // data.go.kr은 키 오류 등을 JSON 요청에도 XML로 돌려준다
    throw new HttpError(502, `upstream non-JSON: ${text.slice(0, 200)}`, text);
  }
}

export function numParam(url: URL, name: string, fallback: number): number {
  const raw = url.searchParams.get(name);
  if (raw === null) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new HttpError(400, `${name} 값이 올바르지 않습니다`);
  return n;
}
