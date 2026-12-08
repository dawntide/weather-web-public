// 모든 테스트 공통: 시계 고정, /api/* 목, 외부 요청 차단(타일·지명 검색은 가짜로).
import { test as base, expect, type Page } from "@playwright/test";
import { API, NOW, PNG_1PX, SEARCH_HAEUNDAE } from "./fixtures";

type Api = {
  /** 엔드포인트별 응답 덮어쓰기. 숫자면 그 상태 코드로 실패 */
  api: Record<string, unknown | number>;
  /** 지금까지 받은 /api 요청 경로(쿼리 포함) */
  calls: string[];
};

export const test = base.extend<Api>({
  api: async ({}, use) => use({}),
  calls: [
    async ({ page, api }, use) => {
    const calls: string[] = [];
    await page.clock.setFixedTime(NOW);
    await page.route(
      "**/*",
      async (route) => {
        const url = new URL(route.request().url());
        if (url.hostname === "localhost" || url.hostname === "127.0.0.1") {
          if (!url.pathname.startsWith("/api/")) return route.fallback();
          // 디버깅 이벤트 수집은 화면 요청 목록에 넣지 않는다
          if (url.pathname === "/api/status" && route.request().method() === "POST") return route.fulfill({ json: { ok: true } });
          // 한 함수가 view로 나눠 주는 응답(예: /api/ensemble?view=models)은 view 이름으로 목을 찾는다
          const name = url.searchParams.get("view") ?? url.pathname.slice(5);
          calls.push(url.pathname + url.search);
          const body = name in api ? api[name] : API[name];
          if (typeof body === "number") return route.fulfill({ status: body, body: "error" });
          if (body === undefined) return route.fulfill({ status: 404, body: "not mocked" });
          return route.fulfill({ json: body });
        }
        if (url.hostname === "nominatim.openstreetmap.org") return route.fulfill({ json: SEARCH_HAEUNDAE });
        if (url.hostname.endsWith("openstreetmap.org") || url.hostname.endsWith("rainviewer.com"))
          return route.fulfill({ body: PNG_1PX, contentType: "image/png" });
        return route.abort();
      },
    );
    await use(calls);
    },
    { auto: true },
  ],
});

/** 첫 화면을 열고 카드가 다 그려질 때까지 기다린다 */
export async function open(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /^시간별/ })).toBeVisible();
}

export { expect };

/** 페이지 스크립트보다 먼저 localStorage를 채운다. 새로고침 때마다 다시 쓰므로 테스트가 바꿀 키는 넣지 않는다 */
export async function seed(page: Page, kv: Record<string, unknown>) {
  await page.addInitScript((entries) => {
    for (const [k, v] of entries) localStorage.setItem(k, JSON.stringify(v));
  }, Object.entries(kv));
}
