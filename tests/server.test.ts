import { describe, expect, it } from "vitest";
import { midTmFc, ultraFcstBaseTime, vilageBaseTime } from "../server/base-time.js";
import { activeWarnings, preliminaryWarnings } from "../server/warnings.js";
import { summarizeEnsemble } from "../server/ensemble.js";
import { latLonToGrid } from "../server/kma-grid.js";
import { groupVilage } from "../server/vilage.js";
import { yesterdayDiff } from "../server/yesterday.js";

// KST 시각 → Date
const kst = (s: string) => new Date(`${s}+09:00`);

describe("latLonToGrid", () => {
  it("서울 종로 → 60,127", () => {
    expect(latLonToGrid(37.5665, 126.978)).toEqual({ nx: 60, ny: 127 });
  });
  it("부산 → 98,76", () => {
    expect(latLonToGrid(35.1796, 129.0756)).toEqual({ nx: 98, ny: 76 });
  });
});

describe("vilageBaseTime", () => {
  it("발표 10분 이후면 해당 발표분", () => {
    expect(vilageBaseTime(kst("2026-10-27T14:15:00"))).toEqual({ baseDate: "20261027", baseTime: "1400" });
  });
  it("발표 직후 10분 내면 직전 발표분", () => {
    expect(vilageBaseTime(kst("2026-10-27T14:05:00"))).toEqual({ baseDate: "20261027", baseTime: "1100" });
  });
  it("새벽 2시 10분 전이면 전날 23시", () => {
    expect(vilageBaseTime(kst("2026-11-01T01:30:00"))).toEqual({ baseDate: "20261031", baseTime: "2300" });
  });
});

describe("midTmFc", () => {
  it("06시 발표 전이면 전날 18시", () => {
    expect(midTmFc(kst("2026-10-27T05:00:00"))).toBe("202610261800");
  });
  it("낮에는 당일 06시", () => {
    expect(midTmFc(kst("2026-10-27T13:00:00"))).toBe("202610270600");
  });
});

describe("groupVilage", () => {
  it("시각별로 묶고 정렬", () => {
    const hours = groupVilage([
      { category: "TMP", fcstDate: "20261027", fcstTime: "1600", fcstValue: "15" },
      { category: "TMP", fcstDate: "20261027", fcstTime: "1500", fcstValue: "16" },
      { category: "POP", fcstDate: "20261027", fcstTime: "1500", fcstValue: "20" },
    ]);
    expect(hours).toEqual([
      { date: "20261027", time: "1500", values: { TMP: "16", POP: "20" } },
      { date: "20261027", time: "1600", values: { TMP: "15" } },
    ]);
  });
});

describe("summarizeEnsemble", () => {
  it("멤버별 일 최고/최저와 비 비율", () => {
    const time = Array.from({ length: 24 }, (_, h) => `2026-11-10T${String(h).padStart(2, "0")}:00`);
    const flat = (v: number) => Array(24).fill(v);
    const days = summarizeEnsemble({
      time,
      temperature_2m: time.map((_, h) => 5 + h * 0.5), // 5 ~ 16.5
      temperature_2m_member01: flat(10),
      precipitation: flat(0),
      precipitation_member01: flat(0.1), // 2.4mm
    });
    expect(days).toHaveLength(1);
    expect(days[0].members).toBe(2);
    expect(days[0].rainRatio).toBe(0.5);
    expect(days[0].tmax.p50).toBe(13.3);
    expect(days[0].tmin.p50).toBe(7.5);
    expect(days[0].tmax.p25).toBeLessThanOrEqual(days[0].tmax.p50);
    expect(days[0].tmax.p75).toBeGreaterThanOrEqual(days[0].tmax.p50);
  });
  it("하루가 덜 찬 날은 제외", () => {
    expect(summarizeEnsemble({ time: ["2026-11-29T00:00"], temperature_2m: [3] })).toEqual([]);
  });
});

