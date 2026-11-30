// merihari ─ ui-collect.js: コレクション(v0.109・F34。v0.110で画面ぜんたいの形に。v0.114でスマホの写真も): アルバムジャケット(F29)・YouTubeのサムネイル(F33)・自分の写真を1つにまとめた画面。
// 入口はcollectTile(「今日のお楽しみ」のシートのタイル)→ collectScreenだけ。この画面の上にジャケットの画面やサムネイルのシートが重なり、閉じるとここへ戻る。
// お気に入りはdata.jacket(ジャケットはアルバムのid、サムネイルはyt:<動画のid>、写真はph:<id>。題名と画像の場所と切り抜きの位置だけ・同期)。
// ジャケットとサムネイルの画像はアプリに残さない。写真の画像だけは、足した端末のIndexedDB(photos.js・idはco:<お気に入りのid>・同期しない)に置く。ほかの端末では絵が出ない。
// ★を押して外した絵は、この画面を閉じるまで消さない(押しまちがいを戻せるように)。端末のホームに出すものの切り替えは、設定 › 端末(merihari-watch)だけに置く。
import { el, sheet, svg, toast } from './ui.js';
import * as store from './store.js';
import * as jacket from './jacket.js';
import * as photos from './photos.js';
import { FEATURES } from './features.js';
import { autoSync } from './sync.js';
import { jacketOn, jacketScreen } from './ui-jacket.js';
import { thumbOn, thumbSheet } from './ui-thumb.js';

const F = () => store.state.data.jacket || (store.state.data.jacket = {});
const ICON = (cls) => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', class: cls }, [svg('rect', { x: 3, y: 3, width: 8, height: 8, rx: 2 }), svg('rect', { x: 13, y: 3, width: 8, height: 8, rx: 2 }), svg('rect', { x: 3, y: 13, width: 8, height: 8, rx: 2 }), svg('path', { d: 'M17 13.5l1.1 2.3 2.4.3-1.8 1.7.5 2.5-2.2-1.2-2.2 1.2.5-2.5-1.8-1.7 2.4-.3z' })]);
const CROP = () => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', class: 'co-ico' }, [svg('path', { d: 'M6 2v16h16M2 6h16v16' })]);
export const collectOn = () => !!store.state.data.meta.setupAt && ((FEATURES.JACKET && jacketOn()) || (FEATURES.THUMB && thumbOn()));

/** 「今日のお楽しみ」のシートのタイル。ジャケットもサムネイルも使っていなければnull */
export function collectTile() {
  if (!collectOn()) return null;
  const n = jacket.favList(F(), 'all').length;
  return el('button.qtile.co', { type: 'button', 'aria-label': 'コレクション(ジャケット・サムネイル・写真・お気に入り)を開く', onclick: () => collectScreen() }, [el('span.qt-icowrap', ICON('qt-ico')), el('span.qt-v', 'コレクション'), el('span.qt-k', n ? `★${n}枚` : 'ジャケットとサムネイル')]);
}

/** 写真の画像の置き場所の鍵(端末のIndexedDB) */
export const photoKey = (id) => `co:${id}`;
const urls = new Map(); // 写真のお気に入りのid → 画像のURL(この端末に無ければnull)
const photoUrl = async (id) => { if (!urls.has(id)) { const b = await photos.getPhoto(photoKey(id)); urls.set(id, b ? URL.createObjectURL(b) : null); } return urls.get(id); };
/** お気に入りの小さい絵の場所: ジャケットは300px、サムネイルはそのまま。写真はあとから入れる(null) */
const smallArt = (f) => (jacket.isPhoto(f.id) ? null : jacket.isYt(f.id) ? f.art : jacket.artUrl(f.art, 300));

/** 切り抜きの位置を決めるシート(v0.110・F34-4): 端末(円い画面)に出すときに、絵のどこを正方形に切るか。左右と上下のつまみ。onSave({ x, y })(0〜1。まん中は0.5) */
function cropSheet(src, f, onSave) {
  const c0 = f.crop || { x: 0.5, y: 0.5 };
  let x = c0.x, y = c0.y;
  const img = el('img', { src, alt: '', referrerpolicy: 'no-referrer' });
  const paint = () => { img.style.objectPosition = `${Math.round(x * 100)}% ${Math.round(y * 100)}%`; };
  const slider = (label, get, set) => el('label.co-sl', [el('span', label), el('input', { type: 'range', min: 0, max: 100, step: 1, value: Math.round(get() * 100), 'aria-label': label, oninput: (e) => { set(+e.target.value / 100); paint(); } })]);
  paint();
  sheet((close) => [
    el('div.row', [el('h2.grow', '切り抜く位置'), el('button.btn.sm.ghost', { type: 'button', onclick: close }, '閉じる')]),
    el('p.muted.small', '端末の円い画面に出すとき、絵のどこを切り抜くかを決めます。円の中が端末に出ます。'),
    el('div.co-crop', [img, el('i', { 'aria-hidden': 'true' })]),
    slider('左右', () => x, (v) => { x = v; }),
    slider('上下', () => y, (v) => { y = v; }),
    el('div.row', [
      el('button.btn', { type: 'button', onclick: () => { close(); onSave({ x: 0.5, y: 0.5 }); } }, 'まん中に戻す'),
      el('button.btn.primary.grow', { type: 'button', onclick: () => { close(); onSave({ x, y }); } }, 'この位置にする'),
    ]),
  ]);
}

