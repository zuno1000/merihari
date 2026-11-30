// merihari ─ ui-watch.js: 端末(merihari-watch)への 受け渡し(v0.103・F31・FEATURES.WATCH)の 設定の画面。中身と 暗号化は watch.js・Drive への 書き出しは sync.js。
// 入口は 2 つだけ: sectionWatch(設定の項目)・watchSummary(設定の一覧の右側)。ホームには 何も 足さない。
// v0.106・F31-6: 端末の アシスタントの絵(表情 4 つ)。画像を えらぶ → まん中を 466×466 の JPEG に → 端末の鍵で 暗号化 → Drive の watch-face-<表情>.enc。どれが あるかは settings.watch.faces(同期)に 控え、受け渡しファイルに 載る。
//   見本は この端末の IndexedDB(photos.js・id は watch:face:<表情>・同期しない)。ほかの端末の メリハリでは 日付と 大きさだけが 出る。
import { el, toast, confirmSheet } from './ui.js';
import * as store from './store.js';
import * as watch from './watch.js';
import * as photos from './photos.js';
import { normalizeBuddy, MAIN_ID } from './buddy.js';
import { isConnected } from './google.js';
import { autoSync, writeWatchDigest, writeWatchFace } from './sync.js';

const S = () => store.state.data.settings;
const C = () => watch.normalizeWatch(S().watch);
const fmtTs = (ms) => { const d = new Date(ms), z = (n) => String(n).padStart(2, '0'); return `${d.getMonth() + 1}/${d.getDate()} ${z(d.getHours())}:${z(d.getMinutes())}`; };
export const watchSummary = () => { const c = C(); return c.enabled && c.key ? `有効${store.state.local.watchAt ? `・最後 ${fmtTs(store.state.local.watchAt)}` : ''}` : '使わない'; };
const faceId = (name) => `watch:face:${name}`;
/** メリハリの アシスタントの 表情 → 端末の 表情(いまの キャラクターの絵を そのまま 送るとき) */
const FROM_MOOD = Object.freeze({ normal: 'base', happy: 'happy', surprise: 'worry', sleepy: 'night' });

/** 画像を 端末の 画面の 大きさ(466×466)の JPEG に: まん中を 正方形に 切り抜く。大きすぎれば 画質を 下げる。Blob を 返す */
async function faceBlob(src) {
  let bmp;
  try { bmp = await createImageBitmap(src, { imageOrientation: 'from-image' }); } catch { bmp = await createImageBitmap(src); }
  const { sx, sy, side } = watch.faceCrop(bmp.width, bmp.height);
  const canvas = document.createElement('canvas'); canvas.width = watch.FACE_SIZE; canvas.height = watch.FACE_SIZE;
  const g = canvas.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, watch.FACE_SIZE, watch.FACE_SIZE); // 透けた PNG は 黒い地に(端末の 画面の 地)
  g.drawImage(bmp, sx, sy, side, side, 0, 0, watch.FACE_SIZE, watch.FACE_SIZE);
  if (bmp.close) bmp.close();
  for (const q of [0.88, 0.8, 0.7, 0.6, 0.5]) {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', q));
    if (blob && blob.size <= watch.FACE_MAX_BYTES) return blob;
  }
  throw new Error('画像を 小さく できませんでした');
}

