import { describe, expect, it } from "vitest";
import {
  addDays,
  buildDaily,
  buildRange,
  buildTrends,
  dailyFromShort,
  dayLabel,
  kstToday,
  nearHours,
  rainSoon,
  todaySummary,
  trendText,
  wfIcon,
  yesterdayText,
  type RangeRow,
} from "../src/model";
import { bandPoints, fanScale, fanSvg, nearestIndex } from "../src/fan";
import type { EnsembleDay, MidRes, NormalDay, ShortRes } from "../src/types";

const hour = (date: string, time: string, values: Record<string, string>) => ({ date, time, values });

describe("날짜 도우미", () => {
  it("UTC 15시 이후는 KST 다음 날", () => {
    expect(kstToday(new Date("2026-10-27T14:59:00Z"))).toBe("2026-10-27");
    expect(kstToday(new Date("2026-10-27T15:00:00Z"))).toBe("2026-10-28");
  });
  it("월말을 넘기는 addDays", () => {
    expect(addDays("2026-10-30", 3)).toBe("2026-11-02");
  });
  it("오늘/내일/모레/요일", () => {
    expect(dayLabel("2026-10-27", "2026-10-27")).toBe("오늘");
    expect(dayLabel("2026-10-29", "2026-10-27")).toBe("모레");
    expect(dayLabel("2026-10-31", "2026-10-27")).toBe("토");
  });
});

describe("dailyFromShort", () => {
  it("TMN/TMX가 있으면 그 값, 비가 있으면 비 아이콘", () => {
    const rows = dailyFromShort([
      hour("20261028", "0600", { TMP: "3", TMN: "2.0", SKY: "1", PTY: "0", POP: "0" }),
      hour("20261028", "1200", { TMP: "10", SKY: "1", PTY: "0", POP: "10" }),
      hour("20261028", "1500", { TMP: "13", TMX: "13.0", SKY: "4", PTY: "1", POP: "60" }),
    ]);
    expect(rows).toEqual([{ date: "2026-10-28", icon: "🌧️", tmin: 2, tmax: 13, pop: 60, source: "단기" }]);
  });
  it("TMN/TMX가 없으면 시간별 최저·최고", () => {
    const temps = [14, 12, 10, 9, 8, 7];
    const [row] = dailyFromShort(
      temps.map((t, i) => hour("20261027", `${18 + i}00`.slice(-4), { TMP: String(t), SKY: "1", PTY: "0", POP: "0" })),
    );
    expect([row.tmin, row.tmax, row.icon]).toEqual([7, 14, "☀️"]);
  });
  it("밤에 남은 시각이 적어도 보충한 당일 최저·최고로 오늘 행을 만든다", () => {
    const hours = [21, 22, 23].map((h) => hour("20261028", `${h}00`, { TMP: String(10 - (h - 21)), SKY: "1", PTY: "0", POP: "0" }));
    expect(dailyFromShort(hours)).toEqual([]);
    const [row] = dailyFromShort(hours, { "20261028": { TMN: "5.0", TMX: "16.0" } });
    expect([row.date, row.tmin, row.tmax]).toEqual(["2026-10-28", 5, 16]);
  });
  it("오늘 시각이 하나도 안 남아도(23시 발표분) 보충한 최저·최고로 오늘 행을 만든다", () => {
    const hours = [hour("20261029", "0000", { TMP: "6", SKY: "1", PTY: "0", POP: "0" })];
    const rows = dailyFromShort(hours, { "20261028": { TMN: "2.0", TMX: "13.0" } });
    expect(rows).toEqual([{ date: "2026-10-28", icon: "·", tmin: 2, tmax: 13, pop: null, source: "단기" }]);
  });
  it("몇 시간만 있는 끝자락 날은 뺀다", () => {
    expect(dailyFromShort([hour("20261031", "0000", { TMP: "12", SKY: "1", PTY: "0", POP: "0" })])).toEqual([]);
  });
});

