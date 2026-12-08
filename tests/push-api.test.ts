import { beforeEach, describe, expect, it, vi } from "vitest";

const sent: string[] = [];
vi.mock("web-push", () => ({
  default: {
    setVapidDetails: () => undefined,
    sendNotification: async (_sub: unknown, payload: string) => void sent.push(payload),
  },
}));

// weather.push_subs 테이블 대신 Map
const rows = new Map<string, { place: { name: string; lat: number; lon: number }; state: object; prefs: object }>();
vi.mock("../server/push-store.js", () => ({
  loadSubs: async () => new Map(rows),
  saveSub: async (id: string, r: never) => void rows.set(id, r),
  deleteSub: async (id: string) => {
    for (const k of [...rows.keys()]) if (k === id || k.startsWith(`${id}~`)) rows.delete(k);
  },
}));

const { POST, DELETE } = await import("../api/push.js");

const subscription = { endpoint: "https://push.test/1", keys: { p256dh: "a", auth: "b" } };
const post = (body: object) =>
  POST(new Request("https://x.test/api/push", { method: "POST", body: JSON.stringify({ subscription, place: { name: "서울", lat: 37.57, lon: 126.98 }, ...body }) }));
const extras = () => [...rows.keys()].filter((k) => k.includes("~")).sort();

beforeEach(() => {
  process.env.VAPID_PUBLIC_KEY = "p";
  process.env.VAPID_PRIVATE_KEY = "q";
  process.env.VAPID_SUBJECT = "https://weather.example.test";
  sent.length = 0;
  rows.clear();
});

describe("/api/push 저장 지역 전체", () => {
  it("다른 지역을 행으로 만들고, 기준 위치와 같은 좌표·중복은 뺀다", async () => {
    const res = await post({
      places: [
        { name: "서울", lat: 37.57, lon: 126.98 },
        { name: "부산", lat: 35.18, lon: 129.08 },
        { name: "부산", lat: 35.18, lon: 129.08 },
        { name: "제주", lat: 33.5, lon: 126.53 },
      ],
    });
    expect(await res.json()).toMatchObject({ created: true, places: 3 });
    expect(extras()).toHaveLength(2);
    expect(JSON.parse(sent[0]).body).toContain("서울 외 2곳 기준으로");
  });

  it("목록에서 빠진 지역은 지우고 남은 지역은 상태를 이어 쓴다. places를 안 보내면 그대로 둔다", async () => {
    await post({ places: [{ name: "부산", lat: 35.18, lon: 129.08 }, { name: "제주", lat: 33.5, lon: 126.53 }] });
    const busan = extras().find((k) => k.endsWith("35.18,129.08"))!;
    rows.set(busan, { ...rows.get(busan)!, state: { warn: ["A:태풍주의보"] } });
    await post({ places: [{ name: "부산", lat: 35.18, lon: 129.08 }] });
    expect(extras()).toEqual([busan]);
    expect(rows.get(busan)!.state).toEqual({ warn: ["A:태풍주의보"] });

    await post({ prefs: { rain: false } });
    expect(extras()).toEqual([busan]);
    expect(rows.get(busan)!.prefs).toMatchObject({ rain: false });

    await post({ places: [] });
    expect(extras()).toEqual([]);
  });

  it("너무 많으면 400, 해지하면 다른 지역도 지운다", async () => {
    const many = Array.from({ length: 6 }, (_, i) => ({ name: `곳${i}`, lat: 35 + i / 10, lon: 128 }));
    expect((await post({ places: many })).status).toBe(400);
    await post({ places: many.slice(0, 2) });
    await DELETE(new Request("https://x.test/api/push", { method: "DELETE", body: JSON.stringify({ endpoint: subscription.endpoint }) }));
    expect(rows.size).toBe(0);
  });
});
