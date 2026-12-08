import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  // 디버깅 이벤트에 어느 배포본에서 났는지 남긴다(src/telemetry.ts)
  define: { __APP_BUILD__: JSON.stringify((process.env.VERCEL_GIT_COMMIT_SHA ?? "dev").slice(0, 7)) },
  plugins: [
    VitePWA({
      // 새 버전은 바로 바꾸지 않고 안내 후 사용자가 누르면 적용한다(src/update.ts)
      registerType: "prompt",
      includeAssets: ["icon.svg", "apple-touch-icon.png"],
      manifest: {
        name: "날씨",
        short_name: "날씨",
        lang: "ko",
        start_url: "/",
        display: "standalone",
        background_color: "#0f1b2d",
        theme_color: "#1e5aa8",
        icons: [
          { src: "pwa-192.png", sizes: "192x192", type: "image/png" },
          { src: "pwa-512.png", sizes: "512x512", type: "image/png" },
          { src: "pwa-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        // 닫힌 앱 푸시 수신 핸들러(public/push-sw.js)
        importScripts: ["push-sw.js"],
      },
      // API 응답은 서비스워커에 캐시하지 않는다. 캐시된 응답이 새 응답처럼 보이면 갱신 시각을 알 수 없어서,
      // 마지막 데이터는 앱이 저장 시각과 함께 직접 보관한다(src/cache.ts).
    }),
  ],
});
