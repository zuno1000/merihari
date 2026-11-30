// merihari ─ ui-collect.js: コレクション(v0.109・F34): アルバムジャケット(F29)・YouTubeのサムネイル(F33)・端末の絵(F31-7)を1つの入口にまとめたシート。
// 入口はcollectTile(「今日のお楽しみ」のシートのタイル)→ collectSheetだけ。中身は、ジャケットを見る / サムネイルを取る / ★お気に入り(両方)/ 端末に出す絵。
// お気に入りはdata.jacket(ジャケットはアルバムのid、サムネイルはyt:<動画のid>。題名と画像の場所だけ・同期)。画像そのものはアプリに残さない。
import { el, sheet, toast, svg } from './ui.js';
import * as store from './store.js';
import * as jacket from './jacket.js';
import { FEATURES } from './features.js';
import { autoSync } from './sync.js';
import { jacketOn, jacketScreen } from './ui-jacket.js';
import { thumbOn, thumbSheet } from './ui-thumb.js';
import { watchPicsBox } from './ui-watch.js';

const F = () => store.state.data.jacket || (store.state.data.jacket = {});
const ICON = (cls) => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', class: cls }, [svg('rect', { x: 3, y: 3, width: 8, height: 8, rx: 2 }), svg('rect', { x: 13, y: 3, width: 8, height: 8, rx: 2 }), svg('rect', { x: 3, y: 13, width: 8, height: 8, rx: 2 }), svg('path', { d: 'M17 13.5l1.1 2.3 2.4.3-1.8 1.7.5 2.5-2.2-1.2-2.2 1.2.5-2.5-1.8-1.7 2.4-.3z' })]);
export const collectOn = () => !!store.state.data.meta.setupAt && ((FEATURES.JACKET && jacketOn()) || (FEATURES.THUMB && thumbOn()));

/** 「今日のお楽しみ」のシートのタイル。ジャケットもサムネイルも使っていなければnull */
export function collectTile() {
  if (!collectOn()) return null;
  const n = jacket.favList(F(), 'all').length;
  return el('button.qtile.co', { type: 'button', 'aria-label': 'コレクション(ジャケット・サムネイル・お気に入り)を開く', onclick: () => collectSheet() }, [el('span.qt-icowrap', ICON('qt-ico')), el('span.qt-v', 'コレクション'), el('span.qt-k', n ? `★${n}枚` : 'ジャケットとサムネイル')]);
}

/** お気に入りの小さい絵の場所: ジャケットは200px、サムネイルはそのまま */
const smallArt = (f) => (jacket.isYt(f.id) ? f.art.replace(/\/(maxresdefault|sddefault)\.jpg$/, '/hqdefault.jpg') : jacket.artUrl(f.art, 200));

export function collectSheet() {
  let close = () => {};
  const body = el('div.pm-fin.co-sheet');
  const draw = () => {
    const favs = jacket.favList(F(), 'all');
    const unstar = (f) => { const map = F(), now = store.nowISO(); if (map[f.id]) map[f.id] = { ...map[f.id], updatedAt: now, deletedAt: now }; store.save(); autoSync(); draw(); };
    body.replaceChildren(...[
      el('div.row', [el('h2.grow', 'コレクション'), el('button.btn.sm.ghost', { type: 'button', onclick: () => close() }, '閉じる')]),
      el('div.row.co-open', [
        jacketOn() ? el('button.btn.grow', { type: 'button', onclick: () => { close(); jacketScreen(); } }, 'ジャケットを見る') : null,
        thumbOn() ? el('button.btn.grow', { type: 'button', onclick: () => { close(); thumbSheet(); } }, 'サムネイルを取る') : null,
      ].filter(Boolean)),
      el('h3.help-h', `★お気に入り(${favs.length}枚)`),
      favs.length ? el('div.co-grid', favs.slice(0, 60).map((f) => el('div.co-cell', [
        el('img', { src: smallArt(f) || '', alt: f.name, loading: 'lazy', referrerpolicy: 'no-referrer' }),
        el('button.co-star', { type: 'button', 'aria-label': `${f.name}をお気に入りから外す`, onclick: () => unstar(f) }, '★'),
      ]))) : el('p.muted.small', 'ジャケットの画面の「お気に入りに」か、サムネイルの画面の★で、ここに集まります。'),
      favs.length > 60 ? el('p.muted.small', `新しい方から60枚を出しています(ぜんぶで${favs.length}枚)。`) : null,
      watchPicsBox(draw),
    ].filter(Boolean));
  };
  close = sheet((c) => { close = c; draw(); return [body]; });
}
