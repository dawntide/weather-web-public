// 헤더 톱니로 여는 설정 시트. 알림과 카드 순서·숨기기를 날씨 카드 목록 밖으로 뺐다.
import { esc } from "./html";
import { CARDS, openLayoutSheet, type Layout } from "./layout";
import type { Place } from "./places";
import { logEvent } from "./telemetry";
import {
  disablePush,
  enablePush,
  extraPlaces,
  isPushPlace,
  pushAll,
  pushPlace,
  pushPrefs,
  pushStatus,
  setPushAll,
  setPushPrefs,
  type PushPrefs,
} from "./push";

export const GEAR_ICON = `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4Z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M19.4 13.5a7.6 7.6 0 0 0 0-3l2-1.6-2-3.4-2.4.9a7.5 7.5 0 0 0-2.6-1.5L14 2.4h-4l-.4 2.5A7.5 7.5 0 0 0 7 6.4l-2.4-.9-2 3.4 2 1.6a7.6 7.6 0 0 0 0 3l-2 1.6 2 3.4 2.4-.9a7.5 7.5 0 0 0 2.6 1.5l.4 2.5h4l.4-2.5a7.5 7.5 0 0 0 2.6-1.5l2.4.9 2-3.4-2-1.6Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>`;

const hourLabel = (h: number) => (h === 0 ? "자정" : h < 12 ? `오전 ${h}시` : h === 12 ? "정오" : `오후 ${h - 12}시`);

/** 아침 브리핑으로 고를 수 있는 시각 */
const BRIEF_HOURS = [5, 6, 7, 8, 9, 10];

/** 알림 종류 체크, 아침 브리핑 시각, 조용한 시간. 시작과 끝이 같으면 쉬지 않는다. */
function renderPushPrefs(p: PushPrefs) {
  const check = (k: "rain" | "warn" | "dust", label: string) =>
    `<label class="push-kind"><input type="checkbox" data-pref="${k}"${p[k] ? " checked" : ""}> ${label}</label>`;
  const [from, to] = p.quiet ?? [0, 0];
  const hours = (sel: number) =>
    Array.from({ length: 24 }, (_, h) => `<option value="${h}"${h === sel ? " selected" : ""}>${hourLabel(h)}</option>`).join("");
  return `<fieldset class="push-prefs"><legend>받을 알림</legend>
      ${check("rain", "비 시작")}${check("warn", "기상특보")}${check("dust", "미세먼지 나쁨")}
    </fieldset>
    <div class="push-quiet"><span>아침 브리핑</span>
      <select data-pref="brief" aria-label="아침 브리핑 시각"><option value=""${p.brief === null ? " selected" : ""}>안 받기</option>${BRIEF_HOURS.map(
        (h) => `<option value="${h}"${h === p.brief ? " selected" : ""}>${hourLabel(h)}</option>`,
      ).join("")}</select>
    </div>
    <p class="push-hint">${p.brief === null ? "매일 정한 시간에 오늘 기온·비·미세먼지를 한 줄로 알려 드려요." : "오늘 최저·최고 기온, 비, 미세먼지 예보를 보내요. 조용한 시간이어도 보내요."}</p>
    <div class="push-quiet"><span>조용한 시간</span>
      <select data-pref="from" aria-label="조용한 시간 시작">${hours(from)}</select><span aria-hidden="true">~</span>
      <select data-pref="to" aria-label="조용한 시간 끝">${hours(to)}</select>
    </div>
    <p class="push-hint">${p.quiet ? "이 시간에는 비·미세먼지 알림을 쉬어요. 특보는 보내요." : "쉬는 시간 없이 보내요."}</p>`;
}

/** 입력값을 설정으로 */
function readPushPrefs(box: Element): PushPrefs {
  const on = (k: string) => box.querySelector<HTMLInputElement>(`[data-pref="${k}"]`)!.checked;
  const hour = (k: string) => Number(box.querySelector<HTMLSelectElement>(`[data-pref="${k}"]`)!.value);
  const from = hour("from");
  const to = hour("to");
  const brief = box.querySelector<HTMLSelectElement>('[data-pref="brief"]')!.value;
  return { rain: on("rain"), warn: on("warn"), dust: on("dust"), quiet: from === to ? null : [from, to], brief: brief === "" ? null : Number(brief) };
}

