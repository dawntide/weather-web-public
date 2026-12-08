import { describe, expect, it } from "vitest";
import { compareSummary, dayPairs, hourPairs, maxPop, resolvePair, type Side } from "../src/compare";
import type { DailyRow } from "../src/model";
import type { ShortRes } from "../src/types";

const home = { name: "집", lat: 37.57, lon: 126.98 };
const work = { name: "회사", lat: 37.5, lon: 127.03 };
const kHome = "lat=37.57&lon=126.98";
const kWork = "lat=37.50&lon=127.03";

/** 20일 09시부터 n시간, 기온 base+i, 강수확률 pops[i] */
function short(t1h: number, n = 30, pops: number[] = []): ShortRes {
  const hours = Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(2026, 9, 20, 9 + i));
    const date = d.toISOString().slice(0, 10).replace(/-/g, "");
    const time = d.toISOString().slice(11, 13) + "00";
    return { date, time, values: { TMP: String(t1h + i), POP: String(pops[i] ?? 0), SKY: "1", PTY: "0" } };
  });
  return { now: { values: { T1H: String(t1h), PTY: "0" } }, soon: null, forecast: { hours } };
}
const side = (place: typeof home, s: ShortRes | null, pm10 = "1"): Side => ({
  place,
  short: s,
  mid: null,
  air: { station: "", dataTime: null, pm10: { value: "30", grade: pm10 }, pm25: null },
});

describe("resolvePair", () => {
  it("저장한 짝이 유효하면 그대로", () => {
    expect(resolvePair([kWork, kHome], [home, work], kHome)).toEqual([kWork, kHome]);
  });
  it("없으면 지금 보던 곳과 다른 저장 지역", () => {
    expect(resolvePair(null, [home, work], kWork)).toEqual([kWork, kHome]);
  });
  it("지워진 지역은 대신 채우고, 저장 지역이 하나면 현재 위치와 짝짓는다", () => {
    expect(resolvePair([kHome, kWork], [home], kHome)).toEqual([kHome, "gps"]);
    expect(resolvePair(null, [home], "gps")).toEqual(["gps", kHome]);
  });
  it("같은 곳 둘은 피한다", () => {
    expect(resolvePair([kHome, kHome], [home, work], kHome)).toEqual([kHome, kWork]);
  });
});

describe("hourPairs", () => {
  it("3시간 간격으로 같은 시각끼리, 한쪽이 비면 null", () => {
    const rows = hourPairs(short(10), short(12, 6), "202610200900");
    expect(rows).toHaveLength(9);
    expect(rows[0].key).toBe("202610200900");
    expect(rows[1].a?.values.TMP).toBe("13");
    expect(rows[1].b?.values.TMP).toBe("15");
    expect(rows[2].b).toBeNull();
  });
  it("지난 시각은 뺀다", () => {
    expect(hourPairs(short(10), null, "202610201100")[0].key).toBe("202610201100");
  });
});

describe("dayPairs", () => {
  const row = (date: string): DailyRow => ({ date, icon: "☀️", tmin: 1, tmax: 2, pop: 0, source: "단기" });
  it("두 쪽 날짜를 합쳐 n일", () => {
    const r = dayPairs([row("2026-10-20"), row("2026-10-21")], [row("2026-10-21"), row("2026-10-22")], 2);
    expect(r.map((x) => x.date)).toEqual(["2026-10-20", "2026-10-21"]);
    expect(r[0].b).toBeNull();
  });
});

describe("compareSummary", () => {
  const now = "202610200900";
  it("기온 차와 한쪽만 비, 미세먼지 나쁨", () => {
    const s = compareSummary(side(home, short(10)), side(work, short(13, 30, [0, 0, 70]), "3"), now);
    expect(s).toEqual(["회사 쪽이 3° 더 따뜻해요", "12시간 안에 회사만 비 소식", "회사 미세먼지 나쁨"]);
  });
  it("비슷하면 그렇다고만", () => {
    expect(compareSummary(side(home, short(10.4)), side(work, short(9.6)), now)).toEqual(["지금 기온은 비슷해요"]);
  });
  it("한쪽 데이터가 없으면 기온 비교를 빼고", () => {
    expect(compareSummary(side(home, null), side(work, short(5)), now)).toEqual([]);
  });
  it("maxPop은 앞으로 12시간만 본다", () => {
    const pops = Array.from({ length: 20 }, (_, i) => (i === 15 ? 90 : 10));
    expect(maxPop(short(0, 20, pops), now)).toBe(10);
  });
});
