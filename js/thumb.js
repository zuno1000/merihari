// merihari ─ thumb.js: YouTube の 動画の サムネイル(v0.107・F33・便利機能・FEATURES.THUMB で隔離)。すべて純関数・何も import しない。
// ユーザー要望(2026-11-30)「指定の YouTube 動画の サムネイル画像を、無料で 高画質に 取りたい」。YouTube Data API(鍵が 要る)は 使わない:
// サムネイルは 公開の 置き場 i.ytimg.com/vi/<動画の id>/<大きさ>.jpg に あり、鍵なし・無料で 取れる(Access-Control-Allow-Origin: * なので 保存も できる)。
// いちばん 大きい maxresdefault(1280×720)は 無い動画が ある(そのときは 404 と 120×90 の 灰色の絵が 返る)→ 画面の側が 次の 大きさを 試す。
// 画像は 端末にも Drive にも 置かない(見るたびに 取る)。記録・タスクには 触らない。
/** 大きい順。key は i.ytimg.com の ファイルの 名前 */
export const SIZES = Object.freeze([
  Object.freeze({ key: 'maxresdefault', w: 1280, h: 720 }),
  Object.freeze({ key: 'sddefault', w: 640, h: 480 }),
  Object.freeze({ key: 'hqdefault', w: 480, h: 360 }),
]);
const ID_RE = /^[A-Za-z0-9_-]{11}$/;
const HOSTS = /^(?:www\.|m\.|music\.)?(?:youtube\.com|youtube-nocookie\.com)$/;
/**
 * 貼った 文字から 動画の id(11 字)を 取る(純関数)。通すもの: id そのもの / youtube.com/watch?v= / youtu.be/ / shorts/ / embed/ / live/ / v/。
 * YouTube で ない URL や 形の 違うものは null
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
/** サムネイルの URL(純関数)。id か 大きさが 違えば null */
export function thumbUrl(id, key = SIZES[0].key) {
  return ID_RE.test(String(id)) && SIZES.some((s) => s.key === key) ? `https://i.ytimg.com/vi/${id}/${key}.jpg` : null;
}
/** 無い 大きさを 頼んだときに 返る 灰色の絵(120×90)か(純関数) */
export const isPlaceholder = (w, h) => !(w > 120 && h > 90);
/** 保存する ファイルの 名前(純関数) */
export const fileName = (id, w, h) => `youtube-${id}-${w}x${h}.jpg`;