/** 닫힌 앱 알림 켜기·끄기. note는 방금 누른 결과(오류 등) */
function renderPush(place: Place, gps: boolean, note = "") {
  const st = pushStatus();
  const btn = (action: string, label: string) => `<button class="push-btn" data-action="${action}">${label}</button>`;
  let body: string;
  if (st === "unsupported") body = `<p class="empty">이 브라우저는 알림을 지원하지 않아요.</p>`;
  else if (st === "install") body = `<p class="empty">홈 화면에 추가한 앱에서 비·특보 알림을 켤 수 있어요.</p>`;
  else if (st === "denied") body = `<p class="empty">알림이 꺼져 있어요. 설정 › 알림 › 날씨에서 허용해 주세요.</p>`;
  else if (st === "off")
    body = `<p class="empty">앱을 닫아 두어도 ${esc(place.name)}에 2시간 안에 비가 오거나 기상특보·미세먼지 나쁨이 나오면 알려 드려요.</p>${btn("on", "🔔 알림 켜기")}`;
  else {
    const p = pushPlace()!;
    const here = isPushPlace(place, gps);
    const base = p.gps ? "현재 위치" : p.name;
    const extras = extraPlaces(p);
    const all = pushAll();
    // 다른 저장 지역이 있을 때만 고를 수 있다. 켜 둔 채 지역을 다 지웠으면 그대로 켜진 채 보여 준다
    const allBox =
      extras.length || all
        ? `<label class="push-kind"><input type="checkbox" data-all${all ? " checked" : ""}> 저장한 지역 모두</label>
      <p class="push-hint">${
        all
          ? extras.length
            ? `${esc(extras.map((x) => x.name).join(", "))}에도 비·특보·미세먼지를 알려요. 아침 브리핑은 ${esc(base)}만 보내요.`
            : "다른 저장 지역이 생기면 함께 알려요."
          : `${esc(extras.map((x) => x.name).join(", "))}에도 비·특보·미세먼지 알림을 받아요.`
      }</p>`
        : "";
    body = `<p class="empty">${esc(base)}${all && extras.length ? ` 외 ${extras.length}곳` : ""} 기준으로 알리고 있어요.</p>
      ${allBox}
      ${renderPushPrefs(pushPrefs())}
      <div class="push-actions">${here ? "" : btn("move", `${esc(gps ? "현재 위치" : place.name)}로 바꾸기`)}${btn("off", "알림 끄기")}</div>`;
  }
  return `<section class="set-group push" aria-labelledby="set-push" aria-live="polite"><h3 id="set-push">알림</h3>${body}${
    note ? `<p class="push-note" role="status">${esc(note)}</p>` : ""
  }</section>`;
}

function renderCards(l: Layout) {
  const n = l.hidden.length;
  const total = Object.keys(CARDS).length;
  return `<section class="set-group cards" aria-labelledby="set-cards"><h3 id="set-cards">화면</h3>
    <button class="set-row" data-layout aria-haspopup="dialog"><span>카드 순서·숨기기<small>${n ? `${total}개 중 ${n}개 숨김` : `${total}개 모두 보임`}</small></span><span aria-hidden="true">›</span></button>
  </section>`;
}

export interface SettingsCtx {
  place: Place;
  gps: boolean;
  layout: () => Layout;
  onLayout: (l: Layout) => void;
}

export function openSettings(ctx: SettingsCtx) {
  const { place, gps } = ctx;
  const dialog = document.createElement("dialog");
  dialog.className = "sheet settings-sheet";
  dialog.setAttribute("aria-label", "설정");
  dialog.innerHTML = `<div class="sheet-head"><h2>설정</h2><button class="close" data-close aria-label="닫기">✕</button></div>
    ${renderPush(place, gps)}${renderCards(ctx.layout())}`;
  document.body.append(dialog);

  const redrawPush = (note = "") => (dialog.querySelector(".set-group.push")!.outerHTML = renderPush(place, gps, note));
  const lock = () =>
    dialog.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>(".set-group.push :is(input, select, button)").forEach((c) => (c.disabled = true));

  dialog.addEventListener("click", async (e) => {
    if (e.target === dialog) return dialog.close();
    const t = (e.target as HTMLElement).closest("button");
    if (!t) return;
    if (t.hasAttribute("data-close")) return dialog.close();
    if (t.hasAttribute("data-layout"))
      return openLayoutSheet(ctx.layout(), (next) => {
        ctx.onLayout(next);
        dialog.querySelector(".set-group.cards")!.outerHTML = renderCards(next);
      });
    if (!t.classList.contains("push-btn")) return;
    lock();
    let note = "";
    try {
      if (t.dataset.action === "off") await disablePush();
      else await enablePush(place, gps);
    } catch (err) {
      note = err instanceof Error ? err.message : "알림 설정에 실패했어요";
      logEvent("push_fail", { action: t.dataset.action, msg: note });
    }
    redrawPush(note);
  });

  dialog.addEventListener("change", async (e) => {
    const box = (e.target as HTMLElement).closest(".set-group.push");
    const all = (e.target as HTMLElement).matches("[data-all]");
    if (!box || !(all || (e.target as HTMLElement).matches("[data-pref]"))) return;
    const prefs = readPushPrefs(box);
    lock();
    let note = "";
    try {
      if (all) await setPushAll((e.target as HTMLInputElement).checked);
      else await setPushPrefs(prefs);
    } catch (err) {
      note = err instanceof Error ? err.message : "알림 설정에 실패했어요";
      logEvent("push_fail", { action: all ? "all" : "prefs", msg: note });
    }
    redrawPush(note);
  });

  dialog.addEventListener("close", () => dialog.remove());
  dialog.showModal();
}
