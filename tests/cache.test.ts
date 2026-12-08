import { describe, expect, it } from "vitest";
import { load, prune, save, savedLabel } from "../src/cache";

const memory = () => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    key: (i: number) => [...m.keys()][i] ?? null,
    get length() {
      return m.size;
    },
  };
};

describe("마지막 데이터 캐시", () => {
  const t0 = Date.parse("2026-10-27T05:30:00Z"); // KST 14:30

  it("저장한 값을 저장 시각과 함께 돌려준다", () => {
    const s = memory();
    save("/api/short", { a: 1 }, t0, s);
    expect(load("/api/short", t0 + 3600_000, s)).toEqual({ data: { a: 1 }, savedAt: t0 });
  });
  it("경로(위치 쿼리 포함)별로 따로 저장된다", () => {
    const s = memory();
    save("/api/short?nx=60&ny=127", 1, t0, s);
    save("/api/short?nx=98&ny=76", 2, t0, s);
    expect(load("/api/short?nx=60&ny=127", t0, s)?.data).toBe(1);
    expect(load("/api/short?nx=98&ny=76", t0, s)?.data).toBe(2);
  });
  it("3일 넘은 저장본은 버린다", () => {
    const s = memory();
    save("/api/mid", 1, t0, s);
    expect(load("/api/mid", t0 + 3 * 86400_000 + 1, s)).toBeNull();
    expect(s.getItem("wx:v1:/api/mid")).toBeNull();
  });
  it("prune은 기간 지난 저장본만 지운다", () => {
    const s = memory();
    save("/api/short?lat=37.57&lon=126.98", 1, t0, s);
    save("/api/short?lat=35.18&lon=129.08", 2, t0 + 2 * 86400_000, s);
    s.setItem("other", "x");
    prune(t0 + 3 * 86400_000 + 1, s);
    expect(s.getItem("wx:v1:/api/short?lat=37.57&lon=126.98")).toBeNull();
    expect(s.getItem("wx:v1:/api/short?lat=35.18&lon=129.08")).not.toBeNull();
    expect(s.getItem("other")).toBe("x");
  });
  it("저장소가 없거나 깨져 있어도 예외 없이 null", () => {
    expect(load("/api/air", t0, null)).toBeNull();
    const s = memory();
    s.setItem("wx:v1:/api/air", "{broken");
    expect(load("/api/air", t0, s)).toBeNull();
  });
  it("저장 시각 표시는 KST, 오늘이 아니면 날짜를 붙인다", () => {
    expect(savedLabel(t0, t0 + 3600_000)).toBe("14:30");
    expect(savedLabel(t0, t0 + 86400_000)).toBe("10/27 14:30");
  });
});
