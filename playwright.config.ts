import { defineConfig, devices } from "@playwright/test";

// 주요 화면 E2E. /api/*는 e2e/fixtures.ts 목 응답이라 키·외부 API 없이 돈다.
// 빌드 결과(dist)를 vite preview로 띄워 배포본과 같은 번들을 검증한다.
export default defineConfig({
  testDir: "e2e",
  testMatch: "*.e2e.ts",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: "http://localhost:4173",
    locale: "ko-KR",
    timezoneId: "Asia/Seoul",
    // 서비스워커가 요청을 가로채면 page.route 목이 안 먹는다
    serviceWorkers: "block",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "mobile", use: { ...devices["Pixel 7"] } },
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
  ],
  webServer: {
    command: "npx vite build && npx vite preview --port 4173 --strictPort",
    url: "http://localhost:4173",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