/** 設定 › 端末(merihari-watch) */
export function sectionWatch(rerender) {
  const c = C();
  const save = (next) => { S().watch = watch.normalizeWatch({ ...C(), ...next }); store.touchSettings(); autoSync(); rerender(); };
  const copy = async () => { try { await navigator.clipboard.writeText(c.key); toast('鍵を コピーしました'); } catch { toast('コピーできませんでした'); } };
  const needGoogle = () => { if (isConnected()) return false; toast('先に 設定 › Google に接続して同期する で つないでください'); return true; };
  const writeNow = async () => {
    if (needGoogle()) return;
    try { const r = await writeWatchDigest({ interactive: true, force: true }); toast(r === 'ok' ? '受け渡しファイルを 書きました' : '書けませんでした(Google の確認を 通してから もう一度)'); } catch (e) { toast(`書けませんでした: ${e && e.message ? e.message : e}`); }
    rerender();
  };
  // ---- 端末の アシスタントの絵(v0.106・F31-6) ----
  const putFace = async (name, src) => {
    if (needGoogle()) return;
    try {
      const blob = await faceBlob(src), u8 = new Uint8Array(await blob.arrayBuffer());
      const r = await writeWatchFace(name, await watch.sealBytes(u8, c.key));
      if (r !== 'ok') { toast('送れませんでした(Google の確認を 通してから もう一度)'); return; }
      try { await photos.putPhoto(faceId(name), blob); } catch { /* 見本が 置けなくても 送れている */ }
      save({ faces: { ...C().faces, [name]: { at: store.nowISO(), size: u8.length, sig: watch.bytesSig(u8) } } });
      toast(`「${watch.FACE_LABEL[name]}」の絵を 送りました。端末の 次の同期で 替わります`);
    } catch (e) { toast(`送れませんでした: ${e && e.message ? e.message : e}`); }
  };
  const dropFace = async (name) => {
    if (needGoogle()) return;
    try {
      const r = await writeWatchFace(name, null);
      if (r !== 'ok') { toast('外せませんでした(Google の確認を 通してから もう一度)'); return; }
      await photos.delPhoto(faceId(name));
      const faces = { ...C().faces }; delete faces[name];
      save({ faces });
      toast(`「${watch.FACE_LABEL[name]}」を 端末の 内蔵の絵に 戻します(端末の 次の同期で)`);
    } catch (e) { toast(`外せませんでした: ${e && e.message ? e.message : e}`); }
  };
  const fromBuddy = async () => {
    const b = normalizeBuddy(S().buddy);
    let n = 0;
    for (const name of watch.FACES) {
      const blob = await photos.getPhoto(b.cur === MAIN_ID ? `buddy:${FROM_MOOD[name]}` : `buddy:${b.cur}:${FROM_MOOD[name]}`);
      if (blob) { await putFace(name, blob); n++; }
    }
    if (!n) toast('この端末の メリハリの アシスタントに、自分で 入れた絵が ありません(設定 › アシスタント)');
  };
  const faceRow = (name) => {
    const f = c.faces[name] || null;
    const img = el('img.wt-fimg', { alt: '', hidden: true });
    const ph = el('span.wt-fimg', { 'aria-hidden': 'true' });
    if (f) photos.getPhoto(faceId(name)).then((blob) => { if (blob && img.isConnected) { img.src = URL.createObjectURL(blob); img.hidden = false; ph.hidden = true; } }).catch(() => {});
    const file = el('input', { type: 'file', accept: 'image/*', hidden: true, onchange: (e) => { const x = e.target.files && e.target.files[0]; e.target.value = ''; if (x) putFace(name, x); } });
    return el('div.wt-face', [
      el('span', [img, ph]),
      el('span.wt-fname', [el('b', watch.FACE_LABEL[name]), el('span', f ? `${f.at ? fmtTs(Date.parse(f.at)) : ''} に 送った絵・${Math.round(f.size / 1024)}KB` : '端末の 内蔵の絵')]),
      el('span.wt-fbtns', [file, el('button.btn.sm', { type: 'button', 'aria-label': `「${watch.FACE_LABEL[name]}」の絵を えらぶ`, onclick: () => file.click() }, f ? '替える' : 'えらぶ'), f ? el('button.btn.sm.ghost', { type: 'button', 'aria-label': `「${watch.FACE_LABEL[name]}」の絵を 外す`, onclick: () => dropFace(name) }, '外す') : null].filter(Boolean)),
    ]);
  };
  const regen = () => confirmSheet('端末の鍵を 作り直しますか?', 'いまの鍵を 入れた端末は、新しい鍵を 入れ直すまで 受け渡しファイルを 読めなくなります。送ってある アシスタントの絵も 読めなくなるので、送り直してください。', '作り直す', async () => {
    for (const name of Object.keys(c.faces)) { try { await writeWatchFace(name, null, { interactive: false }); await photos.delPhoto(faceId(name)); } catch { /* 残っても 端末は 読めないだけ */ } }
    save({ enabled: true, key: watch.newKey(), faces: {} });
  }, true);
  return el('section.card', [
    el('h2', '端末(merihari-watch)'),
    el('p.muted.small', '腕時計型の端末 merihari-watch に、タスクと 自分で 置いた予定・カテゴリの一覧・天気を 見る場所を 渡します。有効に すると、同期のたびに 小さい ファイル(watch-digest.enc)を Google ドライブの アプリ用の場所に 書きます。端末は これを 読むだけで、メリハリの データ本体には 触りません。'),
    el('label.row.field', [el('input', { type: 'checkbox', checked: c.enabled, onchange: (e) => save({ enabled: e.target.checked, key: c.key || (e.target.checked ? watch.newKey() : null) }) }), el('span', '端末への 受け渡しファイルを 書く')]),
    c.enabled && c.key ? el('div.col', [
      el('h3.help-h', '端末の鍵'),
      el('p.wt-key', { 'aria-label': '端末の鍵(16 進 64 字)' }, watch.showKey(c.key)),
      el('div.row', [
        el('button.btn.sm', { type: 'button', onclick: copy }, '鍵を コピー'),
        el('button.btn.sm.ghost', { type: 'button', onclick: regen }, '作り直す'),
      ]),
      el('p.muted.small', 'この鍵を 端末に 入れると、端末が 受け渡しファイルを 読めます(入れ方は merihari-watch の側で 案内します)。同期用のパスフレーズとは 別の鍵で、これだけでは メリハリの データ本体は 読めません。鍵は ほかの端末の メリハリにも 同期されます。人に 見せないでください。'),
      el('p.muted.small', `渡す中身: 期限が 7 日以内の タスク(${watch.TASK_MAX} 件まで・名前と 期限)・今日と 明日の 自分で 置いた予定・カテゴリの 名前と 色・天気を 見る場所(設定 › 天気と服装 の 先頭の地域)・下の アシスタントの絵。Google カレンダーの予定の 中身、記録、日記、お金は 渡しません。`),
      el('p.muted.small', store.state.local.watchAt ? `最後に 書いたのは ${fmtTs(store.state.local.watchAt)}。中身が 変わったときだけ 書き直します。` : 'まだ 書いていません。次の同期で 書きます。'),
      el('div.row', el('button.btn.sm', { type: 'button', onclick: writeNow }, 'いま 書き出す')),
      el('h3.help-h', '端末のアシスタントの絵'),
      el('p.muted.small', `端末に 出る アシスタントの絵を、表情ごとに 替えられます。えらんだ 画像は まん中を 正方形に 切り抜き(端末の 画面は 円なので 四すみは 隠れます)、${watch.FACE_SIZE}×${watch.FACE_SIZE} に 縮め、端末の鍵で 暗号化して Google ドライブの アプリ用の場所に 置きます。端末は 次の同期で 替わった絵だけを 受け取ります。「外す」と 端末の 内蔵の絵に 戻ります。`),
      el('div.wt-faces', watch.FACES.map(faceRow)),
      el('div.row', el('button.btn.sm.ghost', { type: 'button', onclick: fromBuddy }, 'メリハリのアシスタントの絵を送る')),
      el('p.muted.small', '「メリハリのアシスタントの絵を送る」は、この端末で いまの キャラクターに 入れてある絵(ふだん・うれしい・気にかけている → おどろき・おやすみ → ねむい)を そのまま 送ります。'),
    ]) : null,
  ]);
}
