import { describe, expect, it } from "vitest";
import { splitModel } from "../server/models.js";
import { agreement, buildSources, pcpMm, sourceDays, spreadLabels } from "../src/sources";
import type { ShortRes, SourcesRes } from "../src/types";

const hour = (date: string, time: string, TMP: string, PCP = "강수없음") => ({ date, time, values: { TMP, PCP, PTY: PCP === "강수없음" ? "0" : "1" } });

describe("splitModel", () => {
  it("모델별 키를 나누고 시각을 기상청 키로, 끝의 빈 시각은 자른다", () => {
    const s = splitModel(
      {
        time: ["2026-10-27T09:00", "2026-10-27T10:00", "2026-10-27T11:00"],
        temperature_2m_ecmwf_ifs025: [12.34, 13, null],
        precipitation_ecmwf_ifs025: [0, 0.26, null],
      },
      "ecmwf",
    );
    expect(s).toEqual({ time: ["202610270900", "202610271000"], temp: [12.3, 13], rain: [0, 0.3] });
  });
});

describe("pcpMm", () => {
  it("기상청 강수량 문구를 mm로", () => {
    expect(pcpMm("강수없음")).toBe(0);
    expect(pcpMm("1mm 미만")).toBe(0.5);
    expect(pcpMm("3.0mm")).toBe(3);
    expect(pcpMm("30.0~50.0mm")).toBe(30);
    expect(pcpMm("50.0mm 이상")).toBe(50);
    expect(pcpMm(undefined)).toBeNull();
  });
});

const short = (hours: ReturnType<typeof hour>[]) => ({ forecast: { hours } }) as unknown as ShortRes;

describe("buildSources", () => {
  const s = short([
    hour("20261027", "0800", "9"),
    hour("20261027", "0900", "10"),
    hour("20261027", "1000", "11", "1mm 미만"),
    hour("20261028", "0000", "5"),
  ]);
  const models: SourcesRes = {
    ecmwf: { time: ["202610270900", "202610271000"], temp: [11, 12], rain: [0, 2] },
    gfs: { time: [], temp: [], rain: [] },
  };

  it("지금 이후 기상청 시각에 모델 값을 맞추고, 빈 모델은 뺀다", () => {
    const v = buildSources(s, models, "202610270900")!;
    expect(v.keys).toEqual(["202610270900", "202610271000", "202610280000"]);
    expect(v.series.map((x) => x.id)).toEqual(["kma", "ecmwf"]);
    expect(v.series[1].temp).toEqual([11, 12, null]);
    expect(v.series[0].rain).toEqual([0, 0.5, 0]);
  });

  it("모델 응답이 없어도 기상청만으로 그린다", () => {
    expect(buildSources(s, null, "202610270900")!.series).toHaveLength(1);
    expect(buildSources(null, models, "202610270900")).toBeNull();
  });
});

describe("agreement", () => {
  const day = (rains: number[], maxes: number[]) => ({
    date: "2026-10-28",
    cells: (["kma", "ecmwf", "gfs"] as const).map((id, i) => ({ id, min: 0, max: maxes[i], rainHours: rains[i], full: true })),
  });

  it("비가 엇갈리는 날을 먼저 말한다", () => {
    expect(agreement([day([3, 4, 0], [15, 16, 14])], "2026-10-27")).toEqual([
      "내일 비 예보가 엇갈려요(기상청 3시간, 유럽 4시간, 미국 0시간).",
      "기온은 예보끼리 2° 안쪽으로 비슷해요.",
    ]);
  });

  it("모두 비면 일치, 기온 차가 3° 이상이면 그날을 짚는다", () => {
    expect(agreement([day([2, 1, 3], [15, 19, 14])], "2026-10-27")).toEqual([
      "내일 비는 세 예보 모두 내다봐요.",
      "내일 최고기온은 예보마다 5°까지 달라요.",
    ]);
  });

  it("모델 기간이 모자란 날은 비교에서 뺀다", () => {
    const d = day([0, 0, 5], [15, 15, 15]);
    d.cells[2].full = false;
    expect(agreement([d], "2026-10-27")[0]).toBe("기온은 예보끼리 1° 안쪽으로 비슷해요.");
  });
});

describe("sourceDays", () => {
  it("날짜별 최저·최고·비 시간", () => {
    const v = buildSources(
      short([hour("20261027", "0900", "10"), hour("20261027", "1000", "14", "2.0mm"), hour("20261028", "0000", "5")]),
      null,
      "202610270900",
    )!;
    expect(sourceDays(v)[0]).toEqual({ date: "2026-10-27", cells: [{ id: "kma", min: 10, max: 14, rainHours: 1, full: true }] });
  });
});

describe("spreadLabels", () => {
  it("가까운 이름표를 최소 간격으로 민다", () => {
    expect(spreadLabels([50, 52, 100])).toEqual([50, 61, 100]);
  });
});
