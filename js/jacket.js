// merihari ─ jacket.js: アルバムジャケット(v0.97・F29・任意・FEATURES.JACKETで隔離)。副作用はsearch(fetch)だけ。ほかは純関数。
// ユーザー要望(2026-11-24): 「AppleのAPIで超高画質のアルバムジャケットをランダムに表示する(高画質のまま保存できる)。検索でも探せる。
// 今日のお楽しみに入口。押すと音楽再生アプリのような画面がぜんたいに開き、次へでランダムに次のジャケット、戻るで前のジャケット、再生でYouTubeアプリ」。
// もと: iTunes Search API(https://itunes.apple.com/search・無料・鍵なし・CORS可)。結果のartworkUrl100の「100x100」を大きい数に替えると、
// その大きさ(無ければ持っているいちばん大きい画像)が返る。3000を頼むと最大(作品により1400〜3000px)。
// ランダム: APIに「ランダム」は無いので、語(SEEDSか設定の好みの語)を3つえらび、結果の何件目からか(offset)もずらして取り、語ごとに4枚ずつを順ぐりに並べる(v0.99.1)。
// 画像は端末にもDriveにも置かない(見るたびにAppleから取る)。この端末に残すのは見た順の控え(local.jacket・名前とURLだけ)。
// お気に入り(v0.102・F29-9・ユーザー要望「★ と一覧」): data.jacket(id → 題名・アーティスト・画像の場所・付けた時刻)。画像は置かない。記録と同じく同期する(idごとに新しい方・外したものはdeletedAt)。
export const SEARCH_URL = 'https://itunes.apple.com/search';
export const VIEW_PX = 1200;   // 画面に出す大きさ(iPhoneの390pt × 3倍で足りる)
export const SAVE_PX = 3000;   // 保存するとき頼む大きさ(持っているいちばん大きい画像が返る)
export const THUMB_PX = 200;   // 検索の一覧
export const PAGE = 50;        // 1回に取る件数
export const OFFSETS = Object.freeze([0, 50, 100, 150]);
export const SEEDS_PER_FILL = 3, PER_SEED = 4; // v0.99.1: 1回の取得は3つの語から4枚ずつ(同じ語のジャケットが続かないように)
export const HIST_MAX = 40;    // この端末に控える見た順
export const MAX_WORDS = 20;
export const FAV_MAX = 300;     // お気に入りの上限
export const COUNTRIES = Object.freeze({ JP: '日本', US: 'アメリカ' });
/** ランダムのもとになる語(ジャンルとありふれた言葉。どれも結果が150件を超える) */
export const SEEDS = Object.freeze([
  'jazz', 'city pop', 'シティポップ', 'rock', 'soul', 'funk', 'ambient', 'piano', 'bossa nova', 'classical', 'hip hop', 'R&B', 'indie', 'electronic', 'soundtrack', 'サウンドトラック',
  'love', 'night', 'blue', 'summer', 'dream', 'moon', 'rain', 'city', 'world', 'heart', 'time', 'light', 'tokyo', 'live',
  '夜', '夢', '空', '海', '星', '春', '冬', '花', '風', '月', '光', '恋', '旅', '街', '青',
]);
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v, n) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');
/** 好みの語を分ける(読点・カンマ・改行)。重複なし・1語40字・20個まで。純関数 */
export function splitWords(text) {
  const out = [];
  for (const w of String(text || '').split(/[、,，\n]+/)) { const s = str(w, 40); if (s && !out.some((x) => x.toLowerCase() === s.toLowerCase())) out.push(s); }
  return out.slice(0, MAX_WORDS);
}
/** 設定settings.jacketを正規化(純関数): enabled(既定は入)・words(好みの語)・country(JP / US) */
export function normalizeJacket(raw) {
  const o = isObj(raw) ? raw : {};
  return { enabled: o.enabled !== false, words: splitWords(Array.isArray(o.words) ? o.words.filter((w) => typeof w === 'string').join('\n') : ''), country: Object.hasOwn(COUNTRIES, o.country) ? o.country : 'JP' };
}
/**
 * 検索のURL(純関数)。
 * v0.98.2(実機FB「ジャケットを取れませんでしたと出る」): **media=musicを付けない**。付けると、iPhone / iPadからの要求をAppleが
 * Apple Musicアプリ向けの`musics://…`へ301で転送し、fetchが失敗する(PCでは起きない)。entity=albumだけなら転送されず、返る中身は同じ。
 */
