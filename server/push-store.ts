// 웹푸시 구독 저장소: weather.push_subs (db/weather.sql)
// 한 행이 한 구독·한 위치다. 기준 위치는 id = subId(endpoint), 저장 지역 전체 알림의 나머지 지역은 id = `${subId}~${lat},${lon}`.
import type { PushSubscription } from "web-push";
import { db } from "./db.js";
import { INITIAL_STATE, normalizePrefs, type PushPrefs, type PushState } from "./push-rules.js";

export interface SubRecord {
  sub: PushSubscription;
  place: { name: string; lat: number; lon: number };
  state: PushState;
  prefs: PushPrefs;
  updatedAt: string;
}

export async function loadSubs(): Promise<Map<string, SubRecord>> {
  const rows = await db()<
    { id: string; sub: PushSubscription; place: SubRecord["place"]; state: PushState; prefs: unknown; updated_at: Date }[]
  >`
    select id, sub, place, state, prefs, updated_at from weather.push_subs`;
  return new Map(
    rows.map((r) => [
      r.id,
      { sub: r.sub, place: r.place, state: { ...INITIAL_STATE, ...r.state },
        prefs: normalizePrefs(r.prefs),
        updatedAt: r.updated_at.toISOString() },
    ]),
  );
}

export async function saveSub(id: string, r: SubRecord): Promise<void> {
  const sql = db();
  await sql`
    insert into weather.push_subs (id, sub, place, state, prefs, updated_at)
    values (${id}, ${sql.json(r.sub as never)}, ${sql.json(r.place)}, ${sql.json(r.state as never)}, ${sql.json(r.prefs as never)}, now())
    on conflict (id) do update set
      sub = excluded.sub, place = excluded.place, state = excluded.state, prefs = excluded.prefs, updated_at = now()`;
}

/** 기준 위치 id면 그 구독의 다른 지역 행도 함께 지운다(id의 _가 like 와일드카드라 starts_with) */
export async function deleteSub(id: string): Promise<void> {
  await db()`delete from weather.push_subs where id = ${id} or starts_with(id, ${id + "~"})`;
}
