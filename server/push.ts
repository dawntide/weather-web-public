// 웹푸시 발송(VAPID). 구독 저장은 push-store.ts.
import { createHash } from "node:crypto";
import webpush, { type PushSubscription } from "web-push";
import { logEvent } from "./events.js";
import { requireEnv } from "./http.js";
import type { PushMessage } from "./push-rules.js";

export { deleteSub, loadSubs, saveSub, type SubRecord } from "./push-store.js";
/** 아무나 구독을 늘려 data.go.kr 호출을 늘리지 못하게 막는 상한. 개인용이라 넉넉하다. */
export const MAX_SUBS = 10;
/** 저장 지역 전체 알림에서 기준 위치 말고 더 볼 수 있는 지역 수. 에어코리아 한도(하루 500)를 생각해 작게 둔다 */
export const MAX_EXTRA_PLACES = 5;

/** endpoint는 길어서 해시 필드로는 짧은 해시를 쓴다 */
export const subId = (endpoint: string) => createHash("sha256").update(endpoint).digest("base64url").slice(0, 22);

/** 다른 지역 행의 id. 같은 좌표면 같은 행이라 상태(이미 알린 특보 등)를 이어 쓴다 */
export const extraId = (id: string, p: { lat: number; lon: number }) => `${id}~${p.lat},${p.lon}`;
/** 기준 위치 행인가(다른 지역 행이 아닌가) */
export const isPrimary = (id: string) => !id.includes("~");

let configured = false;
function vapid() {
  if (configured) return;
  webpush.setVapidDetails(
    // 애플 푸시 서비스는 subject가 mailto: 또는 https URL이어야 받아 준다
    requireEnv("VAPID_SUBJECT"),
    requireEnv("VAPID_PUBLIC_KEY"),
    requireEnv("VAPID_PRIVATE_KEY"),
  );
  configured = true;
}

const hostOf = (endpoint: string) => {
  try {
    return new URL(endpoint).hostname;
  } catch {
    return "?";
  }
};

/** 보내고 결과를 돌려준다. gone이면 구독이 만료·해지된 것이라 지워야 한다. */
export async function send(sub: PushSubscription, m: PushMessage): Promise<"ok" | "gone" | "error"> {
  vapid();
  try {
    await webpush.sendNotification(sub, JSON.stringify({ title: m.title, body: m.body, tag: m.tag }), {
      TTL: m.ttl,
      urgency: m.urgency,
      timeout: 5000,
    });
    return "ok";
  } catch (e) {
    const status = (e as { statusCode?: number }).statusCode;
    const gone = status === 404 || status === 410;
    // 푸시 서비스 호스트(애플·구글 등)와 상태코드만 남긴다. endpoint 전체는 구독 식별자라 남기지 않는다
    logEvent("push", gone ? "push_gone" : "push_fail", {
      status: status ?? null,
      tag: m.tag,
      host: hostOf(sub.endpoint),
      msg: (e as Error).message,
    });
    return gone ? "gone" : "error";
  }
}
