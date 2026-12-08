import { describe, expect, it } from "vitest";
import { rainFrames, rainGrid } from "../server/rainfcst.js";

describe("rainGrid", () => {
  it("중심을 0.5°로 맞춘 9×9 격자, 남서쪽부터", () => {
    const g = rainGrid(37.57, 126.98);
    expect(g.points).toHaveLength(81);
    expect(g.bounds).toEqual([
      [36.1, 125],
      [38.9, 129],
    ]);
    expect(g.points[0]).toEqual({ lat: 36.1, lon: 125 });
    expect(g.points[1]).toEqual({ lat: 36.1, lon: 125.5 });
    expect(g.points[80]).toEqual({ lat: 38.9, lon: 129 });
  });
  it("가까운 위치는 같은 격자(캐시 공유)", () => {
    expect(rainGrid(37.6, 127.1)).toEqual(rainGrid(37.52, 126.9));
  });
});

describe("rainFrames", () => {
  const time = [0, 3600, 7200, 10800];
  it("지금 이후 정시만, 0.1mm 단위로", () => {
    const pts = [
      { hourly: { time, precipitation: [5, 0.04, 1.26, null] } },
      { hourly: { time, precipitation: [0, 2, 0, 3] } },
    ];
    expect(rainFrames(pts, 1800, 2)).toEqual([
      { time: 3600, mm: [0, 2] },
      { time: 7200, mm: [1.3, 0] },
    ]);
  });
  it("빠진 지점·값은 0", () => {
    expect(rainFrames([{ hourly: { time, precipitation: [1, 1, 1, 1] } }, {}], 0, 1)).toEqual([{ time: 3600, mm: [1, 0] }]);
  });
});
