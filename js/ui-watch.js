// merihari ─ ui-watch.js: 端末(merihari-watch)への受け渡し(v0.103・F31・FEATURES.WATCH)の設定の画面。中身と暗号化はwatch.js・Driveへの書き出しはsync.js。
// 入口は2つだけ: sectionWatch(設定の項目)・watchSummary(設定の一覧の右側)。ホームには何も足さない。
// v0.106・F31-6: 端末のアシスタントの絵(表情4つ)。画像をえらぶ → まん中を466×466のJPEGに → 端末の鍵で暗号化 → Driveのwatch-face-<表情>.enc。どれがあるかはsettings.watch.faces(同期)に控え、受け渡しファイルに載る。
//   見本はこの端末のIndexedDB(photos.js・idはwatch:face:<表情>・同期しない)。ほかの端末のメリハリでは日付と大きさだけが出る。
import { el, toast, confirmSheet } from './ui.js';
import * as store from './store.js';
import * as watch from './watch.js';
import * as photos from './photos.js';
import { normalizeBuddy, MAIN_ID } from './buddy.js';
import { isConnected } from './google.js';
import { autoSync, writeWatchDigest, writeWatchFace, writeWatchFile } from './sync.js';
import * as jacket from './jacket.js';
import { dateKey, minuteOfDay, effectiveDay } from './time.js';
import { FEATURES } from './features.js';

const S = () => store.state.data.settings;
const C = () => watch.normalizeWatch(S().watch);
const fmtTs = (ms) => { const d = new Date(ms), z = (n) => String(n).padStart(2, '0'); return `${d.getMonth() + 1}/${d.getDate()} ${z(d.getHours())}:${z(d.getMinutes())}`; };
export const watchSummary = () => { const c = C(); return c.enabled && c.key ? `有効${store.state.local.watchAt ? `・最後${fmtTs(store.state.local.watchAt)}` : ''}` : '使わない'; };
const faceId = (name) => `watch:face:${name}`;
/** メリハリのアシスタントの表情 → 端末の表情(いまのキャラクターの絵をそのまま送るとき) */
const FROM_MOOD = Object.freeze({ normal: 'base', happy: 'happy', surprise: 'worry', sleepy: 'night' });

/** 画像を端末の画面の大きさ(466×466)のJPEGに: まん中を正方形に切り抜く。大きすぎれば画質を下げる。Blobを返す */
async function faceBlob(src, crop = null) {
  let bmp;
  try { bmp = await createImageBitmap(src, { imageOrientation: 'from-image' }); } catch { bmp = await createImageBitmap(src); }
  const { sx, sy, side } = watch.faceCrop(bmp.width, bmp.height, crop ? crop.x : 0.5, crop ? crop.y : 0.5);
  const canvas = document.createElement('canvas'); canvas.width = watch.FACE_SIZE; canvas.height = watch.FACE_SIZE;
  const g = canvas.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, watch.FACE_SIZE, watch.FACE_SIZE); // 透けたPNGは黒い地に(端末の画面の地)
  g.drawImage(bmp, sx, sy, side, side, 0, 0, watch.FACE_SIZE, watch.FACE_SIZE);
  if (bmp.close) bmp.close();
  for (const q of [0.88, 0.8, 0.7, 0.6, 0.5]) {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', q));
    if (blob && blob.size <= watch.FACE_MAX_BYTES) return blob;
  }
  throw new Error('画像を小さくできませんでした');
}