describe("buildDaily", () => {
  it("중기 dayOffset은 발표일 기준, 단기와 겹치면 단기 우선", () => {
    const short = {
      now: { values: {} },
      forecast: {
        hours: [
          hour("20261030", "0600", { TMP: "11", TMN: "10.0", SKY: "3", PTY: "0", POP: "20" }),
          hour("20261030", "1500", { TMP: "19", TMX: "19.0", SKY: "3", PTY: "0", POP: "10" }),
          hour("20261031", "0000", { TMP: "12", SKY: "1", PTY: "0", POP: "0" }),
        ],
      },
    } as ShortRes;
    const mid: MidRes = {
      tmFc: "202610270600",
      days: [3, 4].map((n) => ({ dayOffset: n, wfAm: "흐림", wfPm: "맑음", popAm: 30, popPm: 10, tmin: 5, tmax: 13 })),
    };
    const rows = buildDaily(short, mid, "2026-10-27");
    expect(rows.map((r) => [r.date, r.source])).toEqual([
      ["2026-10-30", "단기"],
      ["2026-10-31", "중기"],
    ]);
    expect(rows[1].pop).toBe(30);
  });
});

describe("앙상블", () => {
  const band = (v: number) => ({ p10: v - 2, p50: v, p90: v + 2 });
  const day = (date: string, tmax: number, tmin: number): EnsembleDay => ({
    date,
    members: 51,
    tmax: band(tmax),
    tmin: band(tmin),
    rainRatio: 0.2,
  });
  const normals: NormalDay[] = Array.from({ length: 60 }, (_, i) => {
    const iso = addDays("2026-10-20", i);
    return { mm: Number(iso.slice(5, 7)), dd: Number(iso.slice(8, 10)), ta: 10, taMax: 15, taMin: 5, rn: 1 };
  });

  it("확정 예보 이후 날짜만, ECMWF 우선", () => {
    const ens = { ecmwf: [day("2026-11-07", 14, 6)], gfs: [day("2026-11-07", 10, 2), day("2026-11-12", 12, 4)] };
    const rows = buildRange(ens, "2026-11-06", normals);
    expect(rows.map((r) => [r.date, r.model, r.tmax.p50])).toEqual([
      ["2026-11-07", "ECMWF", 14],
      ["2026-11-12", "GFS", 12],
    ]);
    expect(rows[0].normal?.taMax).toBe(15);
  });

  it("경향: 앙상블 일평균 − 평년 일평균", () => {
    const days = Array.from({ length: 28 }, (_, i) => day(addDays("2026-10-27", i + 1), 16, 8)); // 일평균 12
    const trends = buildTrends({ ecmwf: days.slice(0, 14), gfs: days }, normals, "2026-10-27");
    expect(trends.map((t) => [t.label, t.anomaly])).toEqual([
      ["앞으로 1~2주", 2],
      ["앞으로 3~4주", 2],
    ]);
    expect(trendText(2)).toBe("평년보다 2.0℃ 따뜻");
    expect(trendText(-0.3)).toBe("평년과 비슷");
  });

  it("데이터가 창의 절반 미만이면 경향을 내지 않는다", () => {
    const days = Array.from({ length: 5 }, (_, i) => day(addDays("2026-10-27", i + 1), 16, 8));
    expect(buildTrends({ ecmwf: days, gfs: [] }, normals, "2026-10-27")).toEqual([]);
  });
});

describe("wfIcon", () => {
  it("중기 문구별 아이콘", () => {
    expect(wfIcon("구름많고 비/눈")).toBe("🌨️");
    expect(wfIcon("흐리고 소나기")).toBe("🌦️");
    expect(wfIcon("구름많음")).toBe("⛅");
  });
});

describe("위치 이름", () => {
  it("역지오코딩 주소 → 구 + 동", async () => {
    const { shortName } = await import("../src/places");
    expect(shortName({ city: "서울특별시", borough: "종로구", quarter: "사직동" })).toBe("종로구 사직동");
    expect(shortName({ city: "춘천시" })).toBe("춘천시");
  });
});

describe("rainSoon", () => {
  const mk = (ptyNow: string, soon: [string, string, string][]): ShortRes => ({
    now: { values: { PTY: ptyNow } },
    soon: { hours: soon.map(([time, PTY, RN1]) => hour("20261027", time, { PTY, RN1 })) },
    forecast: { hours: [] },
  });
  const NOW = "202610271400";
  it("맑다가 비 시작", () => {
    expect(rainSoon(mk("0", [["1400", "0", "강수없음"], ["1500", "0", "강수없음"], ["1600", "1", "1mm 미만"]]), NOW)).toEqual({
      kind: "start",
      text: "16시쯤 비 시작 예상 (1mm 미만)",
    });
  });
  it("첫 시간부터면 1시간 안에", () => {
    expect(rainSoon(mk("0", [["1400", "4", "2.0mm"]]), NOW)?.text).toBe("1시간 안에 소나기 시작 예상 (2.0mm)");
  });
  it("비 오는 중 그침", () => {
    expect(rainSoon(mk("1", [["1400", "1", "1.0mm"], ["1500", "0", "강수없음"]]), NOW)).toEqual({ kind: "stop", text: "15시쯤 그칠 것 같아요" });
  });
  it("계속 맑으면 null, 지난 시각은 무시", () => {
    expect(rainSoon(mk("0", [["1300", "1", "1.0mm"], ["1400", "0", "강수없음"]]), NOW)).toBeNull();
  });
});

