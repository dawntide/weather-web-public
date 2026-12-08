import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { anomalyMessage, isRejection, shouldNotify } from "../server/anomaly.js";
import { callDataGoKr } from "../server/datagokr.js";

const URL = "https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0/getUltraSrtNcst";
const ok = (items: unknown[]) => ({ response: { header: { resultCode: "00", resultMsg: "OK" }, body: { items: { item: items } } } });

let warns: string[] = [];
beforeEach(() => {
  process.env.DATA_GO_KR_SERVICE_KEY = "k";
  warns = [];
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation((s: string) => void warns.push(s));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const respond = (body: unknown, status = 200) =>
  vi.stubGlobal("fetch", async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));
const anomalies = () => warns.map((w) => JSON.parse(w)).filter((w) => w.evt === "upstream_anomaly");

describe("callDataGoKr 응답 검증", () => {
  it("정상 응답은 기록하지 않는다", async () => {
    respond(ok([{ category: "T1H", obsrValue: "12" }]));
    await callDataGoKr(URL, {});
    expect(anomalies()).toEqual([]);
  });

  it("읽는 필드가 빠지면 shape로 기록하되 응답은 돌려준다", async () => {
    respond(ok([{ category: "T1H", value: "12" }]));
    expect(await callDataGoKr(URL, {})).toHaveLength(1);
    expect(anomalies()).toEqual([
      expect.objectContaining({ svc: "vilage", op: "getUltraSrtNcst", kind: "shape", detail: "필드 없음: obsrValue" }),
    ]);
  });

  it("중기 18시 발표처럼 4일차가 없어도 이상으로 보지 않는다", async () => {
    const ta: Record<string, number> = {};
    for (let n = 5; n <= 10; n++) Object.assign(ta, { [`taMin${n}`]: 3, [`taMax${n}`]: 12 });
    respond(ok([{ regId: "11B10101", ...ta }]));
    await callDataGoKr("https://apis.data.go.kr/1360000/MidFcstInfoService/getMidTa", {});
    expect(anomalies()).toEqual([]);
  });

  it("response.header가 없으면 shape로 기록하고 실패", async () => {
    respond({ result: { code: "00" } });
    await expect(callDataGoKr(URL, {})).rejects.toThrow("응답 형식 변경");
    expect(anomalies()[0]).toMatchObject({ kind: "shape", detail: "필드 없음: response.header" });
  });

  it("키 만료·게이트웨이 거부는 rejected, NO_DATA는 기록 안 함", async () => {
    respond({ response: { header: { resultCode: "31", resultMsg: "DEADLINE_HAS_EXPIRED" } } });
    await expect(callDataGoKr(URL, {})).rejects.toThrow("31");
    respond("<returnAuthMsg>X</returnAuthMsg><returnReasonCode>12</returnReasonCode>");
    await expect(callDataGoKr(URL, {})).rejects.toThrow("12");
    respond({ response: { header: { resultCode: "03", resultMsg: "NO_DATA" } } });
    await expect(callDataGoKr(URL, {})).rejects.toThrow("03");
    expect(anomalies().map((a) => a.kind)).toEqual(["rejected", "rejected"]);
  });

  it("항목 하나가 객체로 오면 배열로 감싼다", async () => {
    respond({ response: { header: { resultCode: "00" }, body: { items: { item: { category: "T1H", obsrValue: "1" } } } } });
    expect(await callDataGoKr(URL, {})).toEqual([{ category: "T1H", obsrValue: "1" }]);
    expect(anomalies()).toEqual([]);
  });

  it("JSON이 아닌 응답은 format", async () => {
    respond("<html>점검 중</html>");
    await expect(callDataGoKr(URL, {})).rejects.toThrow("non-JSON");
    expect(anomalies()[0]).toMatchObject({ kind: "format" });
  });
});

describe("알림 규칙", () => {
  it("일시적 결과코드는 거부로 안 본다", () => {
    expect(isRejection("22")).toBe(true);
    expect(isRejection("03")).toBe(false);
    expect(isRejection("05")).toBe(false);
    expect(isRejection("10")).toBe(false);
  });
  it("format은 하루 3번부터", () => {
    expect(shouldNotify({ kind: "format", count: 2 })).toBe(false);
    expect(shouldNotify({ kind: "format", count: 3 })).toBe(true);
    expect(shouldNotify({ kind: "shape", count: 1 })).toBe(true);
  });
  it("여러 건은 첫 건 + 외 N건으로 한 통", () => {
    const row = { day: "20261027", service: "mid", op: "getMidTa", kind: "shape" as const, detail: "필드 없음: taMin4", count: 1 };
    const m = anomalyMessage([row, { ...row, op: "getMidLandFcst" }]);
    expect(m.title).toBe("날씨 데이터 이상: 기상청 중기예보");
    expect(m.body).toBe("응답 형식 변경 (getMidTa) 필드 없음: taMin4 외 1건. /api/status에서 확인");
    expect(m.tag).toBe("api-anomaly");
  });
});