/** コレクションの画面(画面ぜんたい・ジャケットの画面と同じ作り): ジャケット / サムネイル / 写真を足す / ★お気に入りの升目(絵を押すと動画やアルバムのページ・写真はその絵・★で外す = 閉じるまでは残る・切り抜く位置) */
export function collectScreen() {
  let close = () => {};
  const gone = new Set(); // ★を押して外したもの(この画面を閉じるときに、はじめてお気に入りから外す)
  const body = el('div.co-body');
  const commit = () => {
    if (!gone.size) return;
    const map = F(), now = store.nowISO();
    for (const id of gone) {
      if (map[id] && !map[id].deletedAt) map[id] = { ...map[id], updatedAt: now, deletedAt: now };
      if (jacket.isPhoto(id)) { photos.delPhoto(photoKey(id)); const u = urls.get(id); if (u) URL.revokeObjectURL(u); urls.delete(id); }
    }
    gone.clear();
    store.save(); autoSync();
  };
  /** スマホの写真を足す(v0.114・F34-5): 長い辺を1600pxに縮めてこの端末に置き、題名だけをお気に入りに入れる */
  const addPhotos = async (files) => {
    let n = 0;
    for (const file of files) {
      const map = F();
      if (jacket.favList(map, 'all').length >= jacket.FAV_MAX) { toast(`お気に入りは${jacket.FAV_MAX}枚までです`); break; }
      try {
        const blob = await photos.shrink(file, 1600, 0.9), id = `ph:${store.uid()}`, now = store.nowISO();
        const rec = jacket.favRecord({ id, name: String(file.name || '').replace(/\.[A-Za-z0-9]+$/, '').slice(0, 60) || '写真' }, now);
        if (!rec) continue;
        await photos.putPhoto(photoKey(id), blob);
        map[id] = rec; n++;
      } catch (e) { toast(`足せませんでした: ${e && e.message ? e.message : e}`); }
    }
    if (n) { store.save(); autoSync(); toast(`写真を${n}枚足しました`); draw(); }
  };
  const file = el('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: (e) => { const fs = [...(e.target.files || [])]; e.target.value = ''; if (fs.length) addPhotos(fs); } });
  const draw = () => {
    const favs = jacket.favList(F(), 'all');
    const setCrop = (f, c) => { const map = F(); if (!map[f.id]) return; map[f.id] = { ...map[f.id], crop: c, updatedAt: store.nowISO() }; store.save(); autoSync(); draw(); };
    const cell = (f) => {
      const off = gone.has(f.id), yt = jacket.isYt(f.id), ph = jacket.isPhoto(f.id);
      const img = el('img', { src: smallArt(f) || '', alt: yt ? 'YouTubeのサムネイル' : f.name, loading: 'lazy', referrerpolicy: 'no-referrer', style: (yt || ph) && f.crop ? { objectPosition: `${Math.round(f.crop.x * 100)}% ${Math.round(f.crop.y * 100)}%` } : {} });
      const open = el('button.co-img', { type: 'button', 'aria-label': ph ? `${f.name}を開く` : yt ? 'この動画をYouTubeで開く' : `${f.name}をApple Musicで開く`, disabled: !ph && !f.url, onclick: async () => { const u = ph ? await photoUrl(f.id) : f.url; if (u) window.open(u, '_blank', 'noopener'); } }, img);
      const crop = (yt || ph) && !off ? el('button.co-btn.l', { type: 'button', 'aria-label': '切り抜く位置を決める', onclick: async () => { const u = ph ? await photoUrl(f.id) : f.art; if (u) cropSheet(u, f, (c) => setCrop(f, c)); } }, CROP()) : null;
      const node = el('div.co-cell', { class: `co-cell${off ? ' off' : ''}` }, [
        open, crop,
        el('button.co-btn.r', { type: 'button', 'aria-pressed': off ? 'false' : 'true', 'aria-label': off ? 'お気に入りに戻す' : 'お気に入りから外す(この画面を閉じるまでは残ります)', onclick: () => { if (off) gone.delete(f.id); else gone.add(f.id); draw(); } }, off ? '☆' : '★'),
      ].filter(Boolean));
      if (ph) photoUrl(f.id).then((u) => { if (u) img.src = u; else if (node.isConnected) { open.disabled = true; if (crop) crop.hidden = true; open.replaceChildren(el('span.co-none', 'この端末には絵がありません')); } }).catch(() => {});
      return node;
    };
    body.replaceChildren(...[
      el('div.co-open', [
        jacketOn() ? el('button.jk-top.txt.co-go', { type: 'button', onclick: () => jacketScreen({ onClose: draw }) }, 'ジャケット') : null,
        thumbOn() ? el('button.jk-top.txt.co-go', { type: 'button', onclick: () => thumbSheet({ onClose: draw }) }, 'サムネイル') : null,
        el('button.jk-top.txt.co-go', { type: 'button', onclick: () => file.click() }, '写真を足す'),
        file,
      ].filter(Boolean)),
      el('h3.co-h', `★お気に入り(${favs.length - gone.size}枚)`),
      favs.length ? el('div.co-grid', favs.map(cell)) : el('p.co-note', 'ジャケットの画面の「お気に入りに」、サムネイルの画面の☆、「写真を足す」で、ここに集まります。'),
      gone.size ? el('p.co-note', `☆にした${gone.size}枚は、この画面を閉じるとお気に入りから外れます。もう一度押すと戻せます。`) : null,
    ].filter(Boolean));
  };
  const head = el('div.jk-head.co-head', [el('button.jk-top.txt', { type: 'button', onclick: () => close() }, '‹閉じる'), el('b.jk-name', 'コレクション')]);
  close = sheet((c) => { close = c; draw(); return [head, body]; }, commit, { cls: 'jk-page', full: true });
}
