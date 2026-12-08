import { describe, expect, it } from "vitest";
import { radarFrames } from "../server/radar.js";

const host = "https://tilecache.rainviewer.com";

describe("radarFrames", () => {
  it("최근 n개를 시간순으로, 호스트를 붙여서", () => {
    const past = [3, 1, 2].map((t) => ({ time: t, path: `/v2/radar/${t}` }));
    expect(radarFrames({ host, radar: { past } }, 2)).toEqual([
      { time: 2, base: `${host}/v2/radar/2` },
      { time: 3, base: `${host}/v2/radar/3` },
    ]);
  });
  it("이상한 경로는 버린다", () => {
    const past = [{ time: 1, path: "/../x" }, { time: 2, path: "/v2/radar/abc123" }];
    expect(radarFrames({ host, radar: { past } }, 5)).toHaveLength(1);
  });
  it("RainViewer가 아닌 호스트면 실패", () => {
    expect(() => radarFrames({ host: "https://evil.example", radar: { past: [] } }, 5)).toThrow();
  });
  it("프레임이 없으면 빈 목록", () => {
    expect(radarFrames({ host }, 5)).toEqual([]);
  });
});
