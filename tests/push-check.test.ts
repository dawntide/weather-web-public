import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sent: string[] = [];
/** 다음 발송을 이 상태코드로 실패시킨다 */
let failWith: number | null = null;
vi.mock("web-push", () => ({
  default: {
    setVapidDetails: () => undefined,
    sendNotification: async (_sub: unknown, payload: string) => {
      if (failWith) throw Object.assign(new Error("Received unexpected response code"), { statusCode: failWith });
      sent.push(payload);
    },
  },
}));

// weather.push_subs 테이블 대신 Map
const hash = new Map<string, string>();
vi.mock("../server/push-store.js", () => ({
  loadSubs: async () => new Map([...hash].map(([k, v]) => [k, JSON.parse(v)])),
  saveSub: async (id: string, r: unknown) => void hash.set(id, JSON.stringify(r)),
  deleteSub: async (id: string) => {
    for (const k of [...hash.keys()]) if (k === id || k.startsWith(`${id}~`)) hash.delete(k);
  },
}));

// weather.api_anomaly 대신 배열
const anomalyRows: { day: string; service: string; op: string; kind: string; detail: string; count: number }[] = [];
const marked: unknown[] = [];
vi.mock("../server/anomaly.js", async (orig) => ({
  ...(await orig<typeof import("../server/anomaly.js")>()),
  unnotifiedAnomalies: async () => anomalyRows.splice(0),
  markNotified: async (rows: unknown[]) => void marked.push(...rows),
}));

const { GET } = await import("../api/push-check.js");

// data.go.kr 응답을 흉내 낸다
const kma = (items: unknown[]) => ({ response: { header: { resultCode: "00", resultMsg: "OK" }, body: { items: { item: items } } } });

const air = (items: unknown[]) => ({ response: { header: { resultCode: "00", resultMsg: "OK" }, body: { items } } });

