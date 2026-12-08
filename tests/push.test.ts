import { describe, expect, it } from "vitest";
import { briefDue, briefMessage, decideDust, decideRain, decideWarnings, DEFAULT_PREFS, isQuietHour, normalizePrefs } from "../server/push-rules.js";
import type { VilageHour } from "../server/vilage.js";

const hour = (time: string, PTY: string, RN1 = "강수없음"): VilageHour => ({ date: "20261027", time, values: { PTY, RN1 } });
const dry = [hour("1500", "0"), hour("1600", "0"), hour("1700", "0")];

describe("decideRain", () => {
  it("2시간 안에 시작하면 한 번 알린다", () => {
    const soon = [hour("1500", "0"), hour("1600", "1", "1mm")];
    const r = decideRain("idle", "0", soon, "202610271400", false, "서울");
    expect(r.rain).toBe("notified");
    expect(r.message?.body).toBe("16시쯤 비 시작 예상 (1mm)");
  });
  it("3시간 뒤 비는 아직 안 알린다", () => {
    const soon = [hour("1500", "0"), hour("1600", "0"), hour("1700", "1")];
    expect(decideRain("idle", "0", soon, "202610271400", false, "서울").message).toBeNull();
  });
  it("알린 뒤에는 비가 이어져도 다시 안 알린다", () => {
    const r = decideRain("notified", "1", [hour("1500", "1")], "202610271400", false, "서울");
    expect(r).toEqual({ rain: "notified", message: null });
  });
  it("실황·예보가 모두 마르면 대기로 돌아간다", () => {
    expect(decideRain("notified", "0", dry, "202610271400", false, "서울").rain).toBe("idle");
  });
  it("예보 없이 이미 내리면 지금 온다고 알린다", () => {
    expect(decideRain("idle", "4", dry, "202610271400", false, "서울").message?.body).toBe("지금 소나기 와요");
  });
  it("밤에는 알리지 않고 대기 상태를 유지한다", () => {
    expect(decideRain("idle", "1", dry, "202610270200", true, "서울")).toEqual({ rain: "idle", message: null });
  });
});

describe("decideWarnings", () => {
  const heavy = { name: "호우경보", level: "경보" as const, areas: ["서울"] };
  const dryAdv = { name: "건조주의보", level: "주의보" as const, areas: ["서울"] };
  const wind = { name: "강풍", when: "10월 27일 밤(18시~24시)", areas: ["서울"] };

  it("새 특보를 알리고 키를 기억한다", () => {
    const r = decideWarnings([], [heavy], [], "서울");
    expect(r.warn).toEqual(["A:호우경보"]);
    expect(r.message?.title).toBe("🚨 서울 · 호우경보 발효");
    expect(r.message?.urgency).toBe("high");
  });
  it("이미 본 특보는 다시 안 알린다", () => {
    expect(decideWarnings(["A:호우경보"], [heavy], [], "서울").message).toBeNull();
  });
  it("새 예비특보와 해제를 한 알림으로 묶는다", () => {
    const r = decideWarnings(["A:호우경보", "A:건조주의보"], [dryAdv], [wind], "서울");
    expect(r.message?.title).toBe("⚠️ 서울 · 특보 2건");
    expect(r.message?.body).toBe("강풍 예비특보 · 10월 27일 밤(18시~24시)\n호우경보 해제");
  });
  it("예비특보가 사라지는 건 해제로 알리지 않는다", () => {
    expect(decideWarnings([`P:강풍|${wind.when}`], [], [], "서울").message).toBeNull();
  });
});

describe("isQuietHour", () => {
  it("자정을 넘는 구간과 넘지 않는 구간", () => {
    expect(isQuietHour([23, 6], 23)).toBe(true);
    expect(isQuietHour([23, 6], 2)).toBe(true);
    expect(isQuietHour([23, 6], 6)).toBe(false);
    expect(isQuietHour([13, 15], 14)).toBe(true);
    expect(isQuietHour([13, 15], 15)).toBe(false);
    expect(isQuietHour(null, 2)).toBe(false);
  });
});

