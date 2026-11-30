// merihari ─ thumb.js: YouTubeの動画のサムネイル(v0.107・F33・便利機能・FEATURES.THUMBで隔離)。すべて純関数・何もimportしない。
// ユーザー要望(2026-11-30)「指定のYouTube動画のサムネイル画像を、無料で高画質に取りたい」。YouTube Data API(鍵が要る)は使わない:
// サムネイルは公開の置き場i.ytimg.com/vi/<動画のid>/<大きさ>.jpgにあり、鍵なし・無料で取れる(Access-Control-Allow-Origin: * なので保存もできる)。
// いちばん大きいmaxresdefault(1280×720)は無い動画がある(そのときは404と120×90の灰色の絵が返る)→ 画面の側が次の大きさを試す。
// 画像は端末にもDriveにも置かない(見るたびに取る)。記録・タスクには触らない。
/** 大きい順。keyはi.ytimg.comのファイルの名前 */
export const SIZES = Object.freeze([
  Object.freeze({ key: 'maxresdefault', w: 1280, h: 720 }),
  Object.freeze({ key: 'sddefault', w: 640, h: 480 }),
  Object.freeze({ key: 'hqdefault', w: 480, h: 360 }),
]);
const ID_RE = /^[A-Za-z0-9_-]{11}$/;
const HOSTS = /^(?:www\.|m\.|music\.)?(?:youtube\.com|youtube-nocookie\.com)$/;
/**
 * 貼った文字から動画のid(11字)を取る(純関数)。通すもの: idそのもの / youtube.com/watch?v= / youtu.be/ / shorts/ / embed/ / live/ / v/。
 * YouTubeでないURLや形の違うものはnull
 */
export function videoId(input) {
  const raw = String(input == null ? '' : input).trim();
  if (ID_RE.test(raw)) return raw;
  let u;
  try { u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`); } catch { return null; }
  const host = u.hostname.toLowerCase();
  let id = null;
  if (host === 'youtu.be') id = u.pathname.split('/')[1] || '';
  else if (HOSTS.test(host)) {
    const seg = u.pathname.split('/').filter(Boolean);
    if (seg[0] === 'watch') id = u.searchParams.get('v');
    else if (['shorts', 'embed', 'live', 'v'].includes(seg[0])) id = seg[1] || '';
  }
  return id && ID_RE.test(id) ? id : null;
}
/** サムネイルのURL(純関数)。idか大きさが違えばnull */
export function thumbUrl(id, key = SIZES[0].key) {
  return ID_RE.test(String(id)) && SIZES.some((s) => s.key === key) ? `https://i.ytimg.com/vi/${id}/${key}.jpg` : null;
}
/** 無い大きさを頼んだときに返る灰色の絵(120×90)か(純関数) */
export const isPlaceholder = (w, h) => !(w > 120 && h > 90);
/** 保存するファイルの名前(純関数) */
export const fileName = (id, w, h) => `youtube-${id}-${w}x${h}.jpg`;
