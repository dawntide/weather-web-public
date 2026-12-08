import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { warnArea } from "../server/location.js";
import { AREA_NO, pollenDays, pollenForecast, pollenIssue, prevIssue } from "../server/pollen.js";
import { pollenGrade, pollenRows } from "../src/life";

const kst = (iso: string) => new Date(`${iso}+09:00`);
const ok = (row: object) => ({ response: { header: { resultCode: "00", resultMsg: "NORMAL_SERVICE" }, body: { items: { item: [row] } } } });
const err = (code: string, msg: string) => ({ response: { header: { resultCode: code, resultMsg: msg } } });
const row = (date: string, areaNo = "1100000000") => ({
  code: "D07",
  areaNo,
  date,
  today: "2",
  tomorrow: "1",
  dayaftertomorrow: "0",
  twodaysaftertomorrow: "",
});

describe("꽃가루 발표 시각", () => {
  it("06·18시 발표, 30분 뒤부터 쓴다", () => {
    const p = (iso: string) => {
      const d = kst(iso);
      const k = new Date(d.getTime() + 9 * 3600_000);
      return { year: k.getUTCFullYear(), month: k.getUTCMonth() + 1, day: k.getUTCDate(), hour: k.getUTCHours(), minute: k.getUTCMinutes() };
    };
    expect(pollenIssue(p("2026-10-27T06:10"))).toBe("2026102618");
    expect(pollenIssue(p("2026-10-27T06:30"))).toBe("2026102706");
    expect(pollenIssue(p("2026-10-27T18:45"))).toBe("2026102718");
    expect(pollenIssue(p("2026-11-01T02:00"))).toBe("2026103118");
  });
  it("한 발표 전(월 경계)", () => {
    expect(prevIssue("2026102718")).toBe("2026102706");
    expect(prevIssue("2026110106")).toBe("2026103118");
  });
});

describe("꽃가루 응답", () => {
  it("발표일부터 날짜를 붙이고 빈 값은 뺀다", () => {
    expect(pollenDays(row("2026103018"))).toEqual([
      { date: "2026-10-30", grade: 2 },
      { date: "2026-10-31", grade: 1 },
      { date: "2026-11-01", grade: 0 },
    ]);
  });
  it("국내 어디든 시·도 코드가 있다", () => {
    for (let lat = 33.2; lat <= 38.6; lat += 0.2)
      for (let lon = 124.6; lon <= 130.9; lon += 0.2) expect(AREA_NO[warnArea({ lat, lon })], `${lat},${lon}`).toBeDefined();
    expect(AREA_NO[warnArea({ lat: 37.57, lon: 126.98 })]).toBe("1100000000");
    expect(AREA_NO[warnArea({ lat: 35.163, lon: 129.164 })]).toBe("2600000000");
  });
});

describe("pollenForecast", () => {
  let urls: URL[];
  let reply: (u: URL) => object;
  beforeEach(() => {
    process.env.DATA_GO_KR_SERVICE_KEY = "k";
    urls = [];
    vi.stubGlobal("fetch", async (input: string) => {
      const u = new URL(input);
      urls.push(u);
      return new Response(JSON.stringify(reply(u)));
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("제공 기간(잡초류 8~10월)만 부른다", async () => {
    reply = (u) => ok(row(u.searchParams.get("time")!, u.searchParams.get("areaNo")!));
    const r = await pollenForecast("2700000000", kst("2026-10-27T09:00"));
    expect(urls.map((u) => u.pathname.split("/").pop())).toEqual(["getWeedsPollenRiskndxV3"]);
    expect(urls[0].searchParams.get("time")).toBe("2026102706");
    expect(r).toMatchObject({ season: true, issued: "2026102706", types: [{ key: "weeds", name: "잡초류" }] });
  });
  it("11월~2월·7월은 부르지 않는다", async () => {
    reply = () => ok(row("2026111506"));
    expect(await pollenForecast("2700000000", kst("2026-11-15T09:00"))).toEqual({ season: false, issued: null, types: [] });
    expect(urls).toHaveLength(0);
  });
  it("99(제공 기간 아님)는 빈 결과, 03은 한 발표 전으로", async () => {
    reply = (u) => {
      const op = u.pathname.split("/").pop();
      if (op === "getPinePollenRiskIdxV3") return err("99", "자료제공기간 3월 ~ 6월");
      return u.searchParams.get("time") === "2026041506" ? err("03", "NO_DATA") : ok(row("2026041418"));
    };
    const r = await pollenForecast("2600000000", kst("2026-04-15T07:00"));
    expect(r.types.map((t) => t.key)).toEqual(["oak"]);
    expect(r.issued).toBe("2026041418");
  });
  it("강원 새 코드로 자료가 없으면 옛 코드(42)로", async () => {
    reply = (u) => (u.searchParams.get("areaNo") === "4200000000" ? ok(row("2026092006", "4200000000")) : err("03", "NO_DATA"));
    const r = await pollenForecast("5100000000", kst("2026-09-20T12:00"));
    expect(r.types).toHaveLength(1);
    expect(urls.map((u) => u.searchParams.get("areaNo"))).toEqual(["5100000000", "5100000000", "4200000000"]);
  });
  it("기간인 종류가 모두 실패하면 오류", async () => {
    reply = () => err("30", "SERVICE_KEY_IS_NOT_REGISTERED_ERROR");
    await expect(pollenForecast("4800000000", kst("2026-08-20T12:00"))).rejects.toThrow(/^30/);
  });
});

describe("꽃가루 화면", () => {
  it("단계 이름과 색", () => {
    expect([0, 1, 2, 3].map((g) => pollenGrade(g).text)).toEqual(["낮음", "보통", "높음", "매우높음"]);
    expect(pollenGrade(3).cls).toBe("worst");
  });
  it("지난 날짜는 빼고 오늘부터 3일", () => {
    const res = {
      area: "서울",
      season: true,
      issued: "2026102618",
      types: [
        {
          key: "weeds" as const,
          name: "잡초류",
          days: ["2026-10-26", "2026-10-27", "2026-10-28", "2026-10-29"].map((date, grade) => ({ date, grade })),
        },
      ],
    };
    expect(pollenRows(res, "2026-10-27")).toEqual([{ name: "잡초류", days: res.types[0].days.slice(1) }]);
    expect(pollenRows(null, "2026-10-27")).toEqual([]);
  });
});

describe("/api/uv?kind=pollen", () => {
  afterEach(() => vi.useRealTimers());
  it("꽃가루로 나눠 보내고 위치의 시·도를 알려 준다", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(kst("2026-12-01T09:00"));
    const { GET } = await import("../api/uv.js");
    const res = await GET(new Request("http://localhost/api/uv?kind=pollen&lat=35.163&lon=129.164"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("s-maxage=3600");
    expect(await res.json()).toEqual({ area: "부산", season: false, issued: null, types: [] });
  });
});