export function searchUrl(term, { country = 'JP', limit = PAGE, offset = 0 } = {}) {
  const q = new URLSearchParams({ term: str(term, 100), country: Object.hasOwn(COUNTRIES, country) ? country : 'JP', entity: 'album', limit: String(Math.max(1, Math.min(200, Math.round(limit) || PAGE))) });
  if (offset > 0) q.set('offset', String(Math.round(offset)));
  return `${SEARCH_URL}?${q}`;
}
const YT_RE = /^yt:([A-Za-z0-9_-]{11})$/;
/** YouTubeのサムネイルのお気に入りか(idがyt: で始まる)。純関数 */
export const isYt = (id) => YT_RE.test(String(id));
const PH_RE = /^ph:[A-Za-z0-9-]{6,40}$/;
/** 自分の写真のお気に入りか(v0.114・idがph:で始まる。画像は足した端末のIndexedDBにだけある)。純関数 */
export const isPhoto = (id) => PH_RE.test(String(id));
/** お気に入りの種類(純関数): 'yt' | 'ph' | 'album' */
export const kindOf = (id) => (isYt(id) ? 'yt' : isPhoto(id) ? 'ph' : 'album');
const ART_RE = /^https:\/\/is\d(-ssl)?\.mzstatic\.com\/image\/thumb\/[^?#\s]+\/\d+x\d+[a-z]*\.(jpg|png|webp)$/i;
/** ジャケットのURLを大きさ違いに(純関数): Appleの画像の置き場のURLだけ通す。合わなければnull */
export function artUrl(url, px = VIEW_PX) {
  if (typeof url !== 'string' || !ART_RE.test(url)) return null;
  const n = Math.max(30, Math.min(5000, Math.round(px) || VIEW_PX));
  return url.replace(/\/\d+x\d+[a-z]*\.(jpg|png|webp)$/i, `/${n}x${n}bb.jpg`);
}
/** 1件を検査して揃える(APIの結果にも、端末の控えにも使う)。だめならnull。純関数 */
export function normalizeItem(r) {
  if (!isObj(r)) return null;
  if (isPhoto(r.id)) return { id: String(r.id), name: str(r.name, 200) || '写真', artist: '', art: '', year: '', genre: '', url: '' }; // v0.114・F34-5: 自分の写真(画像の場所は持たない)
  const yt = YT_RE.exec(String(r.id ?? ''));
  if (yt) { // v0.109・F34: YouTubeのサムネイルのお気に入り(idはyt:<動画のid>。画像の場所はi.ytimg.comのその動画のものだけ)
    const art = String(r.art ?? '');
    return new RegExp(`^https://i\\.ytimg\\.com/vi/${yt[1]}/(maxresdefault|sddefault|hqdefault)\\.jpg$`).test(art) ? { id: `yt:${yt[1]}`, name: str(r.name, 200) || 'YouTube', artist: '', art, year: '', genre: '', url: `https://www.youtube.com/watch?v=${yt[1]}` } : null;
  }
  const id = String(r.collectionId ?? r.id ?? '').slice(0, 24), art = artUrl(r.artworkUrl100 ?? r.art, 100);
  const name = str(r.collectionName ?? r.name, 200), artist = str(r.artistName ?? r.artist, 120);
  if (!/^\d{1,24}$/.test(id) || !art || !name) return null;
  const year = /^\d{4}/.test(String(r.releaseDate ?? r.year ?? '')) ? String(r.releaseDate ?? r.year).slice(0, 4) : '';
  const u = String(r.collectionViewUrl ?? r.url ?? '');
  return { id, name, artist, art, year, genre: str(r.primaryGenreName ?? r.genre, 40), url: /^https:\/\/music\.apple\.com\/[^\s]+$/.test(u) ? u.slice(0, 400) : '' };
}
/** APIの返事 → ジャケットの一覧(重複なし)。壊れた返事は空。純関数 */
export function parseResults(json) {
  const seen = new Set(), out = [];
  for (const r of (isObj(json) && Array.isArray(json.results) ? json.results : [])) {
    const it = normalizeItem(r);
    if (it && !seen.has(it.id)) { seen.add(it.id); out.push(it); }
  }
  return out;
}
/** ランダムの1回分を決める(純関数): 好みの語があれば半分はそこから。randは0〜1 */
export function pickSeed(words = [], rand = Math.random) {
  const mine = Array.isArray(words) ? words.filter((w) => typeof w === 'string' && w) : [];
  const pool = mine.length && rand() < 0.5 ? mine : SEEDS;
  return { term: pool[Math.min(pool.length - 1, Math.floor(rand() * pool.length))], offset: OFFSETS[Math.min(OFFSETS.length - 1, Math.floor(rand() * OFFSETS.length))] };
}
/** 混ぜる(純関数・もとの配列は変えない) */
export function shuffle(list, rand = Math.random) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.min(i, Math.floor(rand() * (i + 1))); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
/** 見た順の控え(純関数): { hist, idx }。壊れていれば空 */
export function normalizeHist(raw) {
  const hist = (isObj(raw) && Array.isArray(raw.hist) ? raw.hist : []).map(normalizeItem).filter(Boolean).slice(-HIST_MAX);
  const idx = isObj(raw) && Number.isInteger(raw.idx) ? Math.max(0, Math.min(hist.length - 1, raw.idx)) : hist.length - 1;
  return { hist, idx: hist.length ? idx : -1 };
}
/** 見た順に1枚足してそこへ移る(純関数): いま途中まで戻っていても、先の分は残したまま末尾に足す。古い分は捨てる */
export function histPush(state, item) {
  const it = normalizeItem(item);
  if (!it) return normalizeHist(state);
  const hist = [...normalizeHist(state).hist, it].slice(-HIST_MAX);
  return { hist, idx: hist.length - 1 };
}
/** 前へ / 次へ(純関数): dir = -1 / +1。端ならnull(次への端は新しい1枚を取る合図) */
export function histStep(state, dir) {
  const s = normalizeHist(state), i = s.idx + (dir < 0 ? -1 : 1);
  return i >= 0 && i < s.hist.length ? { hist: s.hist, idx: i } : null;
}
/** お気に入りの1件(純関数): ジャケットitに付けた時刻を添える。だめならnull */
export function favRecord(it, nowISO) {
  const x = normalizeItem(it);
  return x ? { ...x, at: String(nowISO || '').slice(0, 40), updatedAt: String(nowISO || '').slice(0, 40), deletedAt: null } : null;
}
/** 切り抜きの位置(v0.110・F34-4): { x, y }(0〜1。まん中は0.5)。形が違う・まん中のときはnull。純関数 */
export function normCrop(c) {
  if (!isObj(c) || !Number.isFinite(c.x) || !Number.isFinite(c.y)) return null;
  const x = Math.round(Math.max(0, Math.min(1, c.x)) * 100) / 100, y = Math.round(Math.max(0, Math.min(1, c.y)) * 100) / 100;
  return x === 0.5 && y === 0.5 ? null : { x, y };
}
/** お気に入りか(純関数): map = data.jacket */
export const isFav = (map, id) => { const r = map && Object.hasOwn(map, id) ? map[id] : null; return !!r && typeof r === 'object' && !r.deletedAt; };
/** お気に入りの一覧(純関数): 外していないものを付けた時刻の新しい順に(同じならidの順)。壊れた1件は飛ばす */
export function favList(map, kind = 'album') { // kind: 'album'(ジャケットだけ・これまでどおり)/ 'yt'(サムネイルだけ)/ 'ph'(写真だけ)/ 'all'
  const out = [];
  for (const r of Object.values(map && typeof map === 'object' ? map : {})) { if (!r || typeof r !== 'object' || r.deletedAt) continue; const x = normalizeItem(r); if (x) out.push({ ...x, at: typeof r.at === 'string' ? r.at : '', crop: normCrop(r.crop) }); }
  return out.filter((x) => kind === 'all' || kindOf(x.id) === kind).sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.id < b.id ? -1 : 1));
}
/**
 * 印刷の型(v0.104・F29-10・ユーザー要望「ミニCD風キーホルダーの表紙などをすぐ印刷できるように。テンプレに配置する形で」): 寸法はmm。
 * ユーザーのテンプレ(ミニCDテンプレ.pptx)から読み取った数字: ジャケット = 81 × 40.5(まん中で山折り。左が裏表紙・右が表紙)/
 * バックインレイ = 105 × 37(左から内側48.5・外側48.5・背4・帯の側4。折るのは48.5 / 97 / 101の所)/ ディスク = 直径37・穴6。A4縦に3組まで
 */