describe("normalizePrefs", () => {
  it("빈 값은 기본값, 잘못된 시간은 기본값, 같은 시각이면 쉬지 않음", () => {
    expect(normalizePrefs(undefined)).toEqual(DEFAULT_PREFS);
    expect(normalizePrefs({ dust: false, quiet: [25, 1] })).toEqual({ ...DEFAULT_PREFS, dust: false });
    expect(normalizePrefs({ quiet: [7, 7] }).quiet).toBeNull();
    expect(normalizePrefs({ quiet: null }).quiet).toBeNull();
    expect(normalizePrefs({ rain: "no", quiet: [22, 7] })).toEqual({ ...DEFAULT_PREFS, quiet: [22, 7] });
    expect(normalizePrefs({ brief: 7 }).brief).toBe(7);
    expect(normalizePrefs({ brief: 24 }).brief).toBeNull();
  });
});

describe("decideDust", () => {
  const air = (pm10Grade: string, pm25Grade: string) => ({ pm10Grade, pm25Grade, pm10Value: "90", pm25Value: "40" });
  const idle = { dust: 0, dustDay: "" };
  it("나쁨이 되면 한 번 알리고, 매우나쁨으로 오르면 다시 알린다", () => {
    const a = decideDust(idle, air("2", "3"), "20261027", false, "서울");
    expect(a.message?.title).toBe("😷 서울 · 미세먼지 나쁨");
    expect(a.message?.body).toBe("초미세먼지 나쁨(40㎍/㎥). 마스크를 챙기세요.");
    expect(decideDust(a, air("3", "3"), "20261027", false, "서울").message).toBeNull();
    expect(decideDust(a, air("4", "3"), "20261027", false, "서울").message?.title).toBe("😷 서울 · 미세먼지 매우나쁨");
  });
  it("같은 날 보통으로 내려갔다 다시 나빠져도 또 울리지 않는다", () => {
    const a = decideDust(idle, air("3", "2"), "20261027", false, "서울");
    const b = decideDust(a, air("2", "2"), "20261027", false, "서울");
    expect(b.dust).toBe(3);
    expect(decideDust(b, air("3", "2"), "20261027", false, "서울").message).toBeNull();
    // 다음 날 보통이면 대기로 돌아간다
    expect(decideDust(b, air("2", "2"), "20261028", false, "서울").dust).toBe(0);
  });
  it("조용한 시간이나 측정값이 없으면 알리지 않는다", () => {
    expect(decideDust(idle, air("3", "3"), "20261027", true, "서울")).toEqual({ ...idle, message: null });
    expect(decideDust(idle, air("", ""), "20261027", false, "서울").message).toBeNull();
  });
});

describe("아침 브리핑", () => {
  const h = (date: string, time: string, values: Record<string, string>): VilageHour => ({ date, time, values });
  it("정한 시각의 첫 회차에만, 하루 한 번", () => {
    expect(briefDue(7, undefined, 7, "20261027")).toBe(true);
    expect(briefDue(7, "20261027", 7, "20261027")).toBe(false);
    expect(briefDue(7, "20261026", 8, "20261027")).toBe(false);
    expect(briefDue(null, undefined, 7, "20261027")).toBe(false);
  });
  it("최저·최고, 첫 비 시각과 확률, 나쁜 쪽 미세먼지", () => {
    const hours = [
      h("20261027", "0600", { TMP: "4", TMN: "3.0", PTY: "0", POP: "10", SKY: "1" }),
      h("20261027", "1200", { TMP: "13", PTY: "0", POP: "30", SKY: "3" }),
      h("20261027", "1500", { TMP: "14", TMX: "15.0", PTY: "1", POP: "70", SKY: "4" }),
      h("20261028", "0600", { TMP: "-1", PTY: "0", POP: "0", SKY: "1" }),
    ];
    expect(briefMessage(hours, "20261027", { pm10: "보통", pm25: "나쁨" }, "서울")).toMatchObject({
      title: "🌅 서울 · 3° / 15°",
      body: "오후 3시부터 비 (70%) · 미세먼지 나쁨",
      tag: "brief",
    });
  });
  it("TMN·TMX가 없으면 시각별 기온으로, 비가 없으면 낮 하늘", () => {
    const hours = [h("20261027", "0900", { TMP: "8", PTY: "0", POP: "0", SKY: "4" }), h("20261027", "1200", { TMP: "12", PTY: "0", POP: "20", SKY: "1" })];
    expect(briefMessage(hours, "20261027", null, "서울")).toMatchObject({ title: "🌅 서울 · 8° / 12°", body: "맑음" });
    expect(briefMessage(hours, "20261028", null, "서울")).toBeNull();
  });
});
