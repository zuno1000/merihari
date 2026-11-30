// merihari ─ ui-collect.js: コレクション(v0.109・F34。v0.110で画面ぜんたいの形に): アルバムジャケット(F29)とYouTubeのサムネイル(F33)を1つの入口にまとめた画面。
// 入口はcollectTile(「今日のお楽しみ」のシートのタイル)→ collectScreenだけ。この画面の上にジャケットの画面やサムネイルのシートが重なり、閉じるとここへ戻る。
// お気に入りはdata.jacket(ジャケットはアルバムのid、サムネイルはyt:<動画のid>。題名と画像の場所と切り抜きの位置だけ・同期)。画像そのものはアプリに残さない。
// ★を押して外した絵は、この画面を閉じるまで消さない(押しまちがいを戻せるように)。端末のホームに出すものの切り替えは、設定 › 端末(merihari-watch)だけに置く。
import { el, sheet, svg } from './ui.js';
import * as store from './store.js';
import * as jacket from './jacket.js';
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
  return el('button.qtile.co', { type: 'button', 'aria-label': 'コレクション(ジャケット・サムネイル・お気に入り)を開く', onclick: () => collectScreen() }, [el('span.qt-icowrap', ICON('qt-ico')), el('span.qt-v', 'コレクション'), el('span.qt-k', n ? `★${n}枚` : 'ジャケットとサムネイル')]);
}

/** お気に入りの小さい絵の場所: ジャケットは300px、サムネイルはそのまま */
const smallArt = (f) => (jacket.isYt(f.id) ? f.art : jacket.artUrl(f.art, 300));

/** 切り抜きの位置を決めるシート(v0.110・F34-4): 端末(円い画面)に出すときに、横長のサムネイルのどこを正方形に切るか。左右と上下のつまみ。onSave({ x, y })(0〜1。まん中は0.5) */
function cropSheet(f, onSave) {
  const c0 = f.crop || { x: 0.5, y: 0.5 };
  let x = c0.x, y = c0.y;
  const img = el('img', { src: f.art, alt: '', referrerpolicy: 'no-referrer' });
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

/** コレクションの画面(画面ぜんたい・ジャケットの画面と同じ作り): ジャケットを見る / サムネイルを取る / ★お気に入りの升目(絵を押すとその動画やアルバムのページへ・★で外す = 閉じるまでは残る・サムネイルは切り抜く位置) */
export function collectScreen() {
  let close = () => {};
  const gone = new Set(); // ★を押して外したもの(この画面を閉じるときに、はじめてお気に入りから外す)
  const body = el('div.co-body');
  const commit = () => {
    if (!gone.size) return;
    const map = F(), now = store.nowISO();
    for (const id of gone) if (map[id] && !map[id].deletedAt) map[id] = { ...map[id], updatedAt: now, deletedAt: now };
    gone.clear();
    store.save(); autoSync();
  };
  const draw = () => {
    const favs = jacket.favList(F(), 'all');
    const setCrop = (f, c) => { const map = F(); if (!map[f.id]) return; map[f.id] = { ...map[f.id], crop: c, updatedAt: store.nowISO() }; store.save(); autoSync(); draw(); };
    const cell = (f) => {
      const off = gone.has(f.id), yt = jacket.isYt(f.id);
      return el('div.co-cell', { class: `co-cell${off ? ' off' : ''}` }, [
        el('button.co-img', { type: 'button', 'aria-label': yt ? 'この動画をYouTubeで開く' : `${f.name}をApple Musicで開く`, disabled: !f.url, onclick: () => { if (f.url) window.open(f.url, '_blank', 'noopener'); } }, el('img', { src: smallArt(f) || '', alt: yt ? 'YouTubeのサムネイル' : f.name, loading: 'lazy', referrerpolicy: 'no-referrer', style: yt && f.crop ? { objectPosition: `${Math.round(f.crop.x * 100)}% ${Math.round(f.crop.y * 100)}%` } : {} })),
        yt && !off ? el('button.co-btn.l', { type: 'button', 'aria-label': '切り抜く位置を決める', onclick: () => cropSheet(f, (c) => setCrop(f, c)) }, CROP()) : null,
        el('button.co-btn.r', { type: 'button', 'aria-pressed': off ? 'false' : 'true', 'aria-label': off ? 'お気に入りに戻す' : 'お気に入りから外す(この画面を閉じるまでは残ります)', onclick: () => { if (off) gone.delete(f.id); else gone.add(f.id); draw(); } }, off ? '☆' : '★'),
      ].filter(Boolean));
    };
    body.replaceChildren(...[
      el('div.co-open', [
        jacketOn() ? el('button.jk-top.txt.co-go', { type: 'button', onclick: () => jacketScreen({ onClose: draw }) }, 'ジャケットを見る') : null,
        thumbOn() ? el('button.jk-top.txt.co-go', { type: 'button', onclick: () => thumbSheet({ onClose: draw }) }, 'サムネイルを取る') : null,
      ].filter(Boolean)),
      el('h3.co-h', `★お気に入り(${favs.length - gone.size}枚)`),
      favs.length ? el('div.co-grid', favs.map(cell)) : el('p.co-note', 'ジャケットの画面の「お気に入りに」か、サムネイルの画面の★で、ここに集まります。'),
      gone.size ? el('p.co-note', `☆にした${gone.size}枚は、この画面を閉じるとお気に入りから外れます。もう一度押すと戻せます。`) : null,
    ].filter(Boolean));
  };
  const head = el('div.jk-head', [el('button.jk-top.txt', { type: 'button', onclick: () => close() }, '‹閉じる'), el('b.jk-name', 'コレクション')]);
  close = sheet((c) => { close = c; draw(); return [head, body]; }, commit, { cls: 'jk-page', full: true });
}
