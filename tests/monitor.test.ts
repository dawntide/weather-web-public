import { describe, expect, it, vi } from "vitest";
import { gatewayError } from "../server/datagokr.js";
import { dataGoKrService, kstDay, summarize, tracked } from "../server/monitor.js";

describe("gatewayError", () => {
  it("XML 한도 초과 응답에서 코드를 꺼낸다", () => {
    const xml =
      "<OpenAPI_ServiceResponse><cmmMsgHeader><errMsg>SERVICE ERROR</errMsg><returnAuthMsg>LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR</returnAuthMsg><returnReasonCode>22</returnReasonCode></cmmMsgHeader></OpenAPI_ServiceResponse>";
    expect(gatewayError(xml)).toBe("22 일일 호출 한도 초과");
  });
  it("모르는 코드는 returnAuthMsg를 쓴다", () => {
    expect(gatewayError("<returnAuthMsg>FOO</returnAuthMsg><returnReasonCode>99</returnReasonCode>")).toBe("99 FOO");
  });
  it("XML 오류가 아니면 null", () => {
    expect(gatewayError("<html>502</html>")).toBeNull();
    expect(gatewayError(undefined)).toBeNull();
  });
});

describe("dataGoKrService", () => {
  it("엔드포인트 경로로 서비스를 가른다", () => {
    expect(dataGoKrService("https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0/getUltraSrtNcst")).toBe("vilage");
    expect(dataGoKrService("https://apis.data.go.kr/B552584/MsrstnInfoInqireSvc/getMsrstnList")).toBe("airStation");
  });
});

describe("kstDay", () => {
  it("KST 날짜 기준 (UTC 15시 = 다음날 0시)", () => {
    expect(kstDay(new Date("2026-10-27T15:00:00Z"))).toBe("20261028");
  });
});

describe("tracked", () => {
  it("성공은 info, 실패는 코드와 함께 error 로그로 남기고 오류를 다시 던진다", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    await tracked("mid", "getMidTa", async () => 1);
    await expect(tracked("mid", "getMidTa", async () => Promise.reject(new Error("22 한도")))).rejects.toThrow("22");
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('"ok":true'));
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('"code":"22"'));
  });
});

describe("summarize", () => {
  it("api_quota 행을 서비스별 사용률로, 없는 서비스는 0", () => {
    const s = summarize([{ service: "air", calls: 400, errors: 3, last_error: null }]);
    const air = s.find((v) => v.svc === "air")!;
    expect(air).toMatchObject({ calls: 400, errors: 3, limit: 500, used: 0.8 });
    expect(s.find((v) => v.svc === "normals")!.used).toBeNull();
    expect(s.find((v) => v.svc === "mid")!.calls).toBe(0);
  });
});
