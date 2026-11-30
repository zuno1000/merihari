// merihari ─ ui-thumb.js: YouTubeのサムネイル(v0.107・F33・FEATURES.THUMB)の画面。URLの読み取りはthumb.js(純関数)。
// 入口はthumbTile(「作業のおとも」のシートのタイル)→ thumbSheetだけ。画像はi.ytimg.comから見るたびに取り、端末にもDriveにも置かない。記録・タスクには触らない。
import { el, sheet, toast, svg } from './ui.js';
import * as store from './store.js';
import * as thumb from './thumb.js';
import { FEATURES } from './features.js';
import { platformOf } from './bgm.js';
import * as jacket from './jacket.js';
import { autoSync } from './sync.js';

export const thumbOn = () => FEATURES.THUMB && !!store.state.data.meta.setupAt;
const ICON = (cls) => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', class: cls }, [svg('rect', { x: 3, y: 5, width: 18, height: 14, rx: 3 }), svg('path', { d: 'M10 9.5v5l4.5-2.5z' })]);

/** 「作業のおとも」のシートのタイル。使わなければnull */
export function thumbTile() {
  if (!thumbOn()) return null;
  return el('button.qtile.th', { type: 'button', 'aria-label': 'YouTubeのサムネイルを取る', onclick: () => thumbSheet() }, [el('span.qt-icowrap', ICON('qt-ico')), el('span.qt-v', 'サムネイル'), el('span.qt-k', 'YouTube')]);
}

/** 動画のURLを貼る → いちばん大きいサムネイル(1280×720 → 640×480 → 480×360の順にあるもの)→ 保存 / 開く */
export function thumbSheet({ onClose = null } = {}) { // onClose(v0.110): 閉じたあとに呼ぶ(コレクションの画面へ戻る)
  let cur = null, token = 0; // cur = { id, url, w, h }
  const input = el('input.text', { type: 'url', inputmode: 'url', placeholder: 'YouTubeのURL', autocomplete: 'off', autocapitalize: 'off', spellcheck: false, 'aria-label': 'YouTubeの動画のURL' });
  const img = el('img.th-img', { alt: '', hidden: true, referrerpolicy: 'no-referrer' });
  const status = el('p.muted.small.th-status', '動画のURLを貼ると、いちばん大きいサムネイルを出します。');
  const saveLabel = el('span', '保存');
  const saveBtn = el('button.btn.primary.grow', { type: 'button', disabled: true }, saveLabel);
  const openBtn = el('button.btn', { type: 'button', disabled: true }, '開く');
  // v0.109・F34: ★お気に入り(コレクションと、端末に出す絵のもと)。残すのは動画のidと画像の場所だけ
  const F = () => store.state.data.jacket || (store.state.data.jacket = {});
  const favBtn = el('button.btn', { type: 'button', disabled: true, 'aria-pressed': 'false' }, '☆');
  const paintFav = () => { const on = !!cur && jacket.isFav(F(), `yt:${cur.id}`); favBtn.disabled = !cur; favBtn.textContent = on ? '★' : '☆'; favBtn.setAttribute('aria-pressed', on ? 'true' : 'false'); favBtn.setAttribute('aria-label', on ? 'お気に入りから外す' : 'お気に入りに入れる'); };
  favBtn.addEventListener('click', () => {
    if (!cur) return;
    const map = F(), id = `yt:${cur.id}`, now = store.nowISO();
    if (jacket.isFav(map, id)) map[id] = { ...map[id], updatedAt: now, deletedAt: now };
    else {
      if (jacket.favList(map, 'all').length >= jacket.FAV_MAX) { toast(`お気に入りは${jacket.FAV_MAX}枚までです`); return; }
      const rec = jacket.favRecord({ id, name: 'YouTube', art: cur.url }, now); if (!rec) return;
      map[id] = rec;
    }
    store.save(); autoSync(); paintFav();
  });
  const show = (c) => { cur = c; img.hidden = !c; if (c) img.src = c.url; saveBtn.disabled = !c; openBtn.disabled = !c; saveLabel.textContent = '保存'; paintFav(); };
  const probe = (url) => new Promise((resolve) => { const im = new Image(); im.referrerPolicy = 'no-referrer'; im.onload = () => resolve({ w: im.naturalWidth, h: im.naturalHeight }); im.onerror = () => resolve(null); im.src = url; });
  const load = async () => {
    const my = ++token, raw = input.value.trim(), id = thumb.videoId(raw);
    show(null);
    if (!raw) { status.textContent = '動画のURLを貼ると、いちばん大きいサムネイルを出します。'; return; }
    if (!id) { status.textContent = 'YouTubeの動画のURLではないようです。'; return; }
    status.textContent = '読み込み中…';
    for (const s of thumb.SIZES) {
      const url = thumb.thumbUrl(id, s.key), r = await probe(url);
      if (my !== token) return; // 待つ間に別のURLに替わった
      if (r && !thumb.isPlaceholder(r.w, r.h)) { show({ id, url, w: r.w, h: r.h }); status.textContent = `${r.w} × ${r.h}`; return; }
    }
    status.textContent = 'サムネイルを取れませんでした(動画が無いか、通信できません)。';
  };
  input.addEventListener('input', load);
  const paste = async () => { try { const t = await navigator.clipboard.readText(); if (t) { input.value = t.trim(); load(); } } catch { toast('貼り付けられませんでした。欄にじかに貼ってください'); input.focus(); } };
  let blob = null, blobFor = null;
  saveBtn.addEventListener('click', async () => {
    const c = cur; if (!c) return;
    if (!(blob && blobFor === c.url)) {
      saveBtn.disabled = true; saveLabel.textContent = '読み込み中…';
      try {
        const r = await fetch(c.url, { referrerPolicy: 'no-referrer' });
        if (!r.ok) throw new Error(String(r.status));
        const b = await r.blob();
        if (cur !== c) return;
        blob = b; blobFor = c.url;
      } catch { if (cur === c) { saveLabel.textContent = '保存'; toast('画像を取れませんでした'); } return; }
      finally { saveBtn.disabled = !cur; }
    }
    const file = new File([blob], thumb.fileName(c.id, c.w, c.h), { type: blob.type || 'image/jpeg' });
    const plat = platformOf(navigator.userAgent, navigator.maxTouchPoints || 0, navigator.platform || '');
    if (plat !== 'other' && navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file] }); saveLabel.textContent = '保存'; }
      catch (e) { saveLabel.textContent = e && e.name === 'AbortError' ? '保存' : 'もう一度押して保存'; } // 読み込みを待つ間にタップの効き目が切れると共有の画面を開けない → 2度目はすぐ開く
      return;
    }
    const u = URL.createObjectURL(blob), a = el('a', { href: u, download: file.name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 10000);
    saveLabel.textContent = '保存';
  });
  openBtn.addEventListener('click', () => { if (cur) window.open(cur.url, '_blank', 'noopener'); });
  sheet((close) => [
    el('div.row', [el('h2.grow', 'サムネイル'), el('button.btn.sm.ghost', { type: 'button', onclick: close }, '閉じる')]),
    el('div.row', [input, el('button.btn.sm', { type: 'button', onclick: paste }, '貼り付け')]),
    img, status,
    el('div.row', [favBtn, openBtn, saveBtn]),
    el('p.muted.small', '画像はYouTubeの公開の置き場(i.ytimg.com)から取ります。鍵や登録は要りません。iPhoneでは「保存」→ 共有の画面の「画像を保存」。サムネイルの権利は動画の持ち主にあります。'),
  ], onClose);
}