// ---- お気に入りの絵(v0.109・F31-7): ★を付けたジャケットとサムネイルを、新しい方から30枚まで466×466にして暗号化し、Driveに置く。端末は毎朝この中から8枚を取る ----
const allFavs = () => jacket.favList(store.state.data.jacket || {}, 'all');
const todayKey = () => effectiveDay(S(), dateKey(), minuteOfDay()).date;
/** 端末に渡す組(お気に入りぜんたいから3日ごとにランダムに24枚): { pool, list, changed }。changedなら呼ぶ側が控え(settings.watch.pool)を保存する */
const poolNow = () => watch.picPool(allFavs(), C().pool, todayKey());
const picSrc = (f) => (jacket.isYt(f.id) ? f.art : jacket.artUrl(f.art, 600));
/** 絵のもとを取る: ジャケットとサムネイルは配信元から、自分の写真(v0.114)はこの端末のIndexedDBから(ほかの端末で足した写真は取れない → 足した端末が送る) */
async function picBlob(f) {
  if (jacket.isPhoto(f.id)) { const b = await photos.getPhoto(`co:${f.id}`); if (!b) throw new Error('この端末には絵がありません'); return b; }
  const r = await fetch(picSrc(f), { referrerPolicy: 'no-referrer' });
  if (!r.ok) throw new Error(String(r.status));
  return r.blob();
}
let picBusy = false;
const picFailed = new Set(); // この起動のあいだ、取れなかった絵はくり返し試さない
/**
 * お気に入りの絵をDriveにそろえる: 要らなくなった絵を消し、まだ置いていない絵をmax枚まで足す。変わったら控え(settings.watch.pics)を保存して同期する(受け渡しファイルに載る)。
 * 戻り値{ added, dropped, left(まだ置いていない枚数) } | null(使っていない・ほかで動いている)。同期の終わり(main.jsがsync.hooks.afterSyncに登録)と、画面の「いま送る」から呼ぶ
 */