beforeEach(() => {
  process.env.CRON_SECRET = "s";
  process.env.DATA_GO_KR_SERVICE_KEY = "k";
  process.env.VAPID_PUBLIC_KEY = "p";
  process.env.VAPID_PRIVATE_KEY = "q";
  process.env.VAPID_SUBJECT = "https://weather.example.test";
  sent.length = 0;
  failWith = null;
  anomalyRows.length = 0;
  marked.length = 0;
  hash.clear();
  hash.set(
    "id1",
    JSON.stringify({
      sub: { endpoint: "https://push.test/1", keys: { p256dh: "a", auth: "b" } },
      place: { name: "서울", lat: 37.57, lon: 126.98 },
      state: { rain: "idle", warn: [], dust: 0, dustDay: "" },
      prefs: { rain: true, warn: true, dust: true, quiet: [23, 6] },
      updatedAt: "",
    }),
  );
  vi.stubGlobal("fetch", async (input: string) => {
    const url = String(input);
    if (url.includes("getPwnStatus")) return Response.json(kma([{ t6: "o 호우주의보 : 서울, 인천", t7: "" }]));
    if (url.includes("getUltraSrtNcst")) return Response.json(kma([{ category: "PTY", obsrValue: "0" }]));
    if (url.includes("getUltraSrtFcst")) return Response.json(kma([]));
    if (url.includes("getMsrstnList")) return Response.json(air([{ stationName: "중구", dmX: "37.56", dmY: "126.98" }]));
    if (url.includes("getMsrstnAcctoRltmMesureDnsty"))
      return Response.json(air([{ dataTime: "", pm10Value: "160", pm25Value: "80", pm10Grade: "3", pm25Grade: "4" }]));
    if (url.includes("getVilageFcst"))
      return Response.json(
        kma([
          { category: "TMP", fcstDate: "20261027", fcstTime: "0800", fcstValue: "6" },
          { category: "TMX", fcstDate: "20261027", fcstTime: "1500", fcstValue: "16" },
          { category: "TMP", fcstDate: "20261027", fcstTime: "1500", fcstValue: "16" },
          { category: "PTY", fcstDate: "20261027", fcstTime: "1500", fcstValue: "0" },
          { category: "POP", fcstDate: "20261027", fcstTime: "1500", fcstValue: "20" },
          { category: "SKY", fcstDate: "20261027", fcstTime: "1500", fcstValue: "1" },
        ]),
      );
    if (url.includes("getMinuDustFrcstDspth"))
      return Response.json(
        air([{ dataTime: "2026-10-27 05시 발표", informCode: url.includes("PM25") ? "PM25" : "PM10", informData: "2026-10-27", informGrade: "서울 : 보통,경기북부 : 나쁨" }]),
      );
    throw new Error(url);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("/api/push-check", () => {
  it("비밀값이 없으면 401", async () => {
    const res = await GET(new Request("https://x.test/api/push-check"));
    expect(res.status).toBe(401);
  });

  it("새 특보를 보내고 상태를 저장한 뒤, 다음 회차엔 다시 안 보낸다", async () => {
    // 실제 시각이 20분대면 미세먼지 회차가 섞이므로 고정한다
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-27T03:00:00Z") }); // KST 12시
    const req = () => new Request("https://x.test/api/push-check", { headers: { authorization: "Bearer s" } });
    const res = await GET(req());
    expect(await res.json()).toMatchObject({ subs: 1, sent: 1, removed: 0 });
    expect(JSON.parse(sent[0]).title).toBe("⚠️ 서울 · 호우주의보 발효");
    expect(JSON.parse(hash.get("id1")!).state.warn).toEqual(["A:호우주의보"]);

    await GET(req());
    expect(sent).toHaveLength(1);
  });

  const req = () => new Request("https://x.test/api/push-check", { headers: { authorization: "Bearer s" } });

  it("만료 구독(410)은 지우고, 발송 결과와 회차를 기록한다(endpoint는 남기지 않음)", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-27T03:00:00Z") });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    failWith = 410;
    expect(await (await GET(req())).json()).toMatchObject({ sent: 0, removed: 1 });
    const lines = log.mock.calls.map((c) => String(c[0]));
    expect(lines.find((l) => l.includes('"kind":"push_gone"'))).toContain('"host":"push.test"');
    expect(lines.find((l) => l.includes('"kind":"push_round"'))).toContain('"removed":1');
    expect(lines.join()).not.toContain("push.test/1");
    log.mockRestore();
  });

  const setPrefs = (prefs: object) => {
    const r = JSON.parse(hash.get("id1")!);
    hash.set("id1", JSON.stringify({ ...r, prefs: { ...r.prefs, ...prefs } }));
  };

  it("20분대 회차에 미세먼지 나쁨을 알리고 측정소를 기억한다", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-27T05:21:00Z")); // KST 14:21
    setPrefs({ warn: false });
    expect(await (await GET(req())).json()).toMatchObject({ sent: 1, stations: 1 });
    expect(JSON.parse(sent[0]).title).toBe("😷 서울 · 미세먼지 매우나쁨");
    expect(JSON.parse(hash.get("id1")!).state).toMatchObject({ dust: 4, dustDay: "20261027", station: "중구" });
  });

  it("끈 종류와 조용한 시간에는 보내지 않는다", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-27T05:21:00Z"));
    setPrefs({ warn: false, quiet: [14, 15] });
    expect(await (await GET(req())).json()).toMatchObject({ sent: 0, warnings: false });
    setPrefs({ dust: false, quiet: null });
    expect(await (await GET(req())).json()).toMatchObject({ sent: 0, stations: 0 });
  });

  it("브리핑 시각 첫 회차에 한 번 보낸다", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-26T22:03:00Z")); // KST 7:03
    setPrefs({ warn: false, rain: false, dust: false, brief: 7 });
    expect(await (await GET(req())).json()).toMatchObject({ sent: 1, briefs: 1 });
    expect(JSON.parse(sent[0])).toMatchObject({ title: "🌅 서울 · 6° / 16°", body: "맑음 · 미세먼지 보통" });
    expect(JSON.parse(hash.get("id1")!).state.briefDay).toBe("20261027");
    vi.setSystemTime(new Date("2026-10-26T22:13:00Z"));
    expect(await (await GET(req())).json()).toMatchObject({ sent: 0, briefs: 0 });
  });

  it("저장 지역 전체: 지역마다 따로 알리고(tag 구분), 브리핑은 기준 위치만, 만료되면 함께 지운다", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-26T22:03:00Z")); // KST 7:03
    setPrefs({ rain: false, dust: false, brief: 7 });
    const r = JSON.parse(hash.get("id1")!);
    hash.set("id1~37.46,126.7", JSON.stringify({ ...r, place: { name: "인천", lat: 37.46, lon: 126.7 } }));
    expect(await (await GET(req())).json()).toMatchObject({ subs: 1, places: 2, sent: 3, briefs: 1 });
    const got = sent.map((p) => JSON.parse(p));
    expect(got.map((m) => m.tag).sort()).toEqual(["brief", "warn", "warn~37.46,126.7"]);
    expect(got.find((m) => m.tag === "warn~37.46,126.7").title).toBe("⚠️ 인천 · 호우주의보 발효");
    expect(JSON.parse(hash.get("id1~37.46,126.7")!).state.warn).toEqual(["A:호우주의보"]);

    sent.length = 0;
    hash.set("id1", JSON.stringify({ ...JSON.parse(hash.get("id1")!), state: { rain: "idle", warn: [], dust: 0, dustDay: "" } }));
    hash.set("id1~37.46,126.7", JSON.stringify({ ...JSON.parse(hash.get("id1~37.46,126.7")!), state: { rain: "idle", warn: [], dust: 0, dustDay: "" } }));
    failWith = 410;
    expect(await (await GET(req())).json()).toMatchObject({ removed: 1 });
  });

  it("API 응답 이상을 한 통으로 보내고 알린 것으로 표시한다", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-27T03:00:00Z") }); // KST 12시
    anomalyRows.push({ day: "20261027", service: "air", op: "getMsrstnAcctoRltmMesureDnsty", kind: "shape", detail: "필드 없음: pm25Grade", count: 1 });
    const res = await GET(new Request("https://x.test/api/push-check", { headers: { authorization: "Bearer s" } }));
    vi.useRealTimers();
    expect(await res.json()).toMatchObject({ anomalies: 1 });
    expect(sent.map((p) => JSON.parse(p).tag)).toContain("api-anomaly");
    expect(marked).toHaveLength(1);
  });
});
