import { describe, expect, it } from "vitest";
import { hourCells, pcpLabel, pcpMm, windDir, windLevel } from "../src/hourly";

describe("강수량 문자열", () => {
  it("기상청 PCP 표기를 mm로", () => {
    expect(pcpMm("강수없음")).toBe(0);
    expect(pcpMm("1mm 미만")).toBe(0.5);
    expect(pcpMm("2.5mm")).toBe(2.5);
    expect(pcpMm("30.0~50.0mm")).toBe(30);
    expect(pcpMm("50.0mm 이상")).toBe(50);
    expect(pcpMm(undefined)).toBe(0);
  });
  it("칸 라벨", () => {
    expect(pcpLabel("강수없음")).toBe("");
    expect(pcpLabel("1mm 미만")).toBe("~1");
    expect(pcpLabel("3.0mm")).toBe("3");
    expect(pcpLabel("50.0mm 이상")).toBe("50+");
    expect(pcpLabel("0")).toBe("");
    expect(pcpLabel("1.2")).toBe("1.2");
  });
});

describe("바람", () => {
  it("16방위", () => {
    expect(windDir(0)).toBe("북");
    expect(windDir(315)).toBe("북서");
    expect(windDir(350)).toBe("북");
    expect(windDir(200)).toBe("남남서");
  });
  it("기상청 풍속 구분", () => {
    expect(windLevel(3.9)).toBe("");
    expect(windLevel(9)).toBe("strong");
    expect(windLevel(14)).toBe("vstrong");
  });
});

describe("hourCells", () => {
  const h = (time: string, values: Record<string, string>) => ({ date: "20261027", time, values });
  it("값이 없는 칸은 –로 두고 막대는 비운다", () => {
    const html = hourCells([h("0900", {})], "wind", true);
    expect(html).toContain("지금");
    expect(html).toContain("height:0%");
  });
  it("습도는 % 그대로 막대 높이", () => {
    expect(hourCells([h("1000", { REH: "60" })], "humid", false)).toContain("height:60%");
  });
});
