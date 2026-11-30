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
  const input = el('input.text', { type: 'url', inputmode: 'url', placeholder: 'YouTubeのURLか、探す言葉', autocomplete: 'off', autocapitalize: 'off', spellcheck: false, enterkeyhint: 'search', 'aria-label': 'YouTubeの動画のURLか、探す言葉' });
  input.type = 'text'; input.removeAttribute('inputmode');
  const titles = new Map(); // 検索で分かった題名(動画のid → 題名)。お気に入りの名前に使う
  const keyNow = () => thumb.cleanKey(store.state.local.ytKey);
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
      const rec = jacket.favRecord({ id, name: titles.get(cur.id) || 'YouTube', art: cur.url }, now); if (!rec) return;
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
    if (!id) { status.textContent = keyNow() ? '「探す」を押すと、この言葉で動画を探します。' : 'YouTubeの動画のURLではないようです。言葉で探すには、下の「検索の鍵」を入れてください。'; return; }
    results.hidden = true;
    status.textContent = '読み込み中…';
    for (const s of thumb.SIZES) {
      const url = thumb.thumbUrl(id, s.key), r = await probe(url);
      if (my !== token) return; // 待つ間に別のURLに替わった
      if (r && !thumb.isPlaceholder(r.w, r.h)) { show({ id, url, w: r.w, h: r.h }); status.textContent = `${r.w} × ${r.h}`; return; }
    }
    status.textContent = 'サムネイルを取れませんでした(動画が無いか、通信できません)。';
  };
  input.addEventListener('input', load);
  // v0.112・F33-4: 言葉で探す(YouTube Data API。鍵が要る)。結果の絵を押すと、その動画のいちばん大きいサムネイルを出す
  const results = el('div.th-results', { hidden: true });
  let seq = 0;
  const pick = (r) => { titles.set(r.id, r.title); input.value = `https://youtu.be/${r.id}`; load(); };
  const search = async () => {
    const q = input.value.trim(), key = keyNow(), url = thumb.searchUrl(q, key);
    if (thumb.videoId(q)) { load(); return; }
    if (!q) return;
    if (!url) { status.textContent = '言葉で探すには、下の「検索の鍵」を入れてください。'; keyBox.open = true; return; }
    const my = ++seq;
    show(null); status.textContent = '探しています…';
    try {
      const r = await fetch(url, { referrerPolicy: 'strict-origin-when-cross-origin' });
      const j = await r.json().catch(() => null);
      if (my !== seq) return;
      if (!r.ok) { status.textContent = thumb.searchError(r.status, j); return; }
      const list = thumb.parseSearch(j);
      results.replaceChildren(...list.map((x) => el('button.th-res', { type: 'button', 'aria-label': `${x.title}(${x.channel})のサムネイルを出す`, onclick: () => pick(x) }, [el('img', { src: thumb.thumbUrl(x.id, 'hqdefault'), alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }), el('span.th-rt', x.title), el('span.th-rc', x.channel)])));
      results.hidden = !list.length;
      status.textContent = list.length ? '絵を押すと、いちばん大きいサムネイルを出します。' : '見つかりませんでした。';
    } catch { if (my === seq) status.textContent = '検索できませんでした(通信できません)。'; }
  };
  input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && !ev.isComposing && ev.keyCode !== 229) { ev.preventDefault(); search(); } });
  const keyIn = el('input.text', { type: 'text', value: keyNow(), placeholder: 'AIza…', autocomplete: 'off', autocapitalize: 'off', spellcheck: false, 'aria-label': 'YouTube Data APIの鍵' });
  const keyState = el('span.muted.small', keyNow() ? '鍵を覚えています(この端末だけ)' : 'まだ入れていません');
  const saveKey = () => { const k = thumb.cleanKey(keyIn.value); if (keyIn.value.trim() && !k) { toast('鍵の形が違うようです'); return; } store.state.local.ytKey = k || ''; store.saveLocal(); keyState.textContent = k ? '鍵を覚えています(この端末だけ)' : 'まだ入れていません'; toast(k ? '鍵を覚えました' : '鍵を消しました'); load(); };
  const keyBox = el('details.th-key', [
    el('summary', '検索の鍵'),
    el('p.muted.small', 'YouTubeを言葉で探すには、Googleの鍵(APIキー)が要ります。無料で、1日に100回ほど探せます。作り方: Google Cloudのコンソールで、メリハリと同じプロジェクトをえらぶ →「APIとサービス」→「ライブラリ」でYouTube Data API v3を有効にする →「認証情報」→「認証情報を作成」→「APIキー」。できた鍵の「APIの制限」をYouTube Data API v3だけに、「アプリケーションの制限」をウェブサイト(https://zuno1000.github.io/*)にしておくと安心です。'),
    el('div.row', [keyIn, el('button.btn.sm', { type: 'button', onclick: saveKey }, '覚える')]),
    keyState,
    el('p.muted.small', '鍵はこの端末にだけ置きます(同期しません)。探すときは、打った言葉と鍵がGoogleに送られます。'),
  ]);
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
    el('div.row', [input, el('button.btn.sm', { type: 'button', onclick: paste }, '貼り付け'), el('button.btn.sm.primary', { type: 'button', onclick: search }, '探す')]),
    results, img, status,
    el('div.row', [favBtn, openBtn, saveBtn]),
    el('p.muted.small', '画像はYouTubeの公開の置き場(i.ytimg.com)から取ります。鍵や登録は要りません。iPhoneでは「保存」→ 共有の画面の「画像を保存」。サムネイルの権利は動画の持ち主にあります。'),
    keyBox,
  ], onClose);
}
