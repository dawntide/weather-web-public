import { describe, expect, it } from "vitest";
import { clock, feelsLike, sunTimes, uvGrade, uvSummary } from "../src/life";
import { groupUv } from "../server/uv.js";

describe("feelsLike", () => {
  it("겨울 바람이 불면 낮게", () => {
    // 0℃, 5m/s(18km/h) → 기상청 식 약 -4.9℃
    const f = feelsLike(0, 50, 5, 1);
    expect(f.value).toBeCloseTo(-4.9, 1);
    expect(f.reason).toBe("wind");
  });
  it("겨울 식은 10℃ 넘으면 기온 그대로", () => {
    expect(feelsLike(14, 50, 8, 10)).toEqual({ value: 14, reason: null });
  });
  it("여름 고온다습이면 높게", () => {
    const f = feelsLike(33, 70, 1, 8);
    expect(f.value).toBeGreaterThan(34);
    expect(f.reason).toBe("humid");
  });
});

describe("uvGrade", () => {
  it("기상청 단계 경계", () => {
    expect([2.4, 2.6, 5.4, 6, 7.6, 10.4, 11].map((u) => uvGrade(u).text)).toEqual([
      "낮음",
      "보통",
      "보통",
      "높음",
      "매우높음",
      "매우높음",
      "위험",
    ]);
  });
});

describe("uvSummary", () => {
  const res = groupUv({
    time: ["2026-10-27T10:00", "2026-10-27T11:00", "2026-10-27T12:00", "2026-10-27T13:00", "2026-10-27T17:00", "2026-10-28T12:00"],
    uv_index: [2.2, 3.1, 4.06, 2.8, 0, null],
  });
  it("지금·최고·보통 이상 시간대", () => {
    expect(uvSummary({ days: res }, "2026-10-27", "2026-10-28", 11)).toEqual({ now: 3.1, day: "오늘", max: 4.1, from: 11, to: 13 });
  });
  it("18시 이후는 내일, 값 없으면 null", () => {
    expect(uvSummary({ days: res }, "2026-10-27", "2026-10-28", 19)).toBeNull();
  });
});

describe("sunTimes", () => {
  // 한국천문연구원 서울 2024-06-21 05:11/19:56, 2024-12-22 07:43/17:17
  const near = (got: number, hhmm: string) => {
    const [h, m] = hhmm.split(":").map(Number);
    expect(Math.abs(got - (h * 60 + m))).toBeLessThanOrEqual(3);
  };
  it("서울 하지", () => {
    const s = sunTimes(37.5665, 126.978, "2024-06-21")!;
    near(s.rise, "05:11");
    near(s.set, "19:56");
  });
  it("서울 동지", () => {
    const s = sunTimes(37.5665, 126.978, "2024-12-22")!;
    near(s.rise, "07:43");
    near(s.set, "17:17");
    expect(clock(s.rise)).toMatch(/^07:4\d$/);
  });
});
