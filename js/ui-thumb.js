// merihari ─ ui-thumb.js: YouTube の サムネイル(v0.107・F33・FEATURES.THUMB)の 画面。URL の 読み取りは thumb.js(純関数)。
// 入口は thumbTile(「作業のおとも」の シートの タイル)→ thumbSheet だけ。画像は i.ytimg.com から 見るたびに 取り、端末にも Drive にも 置かない。記録・タスクには 触らない。
import { el, sheet, toast, svg } from './ui.js';
import * as store from './store.js';
import * as thumb from './thumb.js';
import { FEATURES } from './features.js';
import { platformOf } from './bgm.js';

export const thumbOn = () => FEATURES.THUMB && !!store.state.data.meta.setupAt;
const ICON = (cls) => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', class: cls }, [svg('rect', { x: 3, y: 5, width: 18, height: 14, rx: 3 }), svg('path', { d: 'M10 9.5v5l4.5-2.5z' })]);

/** 「作業のおとも」の シートの タイル。使わなければ null */
export function thumbTile() {
  if (!thumbOn()) return null;
  return el('button.qtile.th', { type: 'button', 'aria-label': 'YouTube の サムネイルを 取る', onclick: () => thumbSheet() }, [el('span.qt-icowrap', ICON('qt-ico')), el('span.qt-v', 'サムネイル'), el('span.qt-k', 'YouTube')]);
}

/** 動画の URL を 貼る → いちばん 大きい サムネイル(1280×720 → 640×480 → 480×360 の 順に ある もの)→ 保存 / 開く */
export function thumbSheet() {
  let cur = null, token = 0; // cur = { id, url, w, h }
  const input = el('input.text', { type: 'url', inputmode: 'url', placeholder: 'YouTube の URL', autocomplete: 'off', autocapitalize: 'off', spellcheck: false, 'aria-label': 'YouTube の 動画の URL' });
  const img = el('img.th-img', { alt: '', hidden: true, referrerpolicy: 'no-referrer' });
  const status = el('p.muted.small.th-status', '動画の URL を 貼ると、いちばん 大きい サムネイルを 出します。');
  const saveLabel = el('span', '保存');
  const saveBtn = el('button.btn.primary.grow', { type: 'button', disabled: true }, saveLabel);
  const openBtn = el('button.btn', { type: 'button', disabled: true }, '開く');
  const show = (c) => { cur = c; img.hidden = !c; if (c) img.src = c.url; saveBtn.disabled = !c; openBtn.disabled = !c; saveLabel.textContent = '保存'; };
  const probe = (url) => new Promise((resolve) => { const im = new Image(); im.referrerPolicy = 'no-referrer'; im.onload = () => resolve({ w: im.naturalWidth, h: im.naturalHeight }); im.onerror = () => resolve(null); im.src = url; });
  const load = async () => {
    const my = ++token, raw = input.value.trim(), id = thumb.videoId(raw);
    show(null);
    if (!raw) { status.textContent = '動画の URL を 貼ると、いちばん 大きい サムネイルを 出します。'; return; }
    if (!id) { status.textContent = 'YouTube の 動画の URL では ないようです。'; return; }
    status.textContent = '読み込み中…';
    for (const s of thumb.SIZES) {
      const url = thumb.thumbUrl(id, s.key), r = await probe(url);
      if (my !== token) return; // 待つ間に 別の URL に 替わった
      if (r && !thumb.isPlaceholder(r.w, r.h)) { show({ id, url, w: r.w, h: r.h }); status.textContent = `${r.w} × ${r.h}`; return; }
    }
    status.textContent = 'サムネイルを 取れませんでした(動画が 無いか、通信できません)。';
  };
  input.addEventListener('input', load);
  const paste = async () => { try { const t = await navigator.clipboard.readText(); if (t) { input.value = t.trim(); load(); } } catch { toast('貼り付けられませんでした。欄に じかに 貼ってください'); input.focus(); } };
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
      } catch { if (cur === c) { saveLabel.textContent = '保存'; toast('画像を 取れませんでした'); } return; }
      finally { saveBtn.disabled = !cur; }
    }
    const file = new File([blob], thumb.fileName(c.id, c.w, c.h), { type: blob.type || 'image/jpeg' });
    const plat = platformOf(navigator.userAgent, navigator.maxTouchPoints || 0, navigator.platform || '');
    if (plat !== 'other' && navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file] }); saveLabel.textContent = '保存'; }
      catch (e) { saveLabel.textContent = e && e.name === 'AbortError' ? '保存' : 'もう一度 押して 保存'; } // 読み込みを 待つ間に タップの効き目が 切れると 共有の画面を 開けない → 2 度目は すぐ開く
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
    el('div.row', [openBtn, saveBtn]),
    el('p.muted.small', '画像は YouTube の 公開の 置き場(i.ytimg.com)から 取ります。鍵や 登録は 要りません。iPhone では「保存」→ 共有の画面の「画像を保存」。サムネイルの 権利は 動画の 持ち主に あります。'),
  ]);
}