export async function syncWatchPics({ interactive = false, max = 3, reshuffle = false } = {}) { // reshuffle(v0.113・F31-9): 3日を待たずに、いますぐ組をえらび直す
  const c0 = C();
  if (!FEATURES.WATCH || !c0.enabled || !c0.key || c0.mode !== 'gallery' || picBusy || !isConnected()) return null;
  picBusy = true;
  let added = 0, dropped = 0;
  try {
    const pn = reshuffle ? watch.picPool(allFavs(), null, todayKey()) : poolNow(), plan = watch.picPlan(pn.list, c0.pics);
    const pics = { ...c0.pics };
    for (const k of plan.drop) { try { if ((await writeWatchFile(watch.picFile(k), null, { interactive })) === 'ok') { delete pics[k]; dropped++; } } catch (e) { console.warn('watch pic drop', e); } }
    for (const w of plan.add.filter((x) => !picFailed.has(x.key)).slice(0, max)) {
      try {
        const blob = await faceBlob(await picBlob(w.fav), w.fav.crop), u8 = new Uint8Array(await blob.arrayBuffer());
        if ((await writeWatchFile(watch.picFile(w.key), await watch.sealBytes(u8, c0.key), { interactive })) !== 'ok') break;
        pics[w.key] = { at: store.nowISO(), size: u8.length, sig: watch.bytesSig(u8), ...(watch.cropMark(w.fav.crop) ? { c: watch.cropMark(w.fav.crop) } : {}) };
        added++;
      } catch (e) { picFailed.add(w.key); console.warn('watch pic', e); }
    }
    if (added || dropped || pn.changed || reshuffle) { S().watch = watch.normalizeWatch({ ...C(), pics, pool: pn.pool }); store.touchSettings(); autoSync(); }
    return { added, dropped, left: watch.picPlan(pn.list, pics).add.filter((x) => !picFailed.has(x.key)).length };
  } finally { picBusy = false; }
}
/** 端末のホームの方式の切り替えと、お気に入りの絵の様子(設定 › 端末(merihari-watch)だけに出す。v0.109はコレクションのシートにも出していた)。端末を使っていなければnull */
export function watchPicsBox(rerender) {
  const c = C();
  if (!FEATURES.WATCH || !c.enabled || !c.key) return null;
  const setMode = (mode) => { S().watch = watch.normalizeWatch({ ...C(), mode }); store.touchSettings(); autoSync(); rerender(); };
  const total = allFavs().length, cur = c.pool ? watch.picPool(allFavs(), c.pool, todayKey(), () => 0.5) : null; // 見るだけ(えらび直しはsyncWatchPicsがする)
  const plan = watch.picPlan(cur && !cur.changed ? cur.list : [], c.pics), sent = plan.want.length - plan.add.length, due = !cur || cur.changed;
  const sendNow = async (btn, reshuffle = false) => {
    if (!isConnected()) { toast('先に設定 › Googleに接続して同期するでつないでください'); return; }
    btn.disabled = true;
    try {
      for (let i = 0; i < watch.PIC_MAX; i++) { const r = await syncWatchPics({ interactive: true, max: 3, reshuffle: reshuffle && i === 0 }); if (!r) break; btn.textContent = `送っています…あと${r.left}枚`; if (!r.left || !r.added) break; }
      toast(reshuffle ? '絵をえらび直しました。端末は次の同期で受け取ります' : '端末に出す絵をそろえました。端末は次の同期で受け取ります');
    } catch (e) { toast(`送れませんでした: ${e && e.message ? e.message : e}`); }
    rerender();
  };
  const seg = el('div.seg', { role: 'group', 'aria-label': '端末のホームに出すもの' }, [['face', 'アシスタント'], ['gallery', 'お気に入りの絵']].map(([k, t]) => el('button', { type: 'button', class: c.mode === k ? 'active' : '', 'aria-pressed': c.mode === k ? 'true' : 'false', onclick: () => { if (c.mode !== k) setMode(k); } }, t)));
  const send = el('button.btn.sm', { type: 'button' }, 'いま送る');
  send.addEventListener('click', () => sendNow(send));
  const again = el('button.btn.sm.ghost', { type: 'button' }, 'いまえらび直す'); // v0.113・F31-9: 自動(3日ごと)とは別に、好きなときに組を入れ替える
  again.addEventListener('click', () => sendNow(again, true));
  return el('div.col.wt-pics', [
    el('h3.help-h', '端末のホームに出すもの'),
    seg,
    c.mode === 'gallery' ? el('p.muted.small', `★を付けた絵ぜんたいから、${watch.PIC_ROTATE_DAYS}日ごとにランダムに${watch.PIC_MAX}枚をえらんで端末に渡します(えらび直すのは、その日にメリハリを開いて同期したときです)。端末は毎朝の同期で、その中からまだ出していない${watch.PICS_PER_DAY}枚をえらび、起こすたびに次の絵を出します。セリフは出ません。`) : el('p.muted.small', 'アシスタントの絵を出します(さわるとセリフ)。絵は下の「端末のアシスタントの絵」で替えられます。'),
    c.mode === 'gallery' ? el('div.row', [el('span.grow.muted.small', !total ? 'まだ★がありません(コレクションで★を付けます)' : due ? `★${total}枚。次の同期で${Math.min(total, watch.PIC_MAX)}枚をえらびます` : `★${total}枚のうち${plan.want.length}枚の組(${c.pool.at.slice(5).replace('-', '/')}から)・${sent}枚を送ってあります`), total && (due || plan.add.length || plan.drop.length) ? send : null].filter(Boolean)) : null,
    c.mode === 'gallery' && total ? el('div.row', [el('span.grow.muted.small', '3日を待たずに、いますぐ別の絵にしたいときに。'), again]) : null,
  ].filter(Boolean));
}