describe("fan chart", () => {
  const b = (v: number) => ({ p10: v - 4, p25: v - 1, p50: v, p75: v + 1, p90: v + 4 });
  const rows: RangeRow[] = Array.from({ length: 10 }, (_, i) => ({
    date: addDays("2026-11-07", i),
    members: 51,
    tmax: b(14 + i * 0.1),
    tmin: b(4),
    rainRatio: i / 10,
    model: i < 5 ? "ECMWF" : "GFS",
    normal: null,
  }));

  it("축은 5℃ 단위로 p10~p90을 감싼다", () => {
    const s = fanScale(rows);
    expect([s.lo, s.hi]).toEqual([0, 20]);
    expect(s.y(20)).toBeLessThan(s.y(0));
  });

  it("띠는 위 경계 → 아래 경계 역순으로 닫힌다", () => {
    expect(bandPoints([0, 10], [1, 2], [5, 6])).toBe("0,1 10,2 10,6 0,5");
  });

  it("사분위가 없는 예전 저장본은 80% 띠만", () => {
    const old = rows.map((r) => ({ ...r, tmax: { p10: 10, p50: 14, p90: 18 }, tmin: { p10: 0, p50: 4, p90: 8 } }));
    expect(fanSvg(old)).not.toContain("q50");
    expect(fanSvg(rows)).toContain("q50");
    expect(fanSvg(rows)).toContain("미국 모델");
  });

  it("포인터 위치 → 가장 가까운 날짜", () => {
    const s = fanScale(rows);
    expect(nearestIndex(rows, s.x(3) + 1)).toBe(3);
    expect(nearestIndex(rows, -50)).toBe(0);
    expect(nearestIndex(rows, 9999)).toBe(9);
  });
});

describe("주소 검색 결과", () => {
  const row = (o: object) => ({ name: "", display_name: "", lat: "37.38", lon: "126.80", ...o });
  it("같은 이름·같은 동네 도로 구간은 하나로, 종류를 붙인다", async () => {
    const { toResults } = await import("../src/places");
    const road = row({
      name: "검바위2로",
      display_name: "검바위2로, 은행동, 시흥시, 경기도, 14905, 대한민국",
      addresstype: "road",
      address: { road: "검바위2로" },
    });
    expect(toResults([road, { ...road, lat: "37.381" }])).toEqual([
      { name: "검바위2로", detail: "도로 · 경기도 시흥시 은행동", exact: false, lat: 37.38, lon: 126.8 },
    ]);
  });
  it("번지가 있으면 도로명 번지, 건물은 이름 + 도로명주소", async () => {
    const { toResults } = await import("../src/places");
    const [house, bldg] = toResults([
      row({ display_name: "18, 검바위2로, 은행동, 시흥시, 경기도, 대한민국", addresstype: "building", address: { road: "검바위2로", house_number: "18" } }),
      row({ name: "시흥시청", display_name: "시흥시청, 20, 시청로, 장곡동, 시흥시, 경기도, 대한민국", addresstype: "amenity", address: { road: "시청로", house_number: "20" } }),
    ]);
    expect(house).toMatchObject({ name: "검바위2로 18", exact: true });
    expect(bldg).toMatchObject({ name: "시흥시청", detail: "장소 · 경기도 시흥시 장곡동 시청로 20", exact: true });
  });
});

describe("어제 대비 기온", () => {
  it("차이를 반올림해 높낮이를 말한다", () => {
    expect(yesterdayText(-3.2)).toBe("어제보다 3° 낮아요");
    expect(yesterdayText(1.8)).toBe("어제보다 2° 높아요");
    expect(yesterdayText(-0.2)).toBe("어제와 비슷해요");
  });
});

