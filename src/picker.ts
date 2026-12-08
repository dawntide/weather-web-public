// 위치 선택 시트: 현재 위치 / 저장한 지역 / 지명 검색 후 추가.
import { esc, eul } from "./html";
import { searchPlaces, type Place, type SearchResult, type Selection } from "./places";

const TRASH = `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

export interface PickerState {
  places: Place[];
  selection: Selection;
}

/** 시트를 열고, 사용자가 바꾼 목록·선택을 onChange로 돌려준다. onChange가 정리한 상태를 시트도 따른다.
 *  onCompare가 있으면 "두 곳 비교" 버튼을 보여준다. */
export function openPicker(state: PickerState, onChange: (next: PickerState) => PickerState, onCompare?: () => void) {
  let { places, selection } = state;
  let results: SearchResult[] = [];
  let status = "";
  /** 방금 지운 지역. 되돌리기용 */
  let undo: { place: Place; index: number; selection: Selection } | null = null;

  const dialog = document.createElement("dialog");
  dialog.className = "sheet";
  dialog.setAttribute("aria-label", "위치 선택");
  document.body.append(dialog);

  const commit = (next: Selection) => {
    selection = next;
    onChange({ places, selection });
    dialog.close();
  };

  const render = () => {
    const item = (i: number, p: Place) => `<li>
      <button class="pick${selection === i ? " on" : ""}" data-pick="${i}">${esc(p.name)}</button>
      <button class="del" data-del="${i}" aria-label="${esc(p.name)} 삭제">${TRASH}</button>
    </li>`;
    dialog.innerHTML = `
      <div class="sheet-head"><h2>위치</h2><button class="close" data-close aria-label="닫기">✕</button></div>
      ${onCompare ? `<button class="compare" data-compare><span aria-hidden="true">⇄</span> 두 곳 비교</button>` : ""}
      <ul class="places">
        <li><button class="pick${selection === "gps" ? " on" : ""}" data-gps><span aria-hidden="true">📍</span> 현재 위치</button></li>
        ${places.map((p, i) => item(i, p)).join("")}
      </ul>
      ${undo ? `<p class="undo" role="status">${esc(eul(undo.place.name))} 지웠어요<button data-undo>되돌리기</button></p>` : ""}
      ${places.length ? `<p class="muted swipe-hint">날씨 화면을 좌우로 밀어도 위치가 바뀌어요.</p>` : ""}
      <form class="search" role="search">
        <input name="q" type="search" placeholder="지역 검색 (예: 해운대구, 대전 둔산동)" autocomplete="off" enterkeyhint="search" />
        <button type="submit">검색</button>
      </form>
      ${status ? `<p class="muted" role="status">${esc(status)}</p>` : ""}
      <ul class="results">${results
        .map((r, i) => `<li><button data-add="${i}">${esc(r.name)}<span>${esc(r.detail)}</span></button></li>`)
        .join("")}</ul>`;
  };

  dialog.addEventListener("click", (e) => {
    const t = (e.target as HTMLElement).closest("button");
    // 시트 바깥(백드롭) 클릭은 닫기
    if (e.target === dialog) return dialog.close();
    if (!t) return;
    if (t.hasAttribute("data-close")) return dialog.close();
    if (t.hasAttribute("data-gps")) return commit("gps");
    if (t.hasAttribute("data-compare")) {
      dialog.close();
      return onCompare?.();
    }
    if (t.dataset.pick) return commit(Number(t.dataset.pick));
    if (t.hasAttribute("data-undo") && undo) {
      places = [...places.slice(0, undo.index), undo.place, ...places.slice(undo.index)];
      selection = undo.selection;
      undo = null;
      ({ places, selection } = onChange({ places, selection }));
      return render();
    }
    if (t.dataset.del) {
      const i = Number(t.dataset.del);
      undo = { place: places[i], index: i, selection };
      places = places.filter((_, j) => j !== i);
      if (typeof selection === "number") selection = selection === i ? 0 : selection > i ? selection - 1 : selection;
      ({ places, selection } = onChange({ places, selection }));
      return render();
    }
    if (t.dataset.add) {
      const r = results[Number(t.dataset.add)];
      const found = places.findIndex((p) => p.lat.toFixed(2) === r.lat.toFixed(2) && p.lon.toFixed(2) === r.lon.toFixed(2));
      if (found >= 0) return commit(found);
      places = [...places, { name: r.name, lat: r.lat, lon: r.lon }];
      return commit(places.length - 1);
    }
  });

  dialog.addEventListener("submit", async (e) => {
    e.preventDefault();
    const q = new FormData(e.target as HTMLFormElement).get("q")?.toString().trim();
    if (!q) return;
    status = "검색 중…";
    results = [];
    render();
    try {
      results = await searchPlaces(q);
      // OSM에는 국내 건물 번지가 드물다. 번지를 넣었는데 못 찾으면 도로·동네 위치로 보여준다는 걸 알린다.
      const wantsNumber = /\d+(-\d+)?$/.test(q);
      status = !results.length
        ? "검색 결과가 없어요"
        : wantsNumber && !results.some((r) => r.exact)
          ? "번지까지는 찾지 못해 도로·동네 위치로 보여드려요. 날씨는 같은 동네 기준이라 차이가 없어요."
          : "";
    } catch {
      status = "검색하지 못했어요. 잠시 후 다시 해 주세요.";
    }
    render();
    dialog.querySelector<HTMLInputElement>("input[name=q]")!.value = q;
  });

  dialog.addEventListener("close", () => dialog.remove());
  render();
  dialog.showModal();
}
