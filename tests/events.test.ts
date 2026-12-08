import { afterEach, describe, expect, it, vi } from "vitest";
import { scrub } from "../server/events.js";

describe("scrub", () => {
  it("URL 쿼리와 좌표·endpoint 키를 지운다", () => {
    expect(
      scrub({ path: "/api/short?lat=37.57&lon=126.98", lat: 37.5, endpoint: "https://x", nested: { lon: 1, ok: true } }),
    ).toEqual({ path: "/api/short", nested: { ok: true } });
  });
  it("긴 문자열·큰 객체는 잘라 둔다", () => {
    expect((scrub({ msg: "a".repeat(500) }).msg as string).length).toBe(300);
    const big = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`k${i}`, "b".repeat(200)]));
    expect(scrub(big)).toHaveProperty("truncated");
  });
});

describe("POST /api/status (이벤트 수집)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("클라이언트 종류만 받고 한 번에 20건까지", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const { POST } = await import("../api/status.js");
    const events = [
      { kind: "error", t: 0, d: { msg: "x" } },
      { kind: "push_round", d: {} }, // 서버 전용 종류는 버린다
      ...Array.from({ length: 30 }, () => ({ kind: "usage", d: { what: "open" } })),
    ];
    const res = await POST(new Request("http://x/api/status", { method: "POST", body: JSON.stringify({ events, app: "abc1234" }) }));
    expect(await res.json()).toEqual({ ok: true, kept: 19, dropped: 13 });
    expect(log).toHaveBeenCalledWith(expect.stringContaining('"kind":"error"'));
    expect(log).toHaveBeenCalledWith(expect.stringContaining('"app":"abc1234"'));
  });

  it("JSON이 아니면 400", async () => {
    const { POST } = await import("../api/status.js");
    const res = await POST(new Request("http://x/api/status", { method: "POST", body: "nope" }));
    expect(res.status).toBe(400);
  });
});