describe("오늘 요약 한 줄", () => {
  const NOW = "202610271400";
  const mk = (ptyNow: string, hrs: [string, string, string, string?][]): ShortRes => ({
    now: { values: { PTY: ptyNow } },
    soon: null,
    forecast: { hours: hrs.map(([date, time, PTY, POP]) => hour(date, time, { PTY, POP: POP ?? "0" })) },
  });
  const dry = (date: string, times: string[]) => times.map((t) => [date, t, "0"] as [string, string, string]);
  const day = (date: string, tmin: number, tmax: number) => ({ date, icon: "", tmin, tmax, pop: 0, source: "단기" as const });

  it("오늘 남은 시간 중 비 시작 시각과 내일 기온 변화", () => {
    const s = mk("0", [...dry("20261027", ["1400", "1500"]), ["20261027", "1600", "1", "70"], ...dry("20261027", ["1700"])]);
    expect(todaySummary(s, [day("2026-10-27", 8, 15), day("2026-10-28", 4, 10)], "2026-10-27", NOW)).toBe(
      "오후 4시부터 비 · 내일 낮은 오늘보다 5° 쌀쌀해요",
    );
  });
  it("비 오는 중이면 그치는 시각, 기온 차가 작으면 큰 일교차", () => {
    const s = mk("1", [["20261027", "1400", "1"], ["20261027", "1500", "1"], ...dry("20261027", ["1600", "1700"])]);
    expect(todaySummary(s, [day("2026-10-27", 3, 15), day("2026-10-28", 4, 16)], "2026-10-27", NOW)).toBe(
      "오후 4시쯤 그쳐요 · 일교차 12°, 겉옷 챙기세요",
    );
  });
  it("밤이면 내일까지 보고, 비가 없으면 그렇게 말한다", () => {
    const s = mk("0", [...dry("20261027", ["2200", "2300"]), ["20261028", "0900", "4", "60"]]);
    expect(todaySummary(s, [], "2026-10-27", "202610272200")).toBe("내일 오전 9시부터 소나기");
    expect(todaySummary(mk("0", dry("20261027", ["1400", "1500", "1600"])), [], "2026-10-27", NOW)).toBe("남은 하루 비 소식 없어요");
    expect(todaySummary(null, [], "2026-10-27", NOW)).toBeNull();
  });
});

describe("시간별: 초단기로 앞 시간 덮어쓰기", () => {
  // 2026-11-01 15:13 화면: 실황은 비 10°, 14시 단기예보는 15시 이후 흐림·12°·30%
  const vil = (t: string, tmp: string) => hour("20261101", t, { TMP: tmp, SKY: "4", PTY: "0", POP: "30", PCP: "강수없음" });
  const base: ShortRes = {
    now: { values: { T1H: "10.0", PTY: "1", RN1: "1.5", REH: "94", WSD: "0.8" } },
    soon: { hours: ["1500", "1600"].map((t) => hour("20261101", t, { T1H: "10", SKY: "4", PTY: "1", RN1: "1mm" })) },
    forecast: { hours: [vil("1500", "12"), vil("1600", "12"), vil("1700", "11")] },
  };

  it("지금 칸은 실황, 다음 시각은 초단기예보, 그 뒤는 단기예보", () => {
    const h = nearHours(base, "202611011500");
    expect(h[0].values).toMatchObject({ TMP: "10.0", PTY: "1", PCP: "1.5", SKY: "4", POP: "30", REH: "94" });
    expect(h[1].values).toMatchObject({ TMP: "10", PTY: "1", PCP: "1mm", POP: "30" });
    expect(h[2]).toEqual(vil("1700", "11"));
    expect(base.forecast.hours[0].values.TMP).toBe("12"); // 원본은 그대로
  });

  it("단기예보에 지금 칸이 없으면 실황으로 만들어 붙인다", () => {
    const h = nearHours({ ...base, forecast: { hours: [vil("1500", "12")] } }, "202611011400");
    expect(h.map((x) => x.time)).toEqual(["1400", "1500"]);
    expect(h[0].values).toMatchObject({ TMP: "10.0", PTY: "1" });
    expect(h[0].values.POP).toBeUndefined();
  });

  it("초단기가 없으면 단기예보 그대로", () => {
    const h = nearHours({ ...base, now: { values: {} }, soon: null }, "202611011500");
    expect(h).toEqual(base.forecast.hours);
  });

  it("오늘 요약도 실황·초단기를 따른다", () => {
    expect(todaySummary(base, [], "2026-11-01", "202611011500")).toBe("오후 5시쯤 그쳐요");
  });
});
