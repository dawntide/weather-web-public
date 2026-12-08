import { describe, expect, it } from "vitest";
import { CARDS, arrange, loadLayout, move, normalize, saveLayout, toggle } from "../src/layout";

const ALL = Object.keys(CARDS);

describe("카드 순서·숨기기", () => {
  it("저장본이 없거나 깨졌으면 기본 순서", () => {
    expect(normalize(null)).toEqual({ order: ALL, hidden: [] });
    expect(normalize({ order: "x", hidden: 3 })).toEqual({ order: ALL, hidden: [] });
    const broken = { getItem: () => "{", setItem: () => undefined };
    expect(loadLayout(broken).order).toEqual(ALL);
  });

  it("모르는 카드·중복은 버리고, 빠진 카드는 기본 순서상 앞 카드 뒤에 끼운다", () => {
    // push는 설정 화면으로 옮겨 간 옛 카드
    const l = normalize({ order: ["radar", "now", "old", "now", "push"], hidden: ["push", "old", "range"] });
    // life·hourly는 now 뒤, daily·sources·trend·range는 radar 뒤
    expect(l.order).toEqual(["radar", "daily", "sources", "trend", "range", "now", "life", "hourly"]);
    expect(l.hidden).toEqual(["range"]);
  });

  it("위·아래로 한 칸, 끝에서는 그대로", () => {
    const l = normalize(null);
    expect(move(l, "life", -1).order.slice(0, 2)).toEqual(["life", "now"]);
    expect(move(l, "now", -1)).toBe(l);
    expect(move(l, "range", 1)).toBe(l);
  });

  it("숨기기·다시 보이기", () => {
    const l = toggle(toggle(normalize(null), "radar", false), "trend", false);
    expect(l.hidden).toEqual(["radar", "trend"]);
    expect(toggle(l, "radar", true).hidden).toEqual(["trend"]);
  });

  it("저장한 설정을 그대로 읽는다", () => {
    const m = new Map<string, string>();
    const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
    const l = toggle(move(normalize(null), "radar", -1), "range", false);
    saveLayout(l, store);
    expect(loadLayout(store)).toEqual(l);
  });

  it("설정 순서로 감싸고 숨긴 칸에 hidden", () => {
    const html = Object.fromEntries(ALL.map((k) => [k, `<i>${k}</i>`])) as Parameters<typeof arrange>[1];
    const out = arrange(toggle(move(normalize(null), "life", -1), "now", false), html);
    expect(out.startsWith('<div class="slot" data-card="life"><i>life</i></div><div class="slot" data-card="now" hidden>')).toBe(true);
  });
});