export const PRINT = Object.freeze({ page: Object.freeze({ w: 210, h: 297 }), margin: 12, gap: 8, rowGap: 6, perPage: 3, jacket: Object.freeze({ w: 81, h: 40.5 }), inlay: Object.freeze({ w: 105, h: 37, folds: Object.freeze([48.5, 97, 101]) }), disc: Object.freeze({ d: 37, hole: 6 }) });
/** n組ぶんの置き場所(純関数・mm・紙の左上から): [{ jacket:{ x, y, w, h, fold }, disc:{ x, y, d, hole }, inlay:{ x, y, w, h, folds } }](perPageまで) */
export function printLayout(n) {
  const P = PRINT, k = Math.max(0, Math.min(P.perPage, Math.floor(Number.isFinite(n) ? n : 0))), blockH = P.jacket.h + P.rowGap + P.inlay.h, out = [];
  for (let i = 0; i < k; i++) {
    const x = P.margin, y = P.margin + i * (blockH + P.gap);
    out.push({ jacket: { x, y, w: P.jacket.w, h: P.jacket.h, fold: P.jacket.w / 2 }, disc: { x: x + P.jacket.w + P.gap, y: y + (P.jacket.h - P.disc.d) / 2, d: P.disc.d, hole: P.disc.hole }, inlay: { x, y: y + P.jacket.h + P.rowGap, w: P.inlay.w, h: P.inlay.h, folds: [...P.inlay.folds] } });
  }
  return out;
}
/** 背に入れる文字(純関数): 「アーティスト ─ アルバム名」 */
export const spineText = (it) => [it?.artist, it?.name].filter(Boolean).join(' ─ ').slice(0, 60);
/** 印刷に並べる一覧に1枚足す(純関数): 同じものは足さない・perPageまで。戻り値は新しい配列 */
export function printAdd(list, item) {
  const cur = (Array.isArray(list) ? list : []).map(normalizeItem).filter(Boolean), it = normalizeItem(item);
  return !it || cur.some((x) => x.id === it.id) || cur.length >= PRINT.perPage ? cur : [...cur, it];
}
/**
 * 絵の色(純関数・v0.105・F29-11・ユーザー案「表紙の画像で最も割合の多い色を単色の背景に」): rgba = 画素の並び(r, g, b, aのくり返し)。
 * 色を16段ずつに丸めて数え、多い順にn色(#rrggbb・そのますの平均の色)。すでにえらんだ色に近いもの(差の合計が96未満)は飛ばす。透けた画素は数えない
 */