describe("api handler", () => {
  it("키가 없으면 503 + no-store", async () => {
    delete process.env.DATA_GO_KR_SERVICE_KEY;
    const { GET } = await import("../api/air.js");
    const res = await GET(new Request("http://localhost/api/air"));
    expect(res.status).toBe(503);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});

describe("parseTyp01", () => {
  it("헤더 기준으로 행을 숫자 객체로", async () => {
    const { parseTyp01 } = await import("../server/normals.js");
    const text = [
      "#START7777",
      "#  TA     : 기온(C)",
      "# ST,STN, MM, DD,    TA,TA_MAX,TA_MIN,    RN,=",
      "2021,108, 10, 27,  12.9,  18.6,   7.9,   1.2,=",
      "2021,108, 10, 28,  12.6,  18.3,   7.5,   0.9,=",
      "#7777END",
    ].join("\n");
    expect(parseTyp01(text)).toEqual([
      { ST: 2021, STN: 108, MM: 10, DD: 27, TA: 12.9, TA_MAX: 18.6, TA_MIN: 7.9, RN: 1.2 },
      { ST: 2021, STN: 108, MM: 10, DD: 28, TA: 12.6, TA_MAX: 18.3, TA_MIN: 7.5, RN: 0.9 },
    ]);
  });
});

describe("위치 → 지점 코드", () => {
  it("부산 해운대 → 중기 부산, 평년 부산(159)", async () => {
    const { midRegion, asosStation } = await import("../server/location.js");
    const p = { lat: 35.163, lon: 129.164 };
    expect(midRegion(p)).toEqual({ name: "부산", landRegId: "11H20000", taRegId: "11H20201" });
    expect(asosStation(p).stn).toBe(159);
  });
  it("강릉 → 영동 구역", async () => {
    const { midRegion } = await import("../server/location.js");
    expect(midRegion({ lat: 37.76, lon: 128.9 }).landRegId).toBe("11D20000");
  });
  it("lat/lon이 둘 다 있어야 위치로 본다", async () => {
    const { pointParam } = await import("../server/location.js");
    expect(pointParam(new URL("http://x/?lat=35.1&lon=129"))).toEqual({ lat: 35.1, lon: 129 });
    expect(pointParam(new URL("http://x/?lat=35.1"))).toBeNull();
    expect(pointParam(new URL("http://x/?lat=a&lon=129"))).toBeNull();
  });
  it("측정소 목록: 위경도 순서와 무관, 도로변 제외", async () => {
    const { toStations } = await import("../server/air-stations.js");
    expect(
      toStations([
        { stationName: "종로구", dmX: "37.572", dmY: "127.005", mangName: "도시대기" },
        { stationName: "광복동", dmX: "129.03", dmY: "35.099" },
        { stationName: "청계천로", dmX: "37.56", dmY: "126.99", mangName: "도로변대기" },
      ]),
    ).toEqual([
      { name: "종로구", lat: 37.572, lon: 127.005 },
      { name: "광복동", lat: 35.099, lon: 129.03 },
    ]);
  });
});

describe("ultraFcstBaseTime", () => {
  it("HH45 이후면 그 시각 HH30", () => {
    expect(ultraFcstBaseTime(kst("2026-10-27T14:50:00"))).toEqual({ baseDate: "20261027", baseTime: "1430" });
  });
  it("HH45 전이면 직전 시각 HH30", () => {
    expect(ultraFcstBaseTime(kst("2026-10-27T14:40:00"))).toEqual({ baseDate: "20261027", baseTime: "1330" });
  });
  it("자정 직후는 전날 23:30", () => {
    expect(ultraFcstBaseTime(kst("2026-10-28T00:10:00"))).toEqual({ baseDate: "20261027", baseTime: "2330" });
  });
});

describe("activeWarnings", () => {
  const t6 =
    "o 건조주의보 : 서울(서울동남권, 서울서북권), 인천, 경기도(안산, 시흥)\r\no 강풍주의보 : 울릉도.독도\r\no 호우경보 : 서울";
  it("시·도 구역만 남기고 등급을 붙인다", () => {
    expect(activeWarnings(t6, "서울")).toEqual([
      { name: "건조주의보", level: "주의보", areas: ["서울(서울동남권, 서울서북권)"] },
      { name: "호우경보", level: "경보", areas: ["서울"] },
    ]);
  });
  it("괄호 앞 구역 이름으로만 맞춘다", () => {
    expect(activeWarnings(t6, "경기도")).toEqual([
      { name: "건조주의보", level: "주의보", areas: ["경기도(안산, 시흥)"] },
    ]);
    expect(activeWarnings("o 한파주의보 : 경기도(가평), 인천(강화)", "강화")).toEqual([]);
  });
  it("위치 → 특보 구역", async () => {
    const { warnArea } = await import("../server/location.js");
    expect(warnArea({ lat: 37.57, lon: 126.98 })).toBe("서울");
    expect(warnArea({ lat: 37.26, lon: 127.03 })).toBe("경기도");
    expect(warnArea({ lat: 35.54, lon: 129.31 })).toBe("울산");
    expect(warnArea({ lat: 33.25, lon: 126.56 })).toBe("제주도");
  });
  it("없음·빈 값", () => {
    expect(activeWarnings("o 없음", "서울")).toEqual([]);
    expect(activeWarnings(undefined, "서울")).toEqual([]);
  });
});

describe("preliminaryWarnings", () => {
  // 2026-10-27 15시 발표분 실제 응답 형식
  const t7 =
    "(1) 풍랑 예비특보\r\no 10월 27일 오후(12시~18시) : 동해남부남쪽안쪽먼바다, 동해남부남쪽바깥먼바다\r\n(2) 강풍 예비특보\r\no 10월 27일 밤(18시~24시) : 경상북도(영덕, 포항, 울진평지, 울진산지, 경주동부), 울산";
  it("머리줄의 종류와 시각을 붙여 지역 구역만 남긴다", () => {
    expect(preliminaryWarnings(t7, "울산")).toEqual([{ name: "강풍", when: "10월 27일 밤(18시~24시)", areas: ["울산"] }]);
    expect(preliminaryWarnings(t7, "서울")).toEqual([]);
  });
});

describe("yesterdayDiff", () => {
  const hourly = {
    time: ["2026-10-26T16:00", "2026-10-26T17:00", "2026-10-27T16:00", "2026-10-27T17:00"],
    temperature_2m: [17.5, 16, 14.2, null],
  };
  it("KST 같은 시각끼리 뺀다", () => {
    expect(yesterdayDiff(hourly, kst("2026-10-27T16:45:00"))).toBe(-3.3);
  });
  it("값이 없으면 null", () => {
    expect(yesterdayDiff(hourly, kst("2026-10-27T17:10:00"))).toBeNull();
  });
});
