// 마지막으로 받은 API 응답을 저장해 두고, 네트워크·API 실패 시 꺼내 쓴다.
// 키는 요청 경로 전체(쿼리 포함)라서 위치가 쿼리로 붙으면 위치별로 따로 저장된다.

const PREFIX = "wx:v1:";
const MAX_AGE_MS = 3 * 86400_000; // 이보다 오래된 예보는 버린다

export interface Cached<T> {
  data: T;
  savedAt: number; // epoch ms
}

type KV = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

/** localStorage가 막혀 있는 환경(사생활 보호 모드 등)에서도 예외 없이 동작한다. */
function defaultStore(): KV | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function save<T>(key: string, data: T, now = Date.now(), store = defaultStore()): void {
  try {
    store?.setItem(PREFIX + key, JSON.stringify({ data, savedAt: now } satisfies Cached<T>));
  } catch {
    // 용량 초과 등은 무시한다. 캐시는 보조 수단이다.
  }
}

export function load<T>(key: string, now = Date.now(), store = defaultStore()): Cached<T> | null {
  try {
    const raw = store?.getItem(PREFIX + key);
    if (!raw) return null;
    const c = JSON.parse(raw) as Cached<T>;
    if (typeof c.savedAt !== "number" || now - c.savedAt > MAX_AGE_MS) {
      store?.removeItem(PREFIX + key);
      return null;
    }
    return c;
  } catch {
    return null;
  }
}

/** 기간이 지난 저장본을 지운다. 현재 위치로 다니면 좌표별 키가 계속 쌓이므로 시작할 때 한 번 부른다. */
export function prune(now = Date.now(), store = defaultStore()): void {
  try {
    if (!store) return;
    const keys: string[] = [];
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i);
      if (k?.startsWith(PREFIX)) keys.push(k.slice(PREFIX.length));
    }
    for (const k of keys) load(k, now, store);
  } catch {
    // 무시
  }
}

/** 저장 시각 표시: 오늘이면 "14:30", 아니면 "10/26 14:30" (KST). */
export function savedLabel(savedAt: number, now = Date.now()): string {
  const kst = (t: number) => new Date(t + 9 * 3600_000).toISOString();
  const s = kst(savedAt);
  const hm = s.slice(11, 16);
  return s.slice(0, 10) === kst(now).slice(0, 10) ? hm : `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))} ${hm}`;
}