export function palette(rgba, n = 5) {
  const bins = new Map(), d = rgba && typeof rgba.length === 'number' ? rgba : [];
  for (let i = 0; i + 3 < d.length; i += 4) {
    if (d[i + 3] < 128) continue;
    const k = ((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4), b = bins.get(k) || [0, 0, 0, 0];
    b[0]++; b[1] += d[i]; b[2] += d[i + 1]; b[3] += d[i + 2]; bins.set(k, b);
  }
  const out = [];
  for (const [k, b] of [...bins.entries()].sort((x, y) => y[1][0] - x[1][0] || x[0] - y[0])) {
    if (out.length >= n) break;
    const c = [Math.round(b[1] / b[0]), Math.round(b[2] / b[0]), Math.round(b[3] / b[0])];
    if (out.some((o) => Math.abs(o[0] - c[0]) + Math.abs(o[1] - c[1]) + Math.abs(o[2] - c[2]) < 96)) continue;
    out.push(c);
  }
  return out.map((c) => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`);
}
const HEX_RE = /^#[0-9a-f]{6}$/i;
/** 地の色の上の文字の色(純関数): 明るい地には黒、暗い地には白 */
export function inkOn(hex) {
  if (!HEX_RE.test(String(hex))) return '#111111';
  const v = parseInt(hex.slice(1), 16), l = (0.299 * (v >> 16) + 0.587 * ((v >> 8) & 255) + 0.114 * (v & 255)) / 255;
  return l > 0.6 ? '#111111' : '#ffffff';
}
export const LOGO_MAX = 6, DESIGN_MAX = 60, LOGO_SIZES = Object.freeze({ s: 40, m: 58, l: 76 }); // ロゴの幅(その面の幅の %)
const LOGO_ID = /^jk:logo:\d{1,16}$/;
/**
 * 印刷の1組のデザイン(純関数): color = 地の色(#rrggbb。null = 絵のいちばん多い色)・logo = ロゴの置き場の鍵(null = なし)・size = ロゴの大きさ(s / m / l)・
 * text = 題名の文字を入れるか・inner = バックインレイの内側('art' = 絵 / 'color' = 単色)
 */
export function normalizeDesign(raw) {
  const o = isObj(raw) ? raw : {};
  return { color: HEX_RE.test(String(o.color)) ? String(o.color).toLowerCase() : null, logo: LOGO_ID.test(String(o.logo)) ? o.logo : null, size: Object.hasOwn(LOGO_SIZES, o.size) ? o.size : 'm', text: o.text !== false, inner: o.inner === 'color' ? 'color' : 'art' };
}
/** 端末に覚える印刷の控えlocal.jacketPrint(純関数): designs(アルバムのid → デザイン・新しい60件)・logos(ロゴの鍵・6つまで)。無くなったロゴを指すデザインはロゴなしに */
export function normalizePrintState(raw) {
  const o = isObj(raw) ? raw : {}, logos = [...new Set((Array.isArray(o.logos) ? o.logos : []).filter((x) => LOGO_ID.test(String(x))))].slice(-LOGO_MAX), designs = {};
  for (const [id, d] of Object.entries(isObj(o.designs) ? o.designs : {}).filter(([id]) => /^\d{1,24}$/.test(id)).slice(-DESIGN_MAX)) { const x = normalizeDesign(d); designs[id] = logos.includes(x.logo) ? x : { ...x, logo: null }; }
  return { designs, logos };
}
/** YouTubeで探す語(純関数): 「アーティストアルバム名」 */
export const youtubeQuery = (it) => [it?.artist, it?.name].filter(Boolean).join(' ').slice(0, 200);
/** YouTubeの検索結果のURL(純関数): plat = 'ios' / 'android' / 'other'・app = アプリで開くか */
export function youtubeUrl(query, app = true, plat = 'other') {
  const path = `www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
  if (app && plat === 'ios') return `youtube://${path}`;
  if (app && plat === 'android') return `intent://${path}#Intent;package=com.google.android.youtube;scheme=https;S.browser_fallback_url=${encodeURIComponent(`https://${path}`)};end`;
  return `https://${path}`;
}
/** 保存するときのファイルの名前(純関数): 「アーティスト - アルバム名.jpg」。ファイルの名前に使えない字は_に */
export function fileName(it) {
  const base = [it?.artist, it?.name].filter(Boolean).join(' - ').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80);
  return `${base || 'jacket'}.jpg`;
}
/** 探す(副作用: fetch)。termが空なら空の一覧 */
export async function search(term, opts = {}) {
  if (!str(term, 100)) return [];
  const r = await fetch(searchUrl(term, opts));
  if (!r.ok) throw new Error(`jacket ${r.status}`);
  return parseResults(await r.json());
}
/**
 * いくつかの語の結果を混ぜる(純関数・v0.99.1・実機FB「Timeで始まるジャケットが10個以上続いた」):
 * 語ごとにper枚だけ取り、1枚ずつ順ぐりに並べる(同じ語のジャケットが隣り合わない)。重複とseen(見たidのSet)は除く
 */
export function mixBatches(lists, per = PER_SEED, seen = null) {
  const used = new Set(), cols = (Array.isArray(lists) ? lists : []).map((l) => { const out = []; for (const x of (Array.isArray(l) ? l : [])) { if (out.length >= per) break; if (!x || used.has(x.id) || (seen && seen.has(x.id))) continue; used.add(x.id); out.push(x); } return out; });
  const out = [];
  for (let i = 0; i < per; i++) for (const c of cols) if (c[i]) out.push(c[i]);
  return out;
}
/**
 * ランダムの1回分を取る(副作用: fetch): 語をn個(かぶらないように)えらび、それぞれずらした所から取って混ぜてからmixBatches。
 * ずらした所に無ければ先頭から取り直す。1つの語が失敗してもほかの語の分は返す(ぜんぶ失敗なら投げる)
 */
export async function randomBatch({ words = [], country = 'JP', seen = null, rand = Math.random, n = SEEDS_PER_FILL } = {}) {
  const seeds = [];
  for (let i = 0; i < n * 4 && seeds.length < n; i++) { const s = pickSeed(words, rand); if (!seeds.some((x) => x.term === s.term)) seeds.push(s); }
  const res = await Promise.allSettled(seeds.map(async (seed) => {
    let list = await search(seed.term, { country, offset: seed.offset });
    if (!list.length && seed.offset) list = await search(seed.term, { country });
    return shuffle(list, rand);
  }));
  if (res.every((r) => r.status === 'rejected')) throw res[0] ? res[0].reason : new Error('jacket');
  return mixBatches(res.filter((r) => r.status === 'fulfilled').map((r) => r.value), PER_SEED, seen);
}
