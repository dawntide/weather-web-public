import { describe, expect, it } from "vitest";
import { latestByDate, parseGrades, type DustFcstRow } from "../server/dust-forecast.js";
import { dustRegion } from "../server/location.js";
import { airTextCls, dustAhead } from "../src/model";

const row = (dataTime: string, informData: string, informGrade: string): DustFcstRow => ({
  dataTime,
  informCode: "PM10",
  informData,
  informGrade,
});

describe("dust forecast", () => {
  it("권역 등급 텍스트를 나눈다", () => {
    expect(parseGrades("서울 : 보통,제주 : 좋음,경기북부 : 나쁨")).toEqual({ 서울: "보통", 제주: "좋음", 경기북부: "나쁨" });
  });
  it("대상일마다 가장 최근 발표를 고른다(5시 < 17시)", () => {
    const days = latestByDate([
      row("2026-10-27 5시 발표", "2026-10-28", "서울 : 좋음"),
      row("2026-10-27 17시 발표", "2026-10-28", "서울 : 나쁨"),
      row("2026-10-27 11시 발표", "2026-10-28", "서울 : 보통"),
      row("2026-10-27 17시 발표", "2026-10-29", "서울 : 보통"),
    ]);
    expect(days.map((d) => [d.date, d.grades.서울, d.issued])).toEqual([
      ["2026-10-28", "나쁨", "2026-10-27 17"],
      ["2026-10-29", "보통", "2026-10-27 17"],
    ]);
  });
  it("위치를 예보 권역으로", () => {
    expect(dustRegion({ lat: 37.57, lon: 126.98 })).toBe("서울");
    expect(dustRegion({ lat: 37.76, lon: 126.78 })).toBe("경기북부");
    expect(dustRegion({ lat: 37.27, lon: 127.01 })).toBe("경기남부");
    expect(dustRegion({ lat: 37.75, lon: 128.88 })).toBe("영동");
    expect(dustRegion({ lat: 37.88, lon: 127.73 })).toBe("영서");
    expect(dustRegion({ lat: 35.18, lon: 129.08 })).toBe("부산");
    expect(dustRegion({ lat: 33.5, lon: 126.53 })).toBe("제주");
  });
  it("화면엔 내일·모레만", () => {
    const res = {
      region: "서울",
      issued: null,
      days: [
        { date: "2026-10-27", pm10: "보통", pm25: "보통" },
        { date: "2026-10-28", pm10: "나쁨", pm25: null },
        { date: "2026-10-29", pm10: null, pm25: null },
      ],
    };
    expect(dustAhead(res, "2026-10-27").map((d) => d.date)).toEqual(["2026-10-28"]);
    expect(airTextCls("매우 나쁨")).toBe("worst");
  });
});
