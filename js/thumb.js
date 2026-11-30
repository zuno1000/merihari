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

// ---- v0.112・F33-4: 言葉で探す(YouTube Data API v3のsearch.list)。iTunesとちがい、鍵(APIキー)が要る。鍵は利用者が自分のGoogle Cloudで作り、この端末にだけ置く(同期しない)。
//      無料の枠は1日10,000単位で、検索は1回100単位(= 1日100回ほど)。使うのは動画のidと題名とチャンネルの名前だけ ----
/** 1回の検索で取る件数 */
export const SEARCH_MAX = 12;
/** 鍵の形を整える(純関数): 前後の空白を取り、英数字とハイフンと下線の30〜60字だけを通す。だめなら'' */
export const cleanKey = (v) => { const k = String(v == null ? '' : v).trim(); return /^[A-Za-z0-9_-]{30,60}$/.test(k) ? k : ''; };
/** 検索のURL(純関数)。言葉か鍵が無ければnull */
export function searchUrl(q, key, n = SEARCH_MAX) {
  const word = String(q == null ? '' : q).replace(/\s+/g, ' ').trim().slice(0, 100), k = cleanKey(key);
  if (!word || !k) return null;
  return `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&safeSearch=moderate&maxResults=${Math.max(1, Math.min(25, Math.round(n) || SEARCH_MAX))}&q=${encodeURIComponent(word)}&key=${encodeURIComponent(k)}`;
}
const ENT = Object.freeze({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" });
/** APIが返す題名の &amp; や &#39; を元の字に戻す(純関数) */
export const decodeEntities = (t) => String(t == null ? '' : t).replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e) => {
  if (e[0] !== '#') return ENT[e.toLowerCase()] ?? m;
  const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
});
/** 検索の返事 → [{ id, title, channel }](動画だけ・重複なし)。壊れた返事は空。純関数 */
export function parseSearch(json) {
  const out = [], seen = new Set();
  for (const it of (json && typeof json === 'object' && Array.isArray(json.items) ? json.items : [])) {
    const id = it && it.id && typeof it.id.videoId === 'string' ? it.id.videoId : '';
    if (!ID_RE.test(id) || seen.has(id)) continue;
    seen.add(id);
    const sn = it.snippet && typeof it.snippet === 'object' ? it.snippet : {};
    out.push({ id, title: decodeEntities(sn.title).replace(/\s+/g, ' ').trim().slice(0, 200), channel: decodeEntities(sn.channelTitle).replace(/\s+/g, ' ').trim().slice(0, 100) });
  }
  return out;
}
/** うまくいかなかった返事の理由(純関数): status = HTTPのコード・json = 返事 */
export function searchError(status, json) {
  const reason = json && json.error && Array.isArray(json.error.errors) && json.error.errors[0] ? String(json.error.errors[0].reason || '') : '';
  if (/quota|rateLimit/i.test(reason)) return '今日の検索の回数を使いきりました。明日の午後にまた使えます。';
  if (status === 400 || /keyInvalid|badRequest/i.test(reason)) return '鍵が正しくないようです。貼り直してください。';
  if (status === 403) return 'この鍵では検索できません。Google CloudでYouTube Data API v3を有効にし、鍵の制限を確かめてください。';
  return `検索できませんでした(${status})。`;
}
