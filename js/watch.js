// merihari ─ watch.js: 端末(merihari-watch・M5Stackの腕時計型の端末)への受け渡しファイルwatch-digest.encの中身と暗号化(v0.103・F31・任意・FEATURES.WATCHで隔離・既定は使わない)。
// 何もimportしない。副作用は暗号化(crypto.subtle)とnewKeyの乱数だけ。Driveへの読み書きはsync.jsがする。
// 方式(merihari-watchの設計メモ§4-3・案B・2026-11-20ユーザー判断): 端末はmerihari.encを読まず、書かない。メリハリが同期のたびに、端末が見る分だけを小さいファイルに書く。
//   端末は2026-11-25に「見るだけ」になった(ユーザー判断)。端末 → メリハリ(watch-inbox.enc)は作らない。メリハリ → 端末の片道だけ。
//   v0.106・F31-6: 端末のアシスタントの絵(表情ごとにwatch-face-<名前>.enc・466×466のJPEGを端末の鍵で暗号化)。どの絵があるかは受け渡しファイルのfacesに載せる(settings.watch.faces)。
// 鍵(v0.103・Claudeの判断。ユーザーの確認はまだ): **端末だけの鍵**(乱数32バイト・16進64字)をメリハリが作り、settings.watch.keyに置く(merihari.encの中 = 暗号化されて同期される)。
//   同期用のパスフレーズやmerihari.encの鍵は端末に入れない。だから端末をなくしても、読まれうるのは受け渡しファイルの中身(タスクの名前・予定・カテゴリ)だけ。鍵は作り直せる。
//   PBKDF2は使わない(乱数の鍵なので引き延ばしは要らない。端末で60万回を回さずに済む)。
// 形式はdocs/watch-digest-format.md(version 1)。変えるときはDIGEST_VERSIONを上げ、あの文書と端末の側(merihari-watchのlib/mh_core)をそろえる。
// 約束: カレンダーの予定(busy)の中身は載せない(メリハリは持っていない)。載せる「予定」は自分で置いた予定(planBlocks)だけ。
export const DIGEST_FILE = 'watch-digest.enc';
export const DIGEST_VERSION = 1;
export const DIGEST_APP = 'merihari-watch-digest';
export const TASK_MAX = 40, PLAN_MAX = 40, CAT_MAX = 60, NAME_MAX = 60, DAYS_AHEAD = 7;
/** 端末のアシスタントの絵(v0.106・F31-6): 表情の名前(端末の側のファイル名とそろえる)・画面での呼び名・大きさ(端末の画面は466×466の円)・1枚の上限 */
export const FACES = Object.freeze(['normal', 'happy', 'surprise', 'sleepy']);
export const FACE_LABEL = Object.freeze({ normal: 'ふだん', happy: 'うれしい', surprise: 'おどろき', sleepy: 'ねむい' });
export const FACE_SIZE = 466, FACE_MAX_BYTES = 120000;
export const faceFile = (name) => (FACES.includes(name) ? `watch-face-${name}.enc` : null);
/** 端末のホームの方式(v0.109・F31-7): face = アシスタントの絵(表情4つ・さわるとセリフ)/ gallery = お気に入りの絵(毎朝ちがう絵・セリフなし) */
export const MODES = Object.freeze(['face', 'gallery']);
/** お気に入りの絵: Driveに置く上限(PIC_MAX)と、端末が1日に取る枚数(PICS_PER_DAY) */
export const PIC_MAX = 24, PICS_PER_DAY = 8;
/** Driveに置く絵を、お気に入りぜんたいからえらび直す間隔(日)。24枚÷ 1日8枚 = 3日で一巡する */
export const PIC_ROTATE_DAYS = 3;
const PICKEY_RE = /^[0-9a-f]{8}$/;
/** お気に入りのid → 絵のファイルの鍵(FNV-1aの16進8字)。純関数 */
export function picKey(id) {
  const s = String(id);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i) & 0xff; h = Math.imul(h, 0x01000193) >>> 0; h ^= s.charCodeAt(i) >>> 8; h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}
