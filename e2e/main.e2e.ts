// 주요 화면 회귀 테스트. 셀렉터는 클래스 대신 역할·접근성 이름·문구로 잡아 카드 디자인이 바뀌어도 버틴다.
import type { Page } from "@playwright/test";
import { expect, open, seed, test } from "./harness";

const heading = (name: string) => ({ name: new RegExp(`^${name}`) });

test("첫 화면: 카드가 순서대로 그려지고 핵심 값이 보인다", async ({ page, calls }) => {
  await open(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("서울 종로");

  // 지금
  const now = page.locator("section", { hasText: "어제보다 2° 낮아요" });
  await expect(now.getByText("19°", { exact: true })).toBeVisible();
  await expect(now).toContainText("최고 16° · 최저 5°");
  // 맨 위 오늘 요약: 초단기예보의 정오 비(밤이면 내일 15시 비), 일교차 11°
  await expect(now.locator(".now-brief")).toHaveText(/^(정오부터 비|내일 오후 3시부터 비) · 일교차 11°, 겉옷 챙기세요$/);
  await expect(page.getByText("미세 35 · 보통")).toBeVisible();
  await expect(page.getByText("초미세 나쁨")).toBeVisible(); // 내일 미세먼지 예보

  // 특보·강수 배너
  const banner = page.getByRole("region", { name: "기상특보와 강수 알림" });
  await expect(banner.getByRole("alert")).toContainText("강풍주의보");
  await expect(banner).toContainText("12시쯤 비 시작 예상");

  for (const h of ["생활", "시간별", "강수 레이더", "10일 예보", "예보 비교", "평년 대비", "먼 날짜"])
    await expect(page.getByRole("heading", heading(h))).toBeVisible();
  // 설정성 요소는 카드 목록에 없고 헤더 톱니 안에 있다
  await expect(page.getByRole("heading", heading("알림"))).toHaveCount(0);
  await expect(page.getByRole("button", { name: /카드 순서/ })).toHaveCount(0);

  // 시간별은 지금부터 24칸
  await expect(page.getByRole("region", { name: /24시간 예보/ })).toContainText("지금");
  // 10일 예보: 오늘~10일 뒤
  const daily = page.locator("section", { has: page.getByRole("heading", heading("10일 예보")) });
  await expect(daily).toContainText("오늘");
  await expect(daily).toContainText("11/6");

  // 10개 API를 같은 위치로 한 번씩(예보 비교는 /api/ensemble?view=models)
  // 레이더·예측 강수는 카드가 화면 가까이 와야 불러오므로 뺀다
  const lazy = ["/api/radar", "/api/rainfcst"];
  const names = calls
    .map((c) => c.split("?")[0] + (c.includes("view=models") ? ":models" : ""))
    .filter((c) => !lazy.includes(c))
    .sort();
  expect(names).toEqual(
    ["air", "alerts", "dustfcst", "ensemble", "ensemble:models", "mid", "normals", "pollen", "short", "uv"].map((n) => `/api/${n}`),
  );
  expect(calls.filter((c) => !lazy.includes(c.split("?")[0])).every((c) => c.includes("lat=37.57&lon=126.98"))).toBe(true);
});

test("생활: 꽃가루 위험 지수는 제공 기간에만, 오늘부터 3일", async ({ page, api }) => {
  await open(page);
  const card = page.locator("section", { has: page.getByRole("heading", heading("생활")) });
  const row = card.getByLabel("꽃가루 위험 지수 서울");
  await expect(row).toContainText("잡초류");
  await expect(row.locator(".chip")).toHaveText(["오늘 높음", "내일 보통", "모레 낮음"]);
  await expect(card).toContainText("꽃가루 기상청");

  api.pollen = { area: "서울", season: false, issued: null, types: [] };
  await page.reload();
  await expect(card.getByText("체감")).toBeVisible();
  await expect(card.getByLabel(/꽃가루/)).toHaveCount(0);
  await expect(card).not.toContainText("꽃가루");
});

test("먼 날짜: 그래프와 날짜별 숫자 펼치기", async ({ page }) => {
  await open(page);
  const card = page.locator("section", { has: page.getByRole("heading", heading("먼 날짜")) });
  await expect(card.locator("svg").first()).toBeVisible();
  await expect(card).toContainText("유럽 모델 51개");
  await card.getByText("날짜별 숫자 보기").click();
  await expect(card).toContainText("유럽 모델 · 신뢰도 낮음");
  await expect(card).toContainText("미국 모델 · 참고용");
});

test("예보 비교: 세 예보를 한 그래프에 겹치고, 엇갈리는 날을 요약한다", async ({ page }) => {
  await open(page);
  const card = page.locator("section", { has: page.getByRole("heading", heading("예보 비교")) });
  await expect(card.locator("svg")).toBeVisible();
  await expect(card).toContainText("오늘 비 예보가 엇갈려요(기상청 3시간, 유럽 0시간, 미국 0시간)");
  await card.locator("svg").click({ position: { x: 200, y: 60 } });
  await expect(card.locator(".readout")).toContainText("미국");
  await card.getByText("날짜별 숫자 보기").click();
  await expect(card).toContainText("비 4시간");
});

test("예보 비교: 모델 예보가 실패해도 기상청 예보는 보여준다", async ({ page, api }) => {
  api.models = 500;
  await open(page);
  const card = page.locator("section", { has: page.getByRole("heading", heading("예보 비교")) });
  await expect(card).toContainText("기상청 예보만 보여요");
  await expect(card.locator(".ln")).toHaveCount(1);
});

test("강수 레이더: 프레임을 받아 슬라이더·재생이 켜진다", async ({ page, calls }) => {
  await open(page);
  const card = page.locator("section", { has: page.getByRole("heading", heading("강수 레이더")) });
  await card.scrollIntoViewIfNeeded();
  const slider = card.getByRole("slider", { name: "레이더 시각" });
  await expect(slider).toBeEnabled();
  await expect(slider).toHaveValue("6");
  await expect(card).toContainText("지난 60분 비구름과 앞으로 6시간 예측이에요");
  await card.getByRole("button", { name: "재생" }).click();
  await expect(card.getByRole("button", { name: "멈춤" })).toBeVisible();
  expect(calls).toContain("/api/radar");
  expect(calls).toContain("/api/rainfcst?lat=37.57&lon=126.98");
});

test("예측 강수: 레이더 뒤에 6시간 예측이 이어진다", async ({ page }) => {
  await open(page);
  const card = page.locator("section", { has: page.getByRole("heading", heading("강수 레이더")) });
  await card.scrollIntoViewIfNeeded();
  const slider = card.getByRole("slider", { name: "레이더 시각" });
  await expect(slider).toBeEnabled();
  await expect(slider).toHaveAttribute("max", "12");
  await slider.fill("7");
  // 09:30 기준 다음 정시
  await expect(card).toContainText("10:00 · 1시간 뒤");
  await expect(card.locator(".leaflet-image-layer")).toHaveCount(1);
  await slider.fill("12");
  await expect(card).toContainText("15:00 · 6시간 뒤");
});

test("예측 강수가 실패해도 레이더는 보인다", async ({ page }) => {
  await page.route("**/api/rainfcst*", (r) => r.fulfill({ status: 500, body: "error" }));
  await open(page);
  const card = page.locator("section", { has: page.getByRole("heading", heading("강수 레이더")) });
  await card.scrollIntoViewIfNeeded();
  await expect(card.getByRole("slider", { name: "레이더 시각" })).toHaveAttribute("max", "6");
  await expect(card).toContainText("지난 60분 비구름이에요");
});

test("API가 모두 실패하면 카드마다 안내를 보여준다", async ({ page }) => {
  for (const n of ["short", "mid", "ensemble", "air", "normals", "alerts", "uv", "dustfcst", "pollen", "radar", "rainfcst"])
    await page.route(`**/api/${n}*`, (r) => r.fulfill({ status: 500, body: "error" }));
  await page.goto("/");
  await expect(page.getByText("현재 날씨를 불러오지 못했어요")).toBeVisible();
  await expect(page.getByText("시간별 예보를 불러오지 못했어요")).toBeVisible();
  await expect(page.getByText("일별 예보를 불러오지 못했어요")).toBeVisible();
  await expect(page.getByText("장기 예측을 불러오지 못했어요")).toBeVisible();
  await expect(page.getByRole("heading", heading("평년 대비"))).toHaveCount(0);
});

test("연결이 끊기면 마지막 저장본과 받은 시각을 보여준다", async ({ page }) => {
  await open(page);
  for (const n of ["short", "mid", "ensemble", "air", "normals", "alerts", "uv", "dustfcst", "pollen"])
    await page.route(`**/api/${n}*`, (r) => r.abort());
  await page.reload();
  await expect(page.getByRole("status").filter({ hasText: "받은 날씨를 보여주고 있어요" })).toBeVisible();
  await expect(page.locator("section", { hasText: "어제보다" }).getByText("19°", { exact: true })).toBeVisible();
});

test("디버깅 기록: API 실패·저장본 표시·첫 화면 시간을 좌표 없이 남긴다", async ({ page }) => {
  await open(page);
  for (const n of ["short", "mid", "ensemble", "air", "normals", "alerts", "uv", "dustfcst", "pollen"])
    await page.route(`**/api/${n}*`, (r) => r.abort());
  await page.reload();
  await expect(page.getByRole("status").filter({ hasText: "받은 날씨를 보여주고 있어요" })).toBeVisible();
  const log = await page.evaluate(() => localStorage.getItem("wx.log") ?? "[]");
  const kinds = (JSON.parse(log) as { kind: string }[]).map((e) => e.kind);
  expect(kinds).toEqual(expect.arrayContaining(["usage", "api_fail", "stale", "perf"]));
  expect(log).not.toContain("lat=");
  expect(log).not.toContain("37.57");
});

test("새로고침 버튼은 화면을 유지한 채 다시 받는다", async ({ page, calls }) => {
  await open(page);
  const before = calls.filter((c) => c.startsWith("/api/short")).length;
  await page.getByRole("button", { name: "새로고침" }).click();
  await expect.poll(() => calls.filter((c) => c.startsWith("/api/short")).length).toBe(before + 1);
  await expect(page.getByRole("heading", heading("시간별"))).toBeVisible();
});

test("위치 바꾸기: 검색해서 추가하면 그 위치로 다시 불러오고 기억한다", async ({ page, calls }) => {
  await open(page);
  await page.getByRole("button", { name: /^위치 서울 종로/ }).click();
  const sheet = page.getByRole("dialog", { name: "위치 선택" });
  await sheet.getByRole("searchbox").fill("해운대");
  await sheet.getByRole("button", { name: "검색" }).click();
  await sheet.getByRole("button", { name: /^해운대구/ }).click();
  await expect(sheet).toBeHidden();

  await expect(page.getByRole("heading", { level: 1 })).toHaveText("해운대구");
  await expect.poll(() => calls.some((c) => c.startsWith("/api/short") && c.includes("lat=35.16&lon=129.16"))).toBe(true);

  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("해운대구");

  // 저장 지역 삭제 → 남은 서울 종로로
  await page.getByRole("button", { name: /^위치 해운대구/ }).click();
  await sheet.getByRole("button", { name: "해운대구 삭제" }).click();
  await sheet.getByRole("button", { name: "닫기" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("서울 종로");
});

/** 헤더 톱니로 설정 시트를 열고 알림 묶음을 돌려준다 */
async function openPushSettings(page: Page) {
  await page.getByRole("button", { name: "설정" }).click();
  return page.getByRole("dialog", { name: "설정" }).getByRole("region", { name: "알림" });
}

test("알림 설정: 권한이 막혀 있으면 설정 경로를 안내한다", async ({ page }) => {
  await open(page);
  const card = await openPushSettings(page);
  await expect(card).toContainText("설정 › 알림 › 날씨에서 허용해 주세요");
});

test("알림 설정: 아직 묻지 않았으면 켜기 버튼을 보여준다", async ({ page }) => {
  // 헤드리스 크로미움은 알림 권한이 늘 denied라 '아직 안 물음' 상태를 흉내 낸다
  await page.addInitScript(() => Object.defineProperty(Notification, "permission", { get: () => "default" }));
  await open(page);
  const card = await openPushSettings(page);
  await expect(card.getByRole("button", { name: /알림 켜기/ })).toBeVisible();
  await expect(card).toContainText("서울 종로에 2시간 안에 비가 오거나");
});

test("저장본이 있으면 응답을 기다리지 않고 먼저 그린다", async ({ page }) => {
  await open(page);
  // 다시 열 때 단기예보 응답이 오지 않아도 저장본으로 화면이 나온다
  await page.route("**/api/short*", () => new Promise(() => undefined));
  await page.reload();
  await expect(page.locator("section", { hasText: "어제보다" }).getByText("19°", { exact: true })).toBeVisible();
  await expect(page.getByText("새로고침 중…")).toBeVisible();
});

test("먼 날짜는 늦게 와도 나머지 카드를 먼저 그린다", async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  await page.route("**/api/ensemble*", async (route) => {
    // 예보 비교(view=models)는 같은 함수지만 나머지 카드와 함께 받는다
    if (!route.request().url().includes("view=models")) await gate;
    await route.fallback();
  });
  await page.goto("/");
  await expect(page.getByRole("heading", heading("시간별"))).toBeVisible();
  await expect(page.getByRole("heading", heading("먼 날짜"))).toHaveCount(0);
  release();
  await expect(page.getByRole("heading", heading("먼 날짜"))).toBeVisible();
  await expect(page.getByRole("heading", heading("평년 대비"))).toBeVisible();
});

test("카드 순서·숨기기: 설정에서 열고, 바로 반영되고 다시 열어도 유지된다", async ({ page }) => {
  await open(page);
  const titles = () => page.getByRole("heading", { level: 2 }).allTextContents();
  const settings = page.getByRole("dialog", { name: "설정" });
  const openSheet = async () => {
    await page.getByRole("button", { name: "설정" }).click();
    await settings.getByRole("button", { name: /^카드 순서·숨기기/ }).click();
  };
  await openSheet();
  const sheet = page.getByRole("dialog", { name: "카드 순서·숨기기" });
  await sheet.getByRole("checkbox", { name: "생활" }).uncheck();
  await sheet.getByRole("button", { name: "10일 예보 위로" }).click();
  await sheet.getByRole("button", { name: "닫기" }).click();
  await expect(settings.getByRole("button", { name: /^카드 순서·숨기기/ })).toContainText("1개 숨김");
  await settings.getByRole("button", { name: "닫기" }).click();

  await expect(page.getByRole("heading", heading("생활"))).toBeHidden();
  const order = (await titles()).map((t) => t.replace(/^(시간별|10일 예보|강수 레이더).*/, "$1"));
  expect(order.indexOf("10일 예보")).toBeLessThan(order.indexOf("강수 레이더"));

  await page.reload();
  await expect(page.getByRole("heading", heading("시간별"))).toBeVisible();
  await expect(page.getByRole("heading", heading("생활"))).toBeHidden();

  await openSheet();
  await sheet.getByRole("button", { name: "기본 순서로" }).click();
  await sheet.getByRole("button", { name: "닫기" }).click();
  await settings.getByRole("button", { name: "닫기" }).click();
  await expect(page.getByRole("heading", heading("생활"))).toBeVisible();
});

test("두 곳 비교: 위치 시트에서 열고 뒤로 닫는다", async ({ page, calls }) => {
  await seed(page, {
    "wx.places": [
      { name: "서울 종로", lat: 37.57, lon: 126.98 },
      { name: "해운대구", lat: 35.163, lon: 129.163 },
    ],
  });
  await open(page);
  await page.getByRole("button", { name: /^위치 서울 종로/ }).click();
  await page.getByRole("dialog", { name: "위치 선택" }).getByRole("button", { name: /두 곳 비교/ }).click();

  await expect(page.getByRole("heading", { level: 1 })).toHaveText("두 곳 비교");
  await expect(page).toHaveURL(/#compare$/);
  await expect(page.getByRole("combobox", { name: "첫째 지역" })).toHaveValue("lat=37.57&lon=126.98");
  await expect(page.getByRole("combobox", { name: "둘째 지역" })).toHaveValue("lat=35.16&lon=129.16");
  for (const h of ["지금", "시간별", "일주일"]) await expect(page.getByRole("heading", heading(h))).toBeVisible();
  await expect(page.getByText("지금 기온은 비슷해요")).toBeVisible();
  await expect.poll(() => calls.some((c) => c.startsWith("/api/short") && c.includes("lat=35.16&lon=129.16"))).toBe(true);

  await page.getByRole("button", { name: "두 곳 비교 닫기" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("서울 종로");
  await expect(page).not.toHaveURL(/#compare/);
});

test("알림 켜진 상태: 설정에 종류·아침 브리핑·조용한 시간을 보여준다", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(Notification, "permission", { get: () => "granted" }));
  await seed(page, {
    "wx.push": { name: "서울 종로", lat: 37.57, lon: 126.98, gps: false },
    "wx.push.prefs": { rain: true, warn: true, dust: false, quiet: [23, 6], brief: 7 },
  });
  await open(page);
  const card = await openPushSettings(page);
  await expect(card).toContainText("서울 종로 기준으로 알리고 있어요");
  await expect(card.getByRole("checkbox", { name: "미세먼지 나쁨" })).not.toBeChecked();
  const brief = card.getByRole("combobox", { name: "아침 브리핑 시각" });
  await expect(brief).toHaveValue("7");
  await expect(brief.locator("option")).toHaveText(["안 받기", "오전 5시", "오전 6시", "오전 7시", "오전 8시", "오전 9시", "오전 10시"]);
  await expect(card.getByRole("combobox", { name: "조용한 시간 시작" })).toHaveValue("23");
  await expect(card.getByRole("button", { name: "알림 끄기" })).toBeVisible();
});

test("알림 켜진 상태: 다른 저장 지역이 있으면 '저장한 지역 모두'를 고를 수 있다", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(Notification, "permission", { get: () => "granted" }));
  const busan = { name: "해운대구", lat: 35.16, lon: 129.16 };
  await seed(page, {
    "wx.places": [{ name: "서울 종로", lat: 37.57, lon: 126.98 }, busan],
    "wx.push": { name: "서울 종로", lat: 37.57, lon: 126.98, gps: false },
    "wx.push.all": [busan],
  });
  await open(page);
  const card = await openPushSettings(page);
  await expect(card).toContainText("서울 종로 외 1곳 기준으로 알리고 있어요");
  await expect(card.getByRole("checkbox", { name: "저장한 지역 모두" })).toBeChecked();
  await expect(card).toContainText("해운대구에도 비·특보·미세먼지를 알려요. 아침 브리핑은 서울 종로만 보내요.");
});

test("특보는 눌러서 기준을 펼치고, 비 소식은 시간별로 데려간다", async ({ page }) => {
  // 시계를 멈춰 두어 부드러운 스크롤이 끝나지 않으므로 줄인 움직임으로 본다
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  const banner = page.getByRole("region", { name: "기상특보와 강수 알림" });
  await expect(banner.getByText(/기준: 바람이 초속 14m/)).toBeHidden();
  await banner.getByText("강풍주의보").click();
  await expect(banner.getByText(/기준: 바람이 초속 14m/)).toBeVisible();
  await expect(banner.getByRole("link", { name: /기상청 특보 현황/ })).toBeVisible();
  await banner.getByRole("button", { name: /비 소식/ }).click();
  await expect(page.getByRole("region", { name: /24시간 예보/ })).toBeInViewport();
});

test("시간별: 강수·바람·습도 탭으로 바꿔 보고, 고른 탭을 기억한다", async ({ page }) => {
  await open(page);
  const hourly = page.locator("section", { has: page.getByRole("heading", heading("시간별")) });
  const tabs = hourly.getByRole("group", { name: "시간별 지표" });
  await expect(tabs.getByRole("button", { name: "기온" })).toHaveAttribute("aria-pressed", "true");

  await tabs.getByRole("button", { name: "강수" }).click();
  const rain = hourly.getByRole("region", { name: /24시간 강수량/ });
  await expect(rain).toBeVisible();
  await expect(rain).toContainText("~1");
  await expect(rain.getByText("3", { exact: true })).toBeVisible();
  await expect(hourly.getByRole("region", { name: /24시간 예보/ })).toBeHidden();

  await tabs.getByRole("button", { name: "바람" }).click();
  const wind = hourly.getByRole("region", { name: /24시간 바람/ });
  await expect(wind.getByRole("img", { name: "북서풍" })).toBeVisible();
  await expect(wind.getByText("10", { exact: true })).toBeVisible();

  await tabs.getByRole("button", { name: "습도" }).click();
  await expect(hourly.getByRole("region", { name: /24시간 습도/ })).toContainText("75%");

  await page.reload();
  await expect(hourly.getByRole("group", { name: "시간별 지표" }).getByRole("button", { name: "습도" })).toHaveAttribute("aria-pressed", "true");
  await expect(hourly.getByRole("region", { name: /24시간 습도/ })).toBeVisible();
});

test("10일 예보: 날짜를 누르면 그날 시간별이나 오전·오후를 펼치고, 비교도 열 수 있다", async ({ page }) => {
  await open(page);
  const daily = page.locator("section", { has: page.getByRole("heading", heading("10일 예보")) });
  await daily.getByText("10/28").click();
  await expect(daily.getByRole("region", { name: /내일 시간별 예보/ })).toBeVisible();
  await daily.getByText("11/6").click();
  await expect(daily).toContainText("오전");
  await daily.getByRole("button", { name: /다른 곳과 비교/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("두 곳 비교");
});

test("위치 삭제는 되돌릴 수 있다", async ({ page }) => {
  await seed(page, {
    "wx.places": [
      { name: "서울 종로", lat: 37.57, lon: 126.98 },
      { name: "해운대구", lat: 35.163, lon: 129.163 },
    ],
  });
  await open(page);
  await page.getByRole("button", { name: /^위치 서울 종로/ }).click();
  const sheet = page.getByRole("dialog", { name: "위치 선택" });
  await sheet.getByRole("button", { name: "해운대구 삭제" }).click();
  await expect(sheet.getByRole("status")).toHaveText(/해운대구를 지웠어요/);
  await sheet.getByRole("button", { name: "되돌리기" }).click();
  await expect(sheet.getByRole("button", { name: "해운대구", exact: true })).toBeVisible();
});

test("본문을 좌우로 밀면 다음 저장 지역으로 바뀐다", async ({ page }) => {
  await seed(page, {
    "wx.places": [
      { name: "서울 종로", lat: 37.57, lon: 126.98 },
      { name: "해운대구", lat: 35.163, lon: 129.163 },
    ],
  });
  await open(page);
  await page.evaluate(() => {
    const el = document.querySelector(".card.now")!;
    const touch = (x: number) => new Touch({ identifier: 1, target: el, clientX: x, clientY: 300 });
    el.dispatchEvent(new TouchEvent("touchstart", { bubbles: true, touches: [touch(300)], changedTouches: [touch(300)] }));
    el.dispatchEvent(new TouchEvent("touchend", { bubbles: true, touches: [], changedTouches: [touch(150)] }));
  });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("해운대구");
});

test("새로고침하면 결과를 잠깐 알려 주고, 실패한 카드는 다시 시도할 수 있다", async ({ page, calls }) => {
  await open(page);
  await page.getByRole("button", { name: "새로고침" }).click();
  await expect(page.getByRole("status").filter({ hasText: "날씨를 새로 받았어요" })).toBeVisible();

  await page.route("**/api/short*", (r) => r.fulfill({ status: 500, body: "error" }));
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByText("시간별 예보를 불러오지 못했어요")).toBeVisible();
  await page.unroute("**/api/short*");
  const before = calls.length;
  await page.getByRole("button", { name: "다시 시도" }).first().click();
  await expect.poll(() => calls.length).toBeGreaterThan(before);
  await expect(page.getByRole("region", { name: /24시간 예보/ })).toBeVisible();
});