/** 設定 › 端末(merihari-watch) */
export function sectionWatch(rerender) {
  const c = C();
  const save = (next) => { S().watch = watch.normalizeWatch({ ...C(), ...next }); store.touchSettings(); autoSync(); rerender(); };
  const copy = async () => { try { await navigator.clipboard.writeText(c.key); toast('鍵をコピーしました'); } catch { toast('コピーできませんでした'); } };
  const needGoogle = () => { if (isConnected()) return false; toast('先に設定 › Googleに接続して同期するでつないでください'); return true; };
  const writeNow = async () => {
    if (needGoogle()) return;
    try { const r = await writeWatchDigest({ interactive: true, force: true }); toast(r === 'ok' ? '受け渡しファイルを書きました' : '書けませんでした(Googleの確認を通してからもう一度)'); } catch (e) { toast(`書けませんでした: ${e && e.message ? e.message : e}`); }
    rerender();
  };
  // ---- 端末のアシスタントの絵(v0.106・F31-6) ----
  const putFace = async (name, src) => {
    if (needGoogle()) return;
    try {
      const blob = await faceBlob(src), u8 = new Uint8Array(await blob.arrayBuffer());
      const r = await writeWatchFace(name, await watch.sealBytes(u8, c.key));
      if (r !== 'ok') { toast('送れませんでした(Googleの確認を通してからもう一度)'); return; }
      try { await photos.putPhoto(faceId(name), blob); } catch { /* 見本が置けなくても送れている */ }
      save({ faces: { ...C().faces, [name]: { at: store.nowISO(), size: u8.length, sig: watch.bytesSig(u8) } } });
      toast(`「${watch.FACE_LABEL[name]}」の絵を送りました。端末の次の同期で替わります`);
    } catch (e) { toast(`送れませんでした: ${e && e.message ? e.message : e}`); }
  };
  const dropFace = async (name) => {
    if (needGoogle()) return;
    try {
      const r = await writeWatchFace(name, null);
      if (r !== 'ok') { toast('外せませんでした(Googleの確認を通してからもう一度)'); return; }
      await photos.delPhoto(faceId(name));
      const faces = { ...C().faces }; delete faces[name];
      save({ faces });
      toast(`「${watch.FACE_LABEL[name]}」を端末の内蔵の絵に戻します(端末の次の同期で)`);
    } catch (e) { toast(`外せませんでした: ${e && e.message ? e.message : e}`); }
  };
  const fromBuddy = async () => {
    const b = normalizeBuddy(S().buddy);
    let n = 0;
    for (const name of watch.FACES) {
      const blob = await photos.getPhoto(b.cur === MAIN_ID ? `buddy:${FROM_MOOD[name]}` : `buddy:${b.cur}:${FROM_MOOD[name]}`);
      if (blob) { await putFace(name, blob); n++; }
    }
    if (!n) toast('この端末のメリハリのアシスタントに、自分で入れた絵がありません(設定 › アシスタント)');
  };
  const faceRow = (name) => {
    const f = c.faces[name] || null;
    const img = el('img.wt-fimg', { alt: '', hidden: true });
    const ph = el('span.wt-fimg', { 'aria-hidden': 'true' });
    if (f) photos.getPhoto(faceId(name)).then((blob) => { if (blob && img.isConnected) { img.src = URL.createObjectURL(blob); img.hidden = false; ph.hidden = true; } }).catch(() => {});
    const file = el('input', { type: 'file', accept: 'image/*', hidden: true, onchange: (e) => { const x = e.target.files && e.target.files[0]; e.target.value = ''; if (x) putFace(name, x); } });
    return el('div.wt-face', [
      el('span', [img, ph]),
      el('span.wt-fname', [el('b', watch.FACE_LABEL[name]), el('span', f ? `${f.at ? fmtTs(Date.parse(f.at)) : ''}に送った絵・${Math.round(f.size / 1024)}KB` : '端末の内蔵の絵')]),
      el('span.wt-fbtns', [file, el('button.btn.sm', { type: 'button', 'aria-label': `「${watch.FACE_LABEL[name]}」の絵をえらぶ`, onclick: () => file.click() }, f ? '替える' : 'えらぶ'), f ? el('button.btn.sm.ghost', { type: 'button', 'aria-label': `「${watch.FACE_LABEL[name]}」の絵を外す`, onclick: () => dropFace(name) }, '外す') : null].filter(Boolean)),
    ]);
  };
  const regen = () => confirmSheet('端末の鍵を作り直しますか?', 'いまの鍵を入れた端末は、新しい鍵を入れ直すまで受け渡しファイルを読めなくなります。送ってあるアシスタントの絵も読めなくなるので、送り直してください。', '作り直す', async () => {
    for (const name of Object.keys(c.faces)) { try { await writeWatchFace(name, null, { interactive: false }); await photos.delPhoto(faceId(name)); } catch { /* 残っても端末は読めないだけ */ } }
    save({ enabled: true, key: watch.newKey(), faces: {} });
  }, true);
  return el('section.card', [
    el('h2', '端末(merihari-watch)'),
    el('p.muted.small', '腕時計型の端末merihari-watchに、タスクと自分で置いた予定・カテゴリの一覧・天気を見る場所を渡します。有効にすると、同期のたびに小さいファイル(watch-digest.enc)をGoogleドライブのアプリ用の場所に書きます。端末はこれを読むだけで、メリハリのデータ本体には触りません。'),
    el('label.row.field', [el('input', { type: 'checkbox', checked: c.enabled, onchange: (e) => save({ enabled: e.target.checked, key: c.key || (e.target.checked ? watch.newKey() : null) }) }), el('span', '端末への受け渡しファイルを書く')]),
    c.enabled && c.key ? el('div.col', [
      el('h3.help-h', '端末の鍵'),
      el('p.wt-key', { 'aria-label': '端末の鍵(16進64字)' }, watch.showKey(c.key)),
      el('div.row', [
        el('button.btn.sm', { type: 'button', onclick: copy }, '鍵をコピー'),
        el('button.btn.sm.ghost', { type: 'button', onclick: regen }, '作り直す'),
      ]),
      el('p.muted.small', 'この鍵を端末に入れると、端末が受け渡しファイルを読めます(入れ方はmerihari-watchの側で案内します)。同期用のパスフレーズとは別の鍵で、これだけではメリハリのデータ本体は読めません。鍵はほかの端末のメリハリにも同期されます。人に見せないでください。'),
      el('p.muted.small', `渡す中身: 期限が7日以内のタスク(${watch.TASK_MAX}件まで・名前と期限)・今日と明日の自分で置いた予定・カテゴリの名前と色・天気を見る場所(設定 › 天気と服装の先頭の地域)・下のアシスタントの絵。Googleカレンダーの予定の中身、記録、日記、お金は渡しません。`),
      el('p.muted.small', store.state.local.watchAt ? `最後に書いたのは${fmtTs(store.state.local.watchAt)}。中身が変わったときだけ書き直します。` : 'まだ書いていません。次の同期で書きます。'),
      el('div.row', el('button.btn.sm', { type: 'button', onclick: writeNow }, 'いま書き出す')),
      watchPicsBox(rerender),
      ...(c.mode === 'gallery' ? [] : [
      el('h3.help-h', '端末のアシスタントの絵'),
      el('p.muted.small', `端末に出るアシスタントの絵を、表情ごとに替えられます。えらんだ画像はまん中を正方形に切り抜き(端末の画面は円なので四すみは隠れます)、${watch.FACE_SIZE}×${watch.FACE_SIZE}に縮め、端末の鍵で暗号化してGoogleドライブのアプリ用の場所に置きます。端末は次の同期で替わった絵だけを受け取ります。「外す」と端末の内蔵の絵に戻ります。`),
      el('div.wt-faces', watch.FACES.map(faceRow)),
      el('div.row', el('button.btn.sm.ghost', { type: 'button', onclick: fromBuddy }, 'メリハリのアシスタントの絵を送る')),
      el('p.muted.small', '「メリハリのアシスタントの絵を送る」は、この端末でいまのキャラクターに入れてある絵(ふだん・うれしい・気にかけている → おどろき・おやすみ → ねむい)をそのまま送ります。'),
      ]),
    ].filter(Boolean)) : null,
  ]);
}