export const picFile = (key) => (PICKEY_RE.test(String(key)) ? `watch-pic-${key}.enc` : null);
const SIG_RE = /^\d{1,9}:[0-9a-f]{8}$/;
const KEY_RE = /^[0-9a-f]{64}$/;
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const alive = (x) => isObj(x) && !x.deletedAt;
const cut = (v, n = NAME_MAX) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const plusDays = (key, n) => { const [y, m, d] = key.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };

/** 設定settings.watchを正規化(純関数): enabled(既定は切)・key(16進64字。無ければnull)・faces(Driveに置いた絵の控え: 表情 → { at, size, sig }。鍵が無ければ空) */
export function normalizeWatch(raw) {
  const o = isObj(raw) ? raw : {};
  const key = typeof o.key === 'string' && KEY_RE.test(o.key) ? o.key : null;
  const faces = {};
  if (key && isObj(o.faces)) for (const n of FACES) {
    const f = o.faces[n];
    if (isObj(f) && typeof f.sig === 'string' && SIG_RE.test(f.sig) && Number.isFinite(f.size) && f.size > 0 && f.size <= FACE_MAX_BYTES) faces[n] = { at: typeof f.at === 'string' ? f.at.slice(0, 40) : '', size: Math.round(f.size), sig: f.sig };
  }
  const pics = {};
  if (key && isObj(o.pics)) for (const k of Object.keys(o.pics).filter((x) => PICKEY_RE.test(x)).sort().slice(0, PIC_MAX)) {
    const f = o.pics[k];
    if (isObj(f) && typeof f.sig === 'string' && SIG_RE.test(f.sig) && Number.isFinite(f.size) && f.size > 0 && f.size <= FACE_MAX_BYTES) pics[k] = { at: typeof f.at === 'string' ? f.at.slice(0, 40) : '', size: Math.round(f.size), sig: f.sig, ...(typeof f.c === 'string' && /^\d{1,3},\d{1,3}$/.test(f.c) ? { c: f.c } : {}) };
  }
  const pool = isObj(o.pool) && DATE_RE.test(String(o.pool.at)) && Array.isArray(o.pool.ids) ? { at: o.pool.at, ids: [...new Set(o.pool.ids.filter((x) => typeof x === 'string' && x.length > 0 && x.length <= 40))].slice(0, PIC_MAX) } : null;
  return { enabled: o.enabled === true, key, faces, mode: o.mode === 'gallery' ? 'gallery' : 'face', pics, pool: key ? pool : null };
}
/**
 * 端末に渡す絵の組(v0.111・F31-8): お気に入りぜんたい(何枚あってもよい)から、PIC_ROTATE_DAYS日ごとにランダムにmax枚をえらび直す。純関数(rnd() = 0以上1未満の乱数)。
 * pool = いまの組{ at:'YYYY-MM-DD', ids:[お気に入りのid] } | null。戻り値{ pool, list:[お気に入り](組の順), changed }。
 * えらび直すのは、組が無い・日数が過ぎたとき。それまでは、★が外れた絵だけを組から抜き、足りなくなった分をほかのお気に入りからランダムに足す
 */
