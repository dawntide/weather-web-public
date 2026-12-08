import { registerSW } from "virtual:pwa-register";
import { logEvent } from "./telemetry";

/** 새 버전이 기다리는 중이면 화면 아래에 안내를 띄운다. 누르면 새 서비스워커로 바꾸고 다시 불러온다. */
let reg: ServiceWorkerRegistration | undefined;

function showBanner(apply: () => void) {
  if (document.querySelector(".update-bar")) return;
  const bar = document.createElement("div");
  bar.className = "update-bar";
  bar.setAttribute("role", "status");
  bar.innerHTML = `<span>새 버전이 있어요</span><button type="button">업데이트</button>`;
  const btn = bar.querySelector("button")!;
  btn.addEventListener("click", () => {
    btn.disabled = true;
    btn.textContent = "업데이트 중…";
    apply();
  });
  document.body.append(bar);
}

export function initUpdates() {
  if (!("serviceWorker" in navigator)) return;
  const updateSW = registerSW({
    onNeedRefresh: () => showBanner(() => updateSW(true)),
    onRegisteredSW: (_url, r) => {
      reg = r;
    },
    onRegisterError: (e: unknown) => logEvent("sw_fail", { step: "register", msg: String(e) }, "register"),
  });
  // 홈 화면 앱은 다시 열어도 페이지를 새로 받지 않으므로, 돌아올 때마다 새 버전을 확인한다
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") checkForUpdate();
  });
  setInterval(checkForUpdate, 60 * 60_000);
}

/** 서버에 새 서비스워커가 있는지 확인한다. 있으면 설치 후 onNeedRefresh가 불린다. */
export function checkForUpdate() {
  if (reg && navigator.onLine)
    reg.update().catch((e: unknown) => logEvent("sw_fail", { step: "update", msg: e instanceof Error ? e.message : String(e) }, "update"));
}
