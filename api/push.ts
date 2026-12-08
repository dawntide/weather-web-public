// 웹푸시 구독. GET 공개키, POST 구독·위치·알림 설정 갱신(처음이면 확인 알림), DELETE 해지.
// places를 보내면 기준 위치 말고도 그 지역들에 비·특보·미세먼지를 알린다(저장 지역 전체). 빈 배열이면 기준 위치만.
import { HttpError, json, requireEnv } from "../server/http.js";
import { flushMonitor } from "../server/monitor.js";
import { deleteSub, extraId, isPrimary, loadSubs, MAX_EXTRA_PLACES, MAX_SUBS, saveSub, send, subId } from "../server/push.js";
import { INITIAL_STATE, normalizePrefs, type PushPrefs } from "../server/push-rules.js";
import type { PushSubscription } from "web-push";

const ok = (body: unknown) => json(body, { sMaxAge: 0 });
const fail = (e: unknown) =>
  json({ error: e instanceof Error ? e.message : String(e) }, { sMaxAge: 0, status: e instanceof HttpError ? e.status : 502 });

async function body<T>(request: Request): Promise<T> {
  try {
    return (await request.json()) as T;
  } catch {
    throw new HttpError(400, "JSON 본문이 필요합니다");
  }
}

function validSub(s: unknown): s is PushSubscription {
  const v = s as PushSubscription | undefined;
  return (
    typeof v?.endpoint === "string" &&
    v.endpoint.startsWith("https://") &&
    typeof v.keys?.p256dh === "string" &&
    typeof v.keys?.auth === "string"
  );
}

type Place = { name: string; lat: number; lon: number };

/** 다른 지역 목록. 안 보냈으면 undefined(저장된 목록 유지), 잘못된 항목과 기준 위치와 같은 좌표는 뺀다 */
function parsePlaces(raw: unknown, primary: Place): Place[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) throw new HttpError(400, "places는 배열이어야 합니다");
  const out = new Map<string, Place>();
  for (const v of raw as { name?: unknown; lat?: unknown; lon?: unknown }[]) {
    const lat = Number(v?.lat);
    const lon = Number(v?.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const key = `${lat},${lon}`;
    if (key === `${primary.lat},${primary.lon}` || out.has(key)) continue;
    out.set(key, { name: String(v?.name ?? "").slice(0, 40) || "저장한 지역", lat, lon });
  }
  if (out.size > MAX_EXTRA_PLACES) throw new HttpError(400, `지역은 기준 위치 말고 ${MAX_EXTRA_PLACES}곳까지예요`);
  return [...out.values()];
}

function welcome(name: string, p: PushPrefs, extras = 0): string {
  if (extras > 0) name = `${name} 외 ${extras}곳`;
  const kinds = [p.rain && "비 시작", p.warn && "기상특보", p.dust && "미세먼지 나쁨", p.brief !== null && `매일 ${p.brief}시 브리핑`].filter(Boolean);
  if (kinds.length === 0) return `${name} 기준으로 켰어요. 알림 종류를 골라 주세요.`;
  return `${name} 기준으로 ${kinds.join("·")} 알림을 보내 드릴게요.`;
}

export function GET(): Response {
  try {
    return json({ publicKey: requireEnv("VAPID_PUBLIC_KEY") }, { sMaxAge: 3600 });
  } catch (e) {
    return fail(e);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const { subscription, place, prefs: rawPrefs, places: rawPlaces } = await body<{
      subscription?: unknown;
      place?: { name?: unknown; lat?: unknown; lon?: unknown };
      prefs?: unknown;
      places?: unknown;
    }>(request);
    if (!validSub(subscription)) throw new HttpError(400, "구독 정보가 올바르지 않습니다");
    const lat = Number(place?.lat);
    const lon = Number(place?.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw new HttpError(400, "위치가 올바르지 않습니다");
    const name = String(place?.name ?? "").slice(0, 40) || "내 위치";
    const wanted = parsePlaces(rawPlaces, { name, lat, lon });

    const id = subId(subscription.endpoint);
    const subs = await loadSubs();
    const prev = subs.get(id);
    if (!prev && [...subs.keys()].filter(isPrimary).length >= MAX_SUBS) throw new HttpError(429, "구독이 너무 많습니다");
    // 위치가 바뀌면 비 상태는 새로 본다. 특보 키는 구역이 같으면 그대로 써도 되지만 단순하게 함께 비운다.
    // 설정을 안 보내는 옛 클라이언트는 저장된 설정을 그대로 쓴다
    const prefs = rawPrefs === undefined && prev ? prev.prefs : normalizePrefs(rawPrefs);
    const moved = prev && (prev.place.lat !== lat || prev.place.lon !== lon);
    await saveSub(id, {
      sub: subscription,
      place: { name, lat, lon },
      state: prev && !moved ? prev.state : INITIAL_STATE,
      prefs,
      updatedAt: new Date().toISOString(),
    });
    // 다른 지역: 좌표가 같으면 상태를 이어 쓰고, 빠진 지역은 지운다. 설정(알림 종류·조용한 시간)은 기준 위치와 같다
    const prevExtras = [...subs].filter(([k]) => k.startsWith(`${id}~`));
    const extras = wanted ?? prevExtras.map(([, r]) => r.place);
    const keep = new Set<string>();
    for (const p of extras) {
      const eid = extraId(id, p);
      keep.add(eid);
      const old = subs.get(eid);
      await saveSub(eid, { sub: subscription, place: p, state: old?.state ?? INITIAL_STATE, prefs, updatedAt: new Date().toISOString() });
    }
    for (const [k] of prevExtras) if (!keep.has(k)) await deleteSub(k);
    if (!prev) {
      await send(subscription, {
        title: "🔔 알림을 켰어요",
        body: welcome(name, prefs, extras.length),
        tag: "welcome",
        ttl: 600,
        urgency: "normal",
      });
    }
    return ok({ ok: true, created: !prev, places: extras.length + 1 });
  } catch (e) {
    return fail(e);
  } finally {
    await flushMonitor(); // 환영 알림 실패 기록
  }
}

export async function DELETE(request: Request): Promise<Response> {
  try {
    const { endpoint } = await body<{ endpoint?: unknown }>(request);
    if (typeof endpoint !== "string") throw new HttpError(400, "endpoint가 필요합니다");
    await deleteSub(subId(endpoint));
    return ok({ ok: true });
  } catch (e) {
    return fail(e);
  }
}