export function picPool(favs, pool, today, rnd = Math.random, max = PIC_MAX, days = PIC_ROTATE_DAYS) {
  const all = (Array.isArray(favs) ? favs : []).filter((f) => isObj(f) && typeof f.id === 'string');
  const byId = new Map(all.map((f) => [f.id, f]));
  const shuffle = (xs) => { const a = [...xs]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const dn = (k) => { const [y, m, d] = String(k).split('-').map(Number); return Math.round(Date.UTC(y, m - 1, d) / 86400000); };
  const fresh = !isObj(pool) || !DATE_RE.test(String(pool.at)) || !DATE_RE.test(String(today)) || dn(today) - dn(pool.at) >= days || dn(today) < dn(pool.at);
  let ids, at;
  if (fresh) { ids = shuffle(all.map((f) => f.id)).slice(0, max); at = DATE_RE.test(String(today)) ? today : '1970-01-01'; }
  else {
    ids = pool.ids.filter((id) => byId.has(id)).slice(0, max); at = pool.at;
    if (ids.length < Math.min(max, all.length)) { const have = new Set(ids); ids = [...ids, ...shuffle(all.map((f) => f.id).filter((id) => !have.has(id))).slice(0, max - ids.length)]; }
  }
  const changed = fresh ? !(isObj(pool) && pool.at === at && JSON.stringify(pool.ids) === JSON.stringify(ids)) : JSON.stringify(pool.ids) !== JSON.stringify(ids);
  return { pool: { at, ids }, list: ids.map((id) => byId.get(id)), changed };
}
/**
 * お気に入りの絵の段取り(純関数): favs = 端末に渡す組(picPoolのlist)・pics = Driveに置いてある絵の控え。頭からmax枚を端末に渡す。
 * 戻り値{ want:[{ key, fav }], add:[{ key, fav }](まだ置いていない), drop:[key](もう要らない) }
 */
export function picPlan(favs, pics, max = PIC_MAX) {
  const want = [], seen = new Set();
  for (const f of Array.isArray(favs) ? favs : []) { if (!isObj(f) || !f.id) continue; const key = picKey(f.id); if (seen.has(key)) continue; seen.add(key); want.push({ key, fav: f }); if (want.length >= max) break; }
  const have = isObj(pics) ? pics : {};
  return { want, add: want.filter((w) => !have[w.key] || (have[w.key].c || '') !== cropMark(w.fav.crop)), drop: Object.keys(have).filter((k) => !seen.has(k)).sort() };
}
/** バイト列の指紋(純関数・「長さ:FNV-1aの16進8字」)。絵が替わったかを端末が見分ける */
export function bytesSig(u8) {
  let h = 0x811c9dc5;
  for (let i = 0; i < u8.length; i++) { h ^= u8[i]; h = Math.imul(h, 0x01000193) >>> 0; }
  return `${u8.length}:${h.toString(16).padStart(8, '0')}`;
}
/** 絵を切り抜く範囲(純関数): w×hの画像のまん中から正方形を取る。{ sx, sy, side } */
export function faceCrop(w, h, x = 0.5, y = 0.5) { // x・y(v0.110): 切り抜く位置(0〜1。まん中は0.5)
  const side = Math.max(1, Math.min(Math.round(+w) || 1, Math.round(+h) || 1));
  const at = (v) => (Number.isFinite(+v) ? Math.max(0, Math.min(1, +v)) : 0.5);
  return { sx: Math.max(0, Math.round(((+w || side) - side) * at(x))), sy: Math.max(0, Math.round(((+h || side) - side) * at(y))), side };
}
/** 切り抜きの位置の印(控えに残して、位置を変えたら絵を作り直す)。まん中は''。純関数 */
export const cropMark = (c) => (isObj(c) && Number.isFinite(c.x) && Number.isFinite(c.y) && !(c.x === 0.5 && c.y === 0.5) ? `${Math.round(c.x * 100)},${Math.round(c.y * 100)}` : '');
const hex = (u8) => Array.from(u8, (b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (s) => Uint8Array.from(s.match(/../g), (h) => parseInt(h, 16));
/** 端末だけの鍵を作る(乱数32バイト → 16進64字) */
export const newKey = () => hex(crypto.getRandomValues(new Uint8Array(32)));
/** 鍵の見せ方(純関数): 4字ごとに区切る(端末へ入れるときに見比べやすいように) */
export const showKey = (key) => (typeof key === 'string' ? key.replace(/(.{4})(?=.)/g, '$1 ') : '');

/**
 * 受け渡しの中身を作る(純関数): data = メリハリのデータ・today = 今日の日付(1日の切れ目を考えた日)・nowISO = 書いた時刻。
 * 戻り値{ v, app, at, day, dayStart, categories:[{ id, name, color, work }], tasks:[{ id, name, deadline, cat }], plans:[{ date, start, end, name, cat }], place:{ name, lat, lon } | null, faces:{表情: { at, size, sig } } }
 *   faces(v0.106): Driveに置いてあるアシスタントの絵(watch-face-<表情>.enc)。端末はsigが前と違うものだけを取り、ここに無い表情は内蔵の絵に戻す
 *   categories: 使っているカテゴリ(非表示を除く・並びの順)。work = 作業に数える種別か
 *   tasks: 済んでいない期限つきのタスク(やりたいこと・メモ・習慣は除く)のうち、期限がtoday + 7日まで(期限切れも含む)。期限の早い順・40件まで。
 *          端末はあとで読むので、「今日の分」にしぼらず期限を付けて渡す(今日かどうかは端末の時計で決める)
 *   plans: 自分で置いた予定(planBlocks)の今日と明日の分。名前はメモ → タスクの名前 → カテゴリの名前
 *   place: 天気を見る場所(設定 › 天気と服装の先頭の地域。使っていなければnull)
 */
export function buildDigest(data, today, nowISO) {
  const d = isObj(data) ? data : {}, s = isObj(d.settings) ? d.settings : {};
  const day = DATE_RE.test(String(today)) ? today : '1970-01-01';
  const kinds = Array.isArray(s.kinds) ? s.kinds : [];
  const cats = (Array.isArray(s.categories) ? s.categories : []).filter((c) => isObj(c) && typeof c.id === 'string' && !c.archived)
    .sort((a, b) => ((+a.order || 0) - (+b.order || 0)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).slice(0, CAT_MAX);
  const catName = (id) => cut(cats.find((c) => c.id === id)?.name);
  const tasks = isObj(d.tasks) ? d.tasks : {};
  const limit = plusDays(day, DAYS_AHEAD);
  const tk = Object.values(tasks).filter((t) => alive(t) && !t.doneAt && t.kind !== 'wish' && t.kind !== 'memo' && !t.repeat && typeof t.deadline === 'string' && DATE_RE.test(t.deadline.slice(0, 10)) && t.deadline.slice(0, 10) <= limit && cut(t.name))
    .sort((a, b) => (a.deadline < b.deadline ? -1 : a.deadline > b.deadline ? 1 : String(a.id) < String(b.id) ? -1 : 1)).slice(0, TASK_MAX)
    .map((t) => ({ id: String(t.id).slice(0, 80), name: cut(t.name), deadline: t.deadline.slice(0, 16), cat: typeof t.categoryId === 'string' ? t.categoryId : null }));
  const tmr = plusDays(day, 1);
  const pl = Object.values(isObj(d.planBlocks) ? d.planBlocks : {}).filter((p) => alive(p) && (p.date === day || p.date === tmr) && typeof p.start === 'string' && typeof p.end === 'string')
    .sort((a, b) => (a.date + a.start < b.date + b.start ? -1 : a.date + a.start > b.date + b.start ? 1 : String(a.id) < String(b.id) ? -1 : 1)).slice(0, PLAN_MAX)
    .map((p) => ({ date: p.date, start: p.start, end: p.end, name: cut(p.note) || cut(alive(tasks[p.taskId]) ? tasks[p.taskId].name : '') || catName(p.categoryId) || '予定', cat: typeof p.categoryId === 'string' ? p.categoryId : null }));
  const w = normalizeWatch(s.watch);
  const r = isObj(s.weather) && s.weather.enabled && Array.isArray(s.weather.regions) ? s.weather.regions[0] : null;
  const place = isObj(r) && Number.isFinite(r.lat) && Number.isFinite(r.lon) ? { name: cut(r.name), lat: r.lat, lon: r.lon } : null;
  return {
    v: DIGEST_VERSION, app: DIGEST_APP, at: String(nowISO || '').slice(0, 40), day, dayStart: typeof s.dayStart === 'string' ? s.dayStart : '00:00',
    categories: cats.map((c) => ({ id: c.id, name: cut(c.name), color: typeof c.color === 'string' ? c.color.slice(0, 20) : '', work: !!kinds.find((k) => isObj(k) && k.id === c.kind)?.work })),
    tasks: tk, plans: pl, place, faces: w.faces,
    mode: w.mode, perDay: PICS_PER_DAY, pics: Object.keys(w.pics).sort().map((k) => ({ id: k, size: w.pics[k].size, sig: w.pics[k].sig })), // v0.109・F31-7: お気に入りの絵(端末は毎朝この中からperDay枚を取る)
  };
}
/** 中身の指紋(純関数): 書いた時刻atを除いた中身から。前に書いたものと同じなら書き直さない(sync.js) */
export function digestSig(digest) {
  const s = JSON.stringify({ ...digest, at: '' });
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return `${s.length}:${h.toString(16).padStart(8, '0')}`;
}

const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const importKey = (key) => { if (!KEY_RE.test(String(key))) throw new Error('端末の鍵の形が違います'); return crypto.subtle.importKey('raw', unhex(key), 'AES-GCM', false, ['encrypt', 'decrypt']); };
/**
 * 暗号化(AES-256-GCM・IV 12バイト・追加の認証データなし)。戻り値はJSONの文字列{ v, app:'merihari-watch', alg:'A256GCM', iv, ct }(iv・ctはbase64)。
 * ctの終わりの16バイトが認証の印(タグ)。平文はUTF-8のJSON(圧縮しない)
 */
export async function seal(obj, key) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await importKey(key), new TextEncoder().encode(JSON.stringify(obj)));
  return JSON.stringify({ v: 1, app: 'merihari-watch', alg: 'A256GCM', iv: b64(iv), ct: b64(new Uint8Array(ct)) });
}
/**
 * バイト列(アシスタントの絵 = JPEG)の暗号化(v0.106・F31-6)。外側はsealと同じJSONにkind:'face'とtypeを足したもの。平文はJPEGのバイト列そのまま
 */
export async function sealBytes(u8, key, type = 'image/jpeg') {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await importKey(key), u8);
  return JSON.stringify({ v: 1, app: 'merihari-watch', alg: 'A256GCM', kind: 'face', type, iv: b64(iv), ct: b64(new Uint8Array(ct)) });
}
/** sealBytesの復号(テストと、端末の側の手本)。Uint8Arrayを返す */
export async function openBytes(txt, key) {
  let o;
  try { o = JSON.parse(txt); } catch { throw new Error('受け渡しファイルの形式が不正です'); }
  if (!isObj(o) || o.v !== 1 || o.alg !== 'A256GCM' || o.kind !== 'face' || typeof o.iv !== 'string' || typeof o.ct !== 'string') throw new Error('受け渡しファイルの形式が不正です');
  const k = await importKey(key);
  try { return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(o.iv) }, k, unb64(o.ct))); } catch { throw new Error('復号できません。端末の鍵が違う可能性があります'); }
}
/** 復号(テストと、端末の側の手本)。形や鍵が合わなければ投げる */
export async function open(txt, key) {
  let o;
  try { o = JSON.parse(txt); } catch { throw new Error('受け渡しファイルの形式が不正です'); }
  if (!isObj(o) || o.v !== 1 || o.alg !== 'A256GCM' || typeof o.iv !== 'string' || typeof o.ct !== 'string') throw new Error('受け渡しファイルの形式が不正です');
  const k = await importKey(key);
  try { return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(o.iv) }, k, unb64(o.ct)))); } catch { throw new Error('復号できません。端末の鍵が違う可能性があります'); }
}
