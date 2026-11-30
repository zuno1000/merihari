// merihari ─ sync.js: 端末側暗号化(PBKDF2-SHA256 310,000回 → AES-256-GCM)・Drive appDataFolder・マージ(仕様書F7・§8.2)。
// mergeは純関数で対称(merge(a,b) ≡ merge(b,a))。testsで固定する。
import * as store from './store.js';
import { normalizeAfterMerge, alignToCut } from './log.js';
import { dayCut, effectiveDay, dateKey, minuteOfDay } from './time.js';
import * as watch from './watch.js'; // v0.103・F31: 端末(merihari-watch)への受け渡しファイル
import { FEATURES } from './features.js';
import { gfetch, getToken, isConnected, savedToken, loadGis, quietOn } from './google.js';
import { el, sheet, toast } from './ui.js';
import * as passkey from './passkey.js';

export const DRIVE_FILE = 'merihari.enc';
const PASS_KEY = 'merihari.pass';
const AUTO_INTERVAL_MS = 5 * 60000;  // F7-3: 前回から5分以上
const TOMBSTONE_DAYS = 60;           // F5-4

// ---- 暗号化 ----
/** Uint8Array → base64。v0.21.2: スプレッド(fromCharCode(...u8))は引数の上限(Safariは数万)を超えるとRangeError「Maximum call stack size exceeded」になる(記録・日記・お金が増えて暗号文が大きくなった端末で同期が落ちた)。32Kずつに分けて変換する */
const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const ITERATIONS = 600000; // §8.2。v0.25: 310,000 → 600,000(OWASP 2023のSHA-256推奨)。kdfに回数を埋めるので古いファイルはそのまま読める
/**
 * パスフレーズの簡易チェック(v0.25・レビューB-2・純関数)。問題があればその説明、無ければnull。
 * 8文字未満・同じ文字の繰り返し・連番(1234…/abcd…/qwerty)・推測されやすい言葉を弾く。12文字以上をおすすめ(強制はしない)
 */
export function passIssue(p) {
  const s = String(p || '');
  if (s.length < 8) return '8文字以上にしてください';
  if (/^(.)\1+$/.test(s)) return '同じ文字の繰り返しは避けてください';
  const low = s.toLowerCase();
  const seqs = ['0123456789', 'abcdefghijklmnopqrstuvwxyz', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
  if (seqs.some((q) => q.includes(low) || [...q].reverse().join('').includes(low))) return '並びの数字・文字は避けてください';
  if (['password', 'passphrase', 'merihari', 'iloveyou', 'letmein', 'welcome1'].some((w) => low.replace(/[0-9!@#$%^&*._-]/g, '') === w.replace(/[0-9]/g, ''))) return '推測されやすい言葉は避けてください';
  return null;
}
async function deriveKey(pass, salt, iterations = ITERATIONS) {
  const km = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, km, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
/** 鍵(deriveKeyの結果)で暗号化したJSON文字列。saltはその鍵を作ったときのsalt(base64) */
async function sealWith(obj, key, salt, iterations, hint = '') {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(obj)));
  return JSON.stringify({ v: 1, app: 'merihari', kdf: `PBKDF2-SHA256-${iterations}`, hint: String(hint || '').slice(0, 80), salt, iv: b64(iv), ct: b64(new Uint8Array(ct)) });
}
/** objを暗号化したJSON文字列。hintは平文(秘密でない短文)。iterationsはテスト用(既定600,000)。salt(base64・v0.91)を渡すとそのsaltを使う(渡さなければ新しく作る) */
export async function encrypt(obj, pass, hint = '', { iterations = ITERATIONS, salt = null } = {}) {
  const sb = salt || b64(crypto.getRandomValues(new Uint8Array(16)));
  return sealWith(obj, await deriveKey(pass, unb64(sb), iterations), sb, iterations, hint);
}
const MAX_FILE_BYTES = 8 * 1024 * 1024;
/** 同期ファイルの外側を読む(v0.91): { salt, iv, ct, iterations }。形が合わなければ投げる */
export function parseFile(txt) {
  if (typeof txt !== 'string' || txt.length > MAX_FILE_BYTES) throw new Error('同期ファイルが大きすぎます');
  let o;
  try { o = JSON.parse(txt); } catch { throw new Error('同期ファイルの形式が不正です'); }
  if (!o || o.v !== 1 || typeof o.salt !== 'string' || typeof o.iv !== 'string' || typeof o.ct !== 'string') throw new Error('同期ファイルの形式が不正です');
  const iterations = +(/^PBKDF2-SHA256-(\d+)$/.exec(o.kdf || '')?.[1]) || ITERATIONS;
  if (iterations < 1000 || iterations > 5000000) throw new Error('同期ファイルの形式が不正です');
  return { salt: o.salt, iv: o.iv, ct: o.ct, iterations };
}
async function openWith(head, key) {
  try {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(head.iv) }, key, unb64(head.ct));
    return JSON.parse(new TextDecoder().decode(pt));
  } catch { throw new Error('復号できません。パスフレーズが違う可能性があります'); }
}
export async function decrypt(txt, pass) {
  const head = parseFile(txt);
  return openWith(head, await deriveKey(pass, unb64(head.salt), head.iterations));
}

// ---- この端末の鍵(v0.91・実機FB「開くたびに同期の確認が出て数秒操作できない。裏で完全に動かせるならそうして」)----
// パスフレーズそのものはこれまでどおり保存しない。パスフレーズから作った鍵(取り出せない形のCryptoKey = 中身をスクリプトから読めない)を、
// その鍵を作ったsaltと一緒にIndexedDBにしまう。同期ファイルのsaltを上げるたびに変えず引き継ぐので、次に開いたときはパスフレーズなしで開ける。
// 別の端末(古い版)が新しいsaltで上げていたら合わなくなる → そのときだけパスフレーズ(かパスキー)を聞いて覚え直す。「静かに同期する」を切ると消す。
const KEY_DB = 'merihari-keys';
function keyStore(mode, fn) {
  return new Promise((res, rej) => {
    let rq;
    try { rq = indexedDB.open(KEY_DB, 1); } catch (e) { rej(e); return; }
    rq.onupgradeneeded = () => { rq.result.createObjectStore('k'); };
    rq.onerror = () => rej(rq.error);
    rq.onsuccess = () => {
      const db = rq.result;
      let out;
      try { const tx = db.transaction('k', mode); out = fn(tx.objectStore('k')); tx.oncomplete = () => { db.close(); res(out ? out.result : undefined); }; tx.onerror = tx.onabort = () => { db.close(); rej(tx.error); }; } catch (e) { db.close(); rej(e); }
    };
  });
}
let devKey = null, keyLoading = null, needPass = false; // devKey = { key, salt, iterations } / needPass = 覚えた鍵が同期ファイルに合わなかった(パスフレーズを聞き直す)
/** 覚えた鍵を読む(1度だけ・main.jsが起動時に呼ぶ) */
export function loadKey() {
  if (!keyLoading) keyLoading = (quietOn() ? keyStore('readonly', (s) => s.get('sync')).then((v) => { devKey = v && v.key && typeof v.salt === 'string' && v.iterations > 0 ? v : null; }) : Promise.resolve()).catch((e) => { console.warn('key load', e); });
  return keyLoading;
}
const markKey = (on) => { if (!!store.state.local.hasDevKey !== on) { store.state.local.hasDevKey = on; store.saveLocal(); } };
async function rememberKey(k) { devKey = k; needPass = false; try { await keyStore('readwrite', (s) => s.put(k, 'sync')); markKey(true); } catch (e) { console.warn('key save', e); } }
export async function forgetKey() { devKey = null; needPass = false; markKey(false); try { await keyStore('readwrite', (s) => s.delete('sync')); } catch (e) { console.warn('key delete', e); } }
export const hasDeviceKey = () => !!devKey;
/** 鍵の選び方(純関数): 同期ファイルの外側(head | null)と覚えた鍵(dk | null)・パスフレーズの有無 → 'device'(覚えた鍵で開ける)| 'pass'(パスフレーズから作る)| 'ask'(聞く) */
export function keyPlan(head, dk, hasPass) {
  const fits = !!dk && (!head || (head.salt === dk.salt && head.iterations === dk.iterations));
  return fits ? 'device' : hasPass ? 'pass' : 'ask';
}
export function readHint(txt) { try { const h = JSON.parse(txt).hint; return typeof h === 'string' ? h.slice(0, 80) : ''; } catch { return ''; } }

// ---- マージ(純関数・対称) ----
const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
const str = (x) => JSON.stringify(x);
/**
 * 時刻の印の比較(v0.25・レビューA-1): updatedAtはstore.nowISO()のローカルオフセット付き('2026-10-27T09:00:00+09:00')。
 * 文字列のまま大小比較すると、端末のタイムゾーンが違う(旅行中・PCがUTC)とき実時刻と逆転して古い方が勝つ。
 * ISO 8601の日時ならDate.parseの数値で比べ、それ以外(版番号・'1'+日時の合成キー)は従来どおり文字列で比べる。
 */
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const ts = (s) => (typeof s === 'string' && ISO_RE.test(s) ? Date.parse(s) : NaN);
/** aがbより新しければ正、古ければ負、同じなら0。片方だけ日時なら日時を新しいとみなす */
export function cmpStamp(a, b) {
  const ta = ts(a), tb = ts(b);
  if (!Number.isNaN(ta) && !Number.isNaN(tb)) return ta === tb ? 0 : ta > tb ? 1 : -1;
  const sa = a || '', sb = b || '';
  return sa === sb ? 0 : sa > sb ? 1 : -1;
}
const later = (a, b) => (cmpStamp(a, b) >= 0 ? a : b);
/** 決定的に片方を選ぶ: キーの値が新しい(大きい)ほう、同点ならJSON文字列が大きいほう */
function pick(a, b, keyOf) {
  if (a == null) return b;
  if (b == null) return a;
  const c = cmpStamp(keyOf(a) || '', keyOf(b) || '');
  if (c !== 0) return c > 0 ? a : b;
  return str(a) >= str(b) ? a : b;
}
function mergeById(ca, cb, keyOf, fresh) {
  const out = {};
  for (const id of [...new Set([...Object.keys(ca || {}), ...Object.keys(cb || {})])].filter((k) => !['__proto__', 'constructor', 'prototype'].includes(k)).sort()) {
    const a = fresh(ca?.[id]) ? ca[id] : null, b = fresh(cb?.[id]) ? cb[id] : null;
    const p = pick(a, b, keyOf);
    if (p != null) out[id] = p;
  }
  return out;
}
/**
 * 2つのmerihariデータをマージ(F7-4)。
 * entries/tasks/plansはidごとにupdatedAtのLWW(同点は内容で決定的)。削除はtombstone。settingsはsettingsUpdatedAt。
 * reportsは確定済みを優先。ledgerは値で決定的。meta.resetAtの世代より古いレコードは落とす(端末データ消去の伝播)。未知キーは保持。
 */
export function merge(a, b) {
  a = store.migrate(a); b = store.migrate(b);
  const resetAt = later(a.meta.resetAt, b.meta.resetAt) || null;
  const fresh = (rec) => rec != null && (!resetAt || cmpStamp(rec.updatedAt || rec.finalizedAt || '', resetAt) >= 0);
  const out = {};
  // 未知のトップレベルキーも決定的に残す
  const known = new Set(['schema', 'settings', 'entries', 'tasks', 'plans', 'reports', 'ledger', 'diary', 'money', 'wants', 'recurring', 'drinks', 'shopping', 'busyNotes', 'planBlocks', 'kiai', 'bgm', 'feed', 'vocab', 'jacket', 'meta']);
  for (const k of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) if (!known.has(k)) out[k] = pick(a[k], b[k], () => '');
  out.schema = Math.max(+a.schema || 1, +b.schema || 1);
  const sa = fresh({ updatedAt: a.settings.settingsUpdatedAt }) || !resetAt ? a.settings : null;
  const sb = fresh({ updatedAt: b.settings.settingsUpdatedAt }) || !resetAt ? b.settings : null;
  out.settings = mergeSettings(sa, sb);
  out.entries = mergeById(a.entries, b.entries, (r) => r.updatedAt, fresh);
  out.tasks = mergeById(a.tasks, b.tasks, (r) => r.updatedAt, fresh);
  out.plans = mergeById(a.plans, b.plans, (r) => r.updatedAt || r.generatedAt, fresh);
  out.reports = mergeById(a.reports, b.reports, (r) => (r.finalizedAt ? '1' + r.finalizedAt : '0'), fresh);
  out.ledger = mergeById(a.ledger, b.ledger, (r) => `${String(r.workMin || 0).padStart(6, '0')}${String(r.usableMin || 0).padStart(6, '0')}`, () => true);
  out.diary = mergeById(a.diary, b.diary, (r) => r.updatedAt, fresh); // v0.18: 日記は日付ごとにupdatedAtのLWW
  out.money = mergeById(a.money, b.money, (r) => r.updatedAt, fresh); // v0.19: お金はidごとにupdatedAtのLWW
  out.wants = mergeById(a.wants, b.wants, (r) => r.updatedAt, fresh); // v0.20: ほしいもの
  out.recurring = mergeById(a.recurring, b.recurring, (r) => r.updatedAt, fresh); // v0.47: 定期(F10-10・idごとのLWW)
  out.busyNotes = mergeById(a.busyNotes, b.busyNotes, (r) => r.updatedAt, fresh); // v0.22: 予定のメモ(日付:開始分ごとのLWW)
  out.planBlocks = mergeById(a.planBlocks, b.planBlocks, (r) => r.updatedAt, fresh); // v0.23: 予定(idごとのLWW・記録と同じ)
  out.kiai = mergeById(a.kiai, b.kiai, (r) => r.updatedAt, fresh); // v0.25: 気合(F13・idごとのLWW)
  out.bgm = mergeById(a.bgm, b.bgm, (r) => r.updatedAt, fresh); // v0.32: 聞いたBGM(F16・動画idごとのLWW)
  out.feed = mergeById(a.feed, b.feed, (r) => r.updatedAt, fresh); // v0.34: 記事の印(F17・記事idごとのLWW)
  out.drinks = mergeById(a.drinks, b.drinks, (r) => r.updatedAt, fresh); // v0.51: 飲んだもの(F19・idごとのLWW。写真は端末内で同期しない)
  out.shopping = mergeById(a.shopping, b.shopping, (r) => r.updatedAt, fresh); // v0.52: 買い物(F20)
  out.vocab = mergeById(a.vocab, b.vocab, (r) => r.updatedAt, fresh); // v0.85: 英単語の進み(F27・語ごと / 日ごとのLWW = 最後に解いた端末の進み)
  out.jacket = mergeById(a.jacket, b.jacket, (r) => r.updatedAt, fresh); // v0.102: ジャケットのお気に入り(F29-9・アルバムのidごとのLWW)
  out.meta = {
    ...pick(a.meta, b.meta, () => ''),
    resetAt,
    lastSyncAt: later(a.meta.lastSyncAt, b.meta.lastSyncAt) || null,
    setupAt: [a.meta.setupAt, b.meta.setupAt].filter(Boolean).sort()[0] || null,
    appVersion: later(a.meta.appVersion, b.meta.appVersion) || null,
  };
  return out;
}

/**
 * 設定のマージ(v0.15.7・F7-4改): 作業時間帯などのスカラーはsettingsUpdatedAtの新しい方(従来)。
 * カテゴリ・種別・配色セットはidごとに統合する: 片側にしか無いものは残す(初期設定だけの端末と同期しても消えない)、
 * 両側にあればupdatedAtの新しい方、無ければ「既定のまま」でない方(カスタマイズした方)、それも同じならsettingsUpdatedAtの勝者。
 */
export function mergeSettings(sa, sb) {
  if (!sa && !sb) return store.defaultSettings();
  if (!sa || !sb) return sa || sb;
  const base = pick(sa, sb, (s) => s.settingsUpdatedAt || '');
  const other = base === sa ? sb : sa;
  const isDefault = (kind, x) => {
    if (kind === 'cat') { const d = store.defaultCategories().find((y) => y.id === x.id); return !!d && d.name === x.name && d.kind === x.kind && d.color === x.color && !x.archived; }
    if (kind === 'kind') { const d = store.defaultKinds().find((y) => y.id === x.id); return !!d && d.name === x.name && !!d.work === !!x.work && !!d.drift === !!x.drift; }
    if (kind === 'mcat') { const d = store.defaultMoneyCategories().find((y) => y.id === x.id); return !!d && d.name === x.name && d.color === x.color && !x.archived; }
    return false;
  };
  const mergeItems = (kind, lb, lo, sortByOrder) => {
    const out = [];
    const seen = new Set();
    const choose = (x, y) => {
      const c = cmpStamp(x.updatedAt || '', y.updatedAt || '');
      if (c !== 0) return c > 0 ? x : y;
      const dx = isDefault(kind, x), dy = isDefault(kind, y);
      if (dx !== dy) return dx ? y : x;
      return x; // どちらも同じ扱いならsettingsUpdatedAtの勝者(base)側
    };
    for (const x of lb || []) { if (!x || !x.id || seen.has(x.id)) continue; seen.add(x.id); const y = (lo || []).find((z) => z && z.id === x.id); out.push(y ? choose(x, y) : x); }
    for (const y of lo || []) { if (!y || !y.id || seen.has(y.id)) continue; seen.add(y.id); out.push(y); }
    return sortByOrder ? out.sort((p, q) => ((+p.order || 0) - (+q.order || 0)) || (p.id < q.id ? -1 : p.id > q.id ? 1 : 0)) : out;
  };
  // v0.17: スカラー設定(作業時間帯・1日の始まり・すき間・最後から数える・目標)は項目ごとにfieldStampsの新しい方。印が無ければ「既定のまま」でない方。それも同じならbase
  const dflt = store.defaultSettings();
  const out = { ...base, fieldStamps: {} };
  for (const k of store.SCALAR_FIELDS) {
    const sb = base.fieldStamps?.[k] || '', so = other.fieldStamps?.[k] || '';
    let pickBase;
    if (sb !== so) pickBase = cmpStamp(sb, so) > 0;
    else { const db = str(base[k]) === str(dflt[k]), dOther = str(other[k]) === str(dflt[k]); pickBase = db === dOther ? true : !db; }
    out[k] = pickBase ? base[k] : other[k];
    const stamp = pickBase ? sb : so;
    if (stamp) out.fieldStamps[k] = stamp;
  }
  return {
    ...out,
    categories: mergeItems('cat', base.categories, other.categories, true),
    kinds: mergeItems('kind', base.kinds, other.kinds, false),
    palettes: mergeItems('pal', base.palettes, other.palettes, false),
    moneyCategories: mergeItems('mcat', base.moneyCategories, other.moneyCategories, true), // v0.19
    palette: base.palette || other.palette || null, // 適用中の配色セットは「選んでいる方」を残す
    busyMemory: { ...(other.busyMemory || {}), ...(base.busyMemory || {}) },
  };
}

/** 60日より前に削除されたレコードを掃除(F5-4) */
export function pruneTombstones(data, nowISO, days = TOMBSTONE_DAYS) {
  const limit = new Date(nowISO).getTime() - days * 86400000; // v0.25: 数値で比べる(deletedAtはオフセット付き・limitはUTCだった)
  const out = { ...data };
  for (const k of ['entries', 'tasks', 'diary', 'money', 'wants', 'recurring', 'drinks', 'shopping', 'busyNotes', 'planBlocks', 'kiai', 'bgm', 'feed', 'vocab', 'jacket']) {
    out[k] = {};
    for (const [id, r] of Object.entries(data[k] || {})) if (!(r.deletedAt && ts(r.deletedAt) < limit)) out[k][id] = r;
  }
  return out;
}

// ---- パスフレーズ(sessionStorageのみ) ----
export const getPass = () => { try { return sessionStorage.getItem(PASS_KEY) || null; } catch { return null; } };
export const setPass = (p) => { try { sessionStorage.setItem(PASS_KEY, p); } catch { /* ignore */ } };
export const forgetPass = () => { try { sessionStorage.removeItem(PASS_KEY); } catch { /* ignore */ } };

function askPass({ hint = '', isNew = false } = {}) {
  return new Promise((res, rej) => {
    const inp = el('input.text', { type: 'password', autocomplete: 'off', placeholder: isNew ? '12文字以上がおすすめ(8文字以上)' : '8文字以上' });
    const hintIn = isNew ? el('input.text', { type: 'text', autocomplete: 'off', placeholder: '例: いつもの合言葉', maxlength: 80 }) : null;
    const pk = passkey.supported() && !passkey.enrolled() ? el('input', { type: 'checkbox', checked: true }) : null;
    let done = false;
    sheet((close) => [
      el('h2', isNew ? '同期用のパスフレーズを決める' : '同期用のパスフレーズ'),
      el('p.muted.small', isNew ? 'Driveに置く前に端末内で暗号化します。忘れると復元できません。' : 'このセッションの間だけ記憶します(閉じれば消えます)。'),
      hint && !isNew ? el('p.small', `ヒント: ${hint}`) : null,
      el('div.col', [el('label.field.col', [el('span.label', 'パスフレーズ'), inp]), hintIn ? el('label.field.col', [el('span.label', 'ヒント(平文で保存・秘密は書かない)'), hintIn]) : null,
        pk ? el('label.row.field', [pk, el('span.small', '次回からこの端末では顔認証 / パスキーで開く(パスキーの中の秘密で包んで保存)')]) : null]),
      el('div.row', [el('button.btn', { type: 'button', onclick: close }, 'やめる'),
        el('button.btn.primary.grow', { type: 'button', onclick: async () => {
          const v = inp.value;
          const issue = isNew ? passIssue(v) : (v.length < 8 ? '8文字以上にしてください' : null); // v0.25: 新しく決めるときだけ簡易チェック(既存のパスフレーズは弾かない)
          if (issue) { toast(issue); return; }
          if (pk?.checked) { try { if (!(await passkey.enroll(v))) toast('このブラウザのパスキーは対応していません(今回は手入力のみ)'); } catch (e) { toast(e.name === 'NotAllowedError' ? 'パスキーは登録しませんでした' : e.message); } }
          done = true; setPass(v); close(); res({ pass: v, hint: hintIn ? hintIn.value.trim() : hint });
        } }, '続ける')]),
    ], () => { if (!done) rej(new Error('パスフレーズの入力をやめました')); });
    setTimeout(() => inp.focus(), 50);
  });
}

// ---- Drive ----
async function findFile(interactive, name = DRIVE_FILE) {
  const q = encodeURIComponent(`name='${name}' and trashed=false`);
  const j = await (await gfetch(`https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=${q}&fields=files(id,modifiedTime)`, {}, { interactive })).json();
  return j.files?.[0] || null;
}
async function download(id, interactive) { return (await gfetch(`https://www.googleapis.com/drive/v3/files/${id}?alt=media`, {}, { interactive })).text(); }
/** いまのmodifiedTime(v0.25・レビューA-2: アップロード直前に、取ってから別の端末が上げていないかを見る) */
async function fileMeta(id, interactive) { return (await gfetch(`https://www.googleapis.com/drive/v3/files/${id}?fields=id,modifiedTime`, {}, { interactive })).json(); }
async function upload(id, body, interactive, name = DRIVE_FILE) {
  if (id) {
    await gfetch(`https://www.googleapis.com/upload/drive/v3/files/${id}?uploadType=media`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body }, { interactive });
    return id;
  }
  const meta = JSON.stringify({ name, parents: ['appDataFolder'] });
  const boundary = 'b' + store.uid().replace(/-/g, '');
  const mp = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n${body}\r\n--${boundary}--`;
  const j = await (await gfetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', { method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + boundary }, body: mp }, { interactive })).json();
  return j.id;
}

/**
 * 端末(merihari-watch)への受け渡しファイルwatch-digest.encを書く(v0.103・F31)。同期の終わりに呼ぶ(と、設定の「いま書き出す」)。
 * 使っていなければ何もしない('off')。中身が前にこの端末で書いたものと同じなら書かない('same'。forceで必ず書く)。書いたら'ok'。
 * merihari.encとは別のファイル・別の鍵(settings.watch.key)。ここで失敗しても同期そのものは成功のまま(呼ぶ側で握る)
 */
export async function writeWatchDigest({ interactive = false, force = false } = {}) {
  if (!FEATURES.WATCH) return 'off';
  const d = store.state.data, w = watch.normalizeWatch(d.settings.watch), local = store.state.local;
  if (!w.enabled || !w.key) return 'off';
  const n = effectiveDay(d.settings, dateKey(), minuteOfDay());
  const digest = watch.buildDigest(d, n.date, store.nowISO());
  const sig = `${w.key.slice(0, 8)}:${watch.digestSig(digest)}`;
  if (!force && local.watchSig === sig) return 'same';
  if (!(await getToken({ interactive }))) return 'skip';
  const body = await watch.seal(digest, w.key);
  const file = await findFile(interactive, watch.DIGEST_FILE);
  await upload(file?.id || null, body, interactive, watch.DIGEST_FILE);
  local.watchSig = sig; local.watchAt = Date.now(); store.saveLocal();
  return 'ok';
}

/**
 * 端末のアシスタントの絵(v0.106・F31-6)をDriveのアプリ用の場所に置く / 消す。nameは表情(watch.FACES)。body = watch.sealBytesの文字列(nullで消す)。
 * 設定の画面から呼ぶ(同期とは別)。戻り値'ok' | 'skip'(Googleの確認が通らない)。失敗は投げる
 */
export async function writeWatchFace(name, body, opts = {}) {
  const fname = watch.faceFile(name);
  if (!fname) throw new Error('表情の名前が違います');
  return writeWatchFile(fname, body, opts);
}
/** お気に入りの絵(v0.109・F31-7: watch-pic-<鍵>.enc)とアシスタントの絵をDriveに置く / 消す(bodyがnull)。通す名前はこの2つの形だけ */
export async function writeWatchFile(fname, body, { interactive = true } = {}) {
  if (!FEATURES.WATCH || !/^watch-(face-[a-z]+|pic-[0-9a-f]{8})\.enc$/.test(String(fname))) throw new Error('ファイルの名前が違います');
  if (!(await getToken({ interactive }))) return 'skip';
  const file = await findFile(interactive, fname);
  if (body == null) { if (file) await gfetch(`https://www.googleapis.com/drive/v3/files/${file.id}`, { method: 'DELETE' }, { interactive }); return 'ok'; }
  await upload(file?.id || null, body, interactive, fname);
  return 'ok';
}

let syncing = null;
/** 同期で手元のデータが変わったあとに呼ぶ(main.jsが画面の描き直しを登録する) */
export const hooks = { onChanged: null, afterSync: null };
/** キー順を揃えたJSON(マージ前後の比較用) */
function stableJSON(v) {
  if (Array.isArray(v)) return '[' + v.map(stableJSON).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stableJSON(v[k])).join(',') + '}';
  return JSON.stringify(v);
}
const sansMeta = (d) => { const c = { ...d }; delete c.meta; return c; };
/**
 * Driveと同期。interactive=falseのときはトークンとパスフレーズが揃っているときだけ静かに実行(無ければ'skip')。
 * 戻り値: 'ok'(他の端末の変更を取り込んだ) | 'same'(手元が最新・上げただけ) | 'skip'
 */
export async function syncDrive({ interactive = false } = {}) {
  if (syncing) return syncing;
  syncing = (async () => {
    const local = store.state.local;
    await loadKey();
    const quiet = quietOn();
    if (!quiet && devKey) await forgetKey();
    if (!interactive && (!isConnected() || !savedToken() || !(getPass() || devKey))) return 'skip';
    const tk = await getToken({ interactive });
    if (!tk) return 'skip';
    let file = await findFile(interactive);
    let pass = getPass(), hint = '';
    const before = stableJSON(sansMeta(store.migrate(store.state.data)));
    let seq, changed = false;
    // v0.25(レビューA-2): download → merge → uploadの間に別の端末が先に上げていたら、その版を取り込み直してから上げる(最大3回)
    for (let attempt = 0; ; attempt++) {
      let remoteTxt = null;
      if (file) { remoteTxt = await download(file.id, interactive); hint = readHint(remoteTxt); }
      const head = remoteTxt ? parseFile(remoteTxt) : null;
      let how = keyPlan(head, devKey, !!pass); // v0.91: 覚えた鍵で開けるならパスフレーズは要らない
      if (how === 'ask' && !interactive) { if (devKey) needPass = true; return 'skip'; }
      if (how === 'ask' && interactive && passkey.enrolled()) {
        // v0.8: 顔認証/パスキーで包んだパスフレーズをほどく(ユーザー操作の中)。キャンセルや失敗なら手入力へ
        try { pass = await passkey.unlock(); if (pass) setPass(pass); } catch (e) { console.warn('passkey unlock', e); toast(e.name === 'NotAllowedError' ? 'パスキーをキャンセルしました。手入力へ' : e.message); }
      }
      if (how === 'ask' && !pass) ({ pass, hint } = await askPass({ hint, isNew: !file }));
      if (how === 'ask') how = 'pass';
      // 使う鍵: 覚えた鍵か、パスフレーズから(同期ファイルのsaltを引き継ぐ。回数が古いファイルは新しいsaltといまの回数で上げ直す)
      let wk = how === 'device' ? devKey : null, readKey = wk ? wk.key : null;
      if (!wk) {
        if (head) readKey = await deriveKey(pass, unb64(head.salt), head.iterations);
        if (head && head.iterations === ITERATIONS) wk = { key: readKey, salt: head.salt, iterations: ITERATIONS };
        else { const sb = b64(crypto.getRandomValues(new Uint8Array(16))); wk = { key: await deriveKey(pass, unb64(sb), ITERATIONS), salt: sb, iterations: ITERATIONS }; }
      }
      let data = store.state.data;
      if (remoteTxt) {
        let remote;
        try { remote = await openWith(head, readKey); } catch (e) { if (how === 'device') await forgetKey(); else forgetPass(); throw e; }
        data = merge(data, remote);
        data.entries = normalizeAfterMerge(alignToCut(data.entries, (d) => dayCut(data.settings, d), { uid: store.uid, nowISO: store.nowISO }), { uid: store.uid, nowISO: store.nowISO }); // v0.82・F1-22: 切れ目にそろえてから / v0.15.12: 別端末の記録との重なり・二重の記録中を整える
        // v0.15.7: 同期でカテゴリ・種別・配色が変わるときは、同期前の設定を端末に1つ控える(設定 › データ「同期前の設定に戻す」)
        const keys = ['categories', 'kinds', 'palettes', 'palette', 'moneyCategories'];
        const prev = store.state.data.settings;
        if (keys.some((k) => stableJSON(prev[k]) !== stableJSON(data.settings[k]))) { local.settingsBackup = { at: store.nowISO(), settings: JSON.parse(JSON.stringify(prev)) }; }
      }
      changed = stableJSON(sansMeta(data)) !== before;
      const nowISO = store.nowISO();
      data = pruneTombstones(data, nowISO);
      data.meta.lastSyncAt = nowISO;
      store.state.data = data;
      store.save();
      seq = store.state.saveSeq;
      const body = await sealWith(data, wk.key, wk.salt, wk.iterations, hint || local.syncHint || '');
      if (file && attempt < 2) {
        let cur = null;
        try { cur = await fileMeta(file.id, interactive); } catch (e) { console.warn('fileMeta', e); }
        if (cur && cur.modifiedTime && cur.modifiedTime !== file.modifiedTime) { console.warn('sync: 別の端末が先に上げていたので取り込み直す'); file = cur; continue; }
      }
      await upload(file?.id || null, body, interactive);
      if (quiet && (!devKey || devKey.salt !== wk.salt || devKey.iterations !== wk.iterations)) await rememberKey(wk); // 次からはこの端末だけで開ける
      needPass = false;
      break;
    }
    local.lastSyncAt = Date.now(); local.syncHint = hint || local.syncHint || '';
    try { await writeWatchDigest({ interactive }); } catch (e) { console.warn('watch digest', e); }
    try { hooks.afterSync?.(); } catch (e) { console.warn(e); } // v0.109・F31-7: お気に入りの絵を少しずつDriveへ(待たない・失敗しても同期は成功のまま) // v0.103・F31: 端末への受け渡し(失敗しても同期は成功のまま・次の同期でもう一度)
    if (store.state.saveSeq === seq) local.pendingSync = false; // v0.16: アップロード中に記録を変えていたら「未同期の変更あり」のまま(次の同期で上がる)
    store.saveLocal();
    if (changed) { try { hooks.onChanged?.(); } catch (e) { console.warn(e); } }
    return changed ? 'ok' : 'same';
  })();
  try { return await syncing; } finally { syncing = null; }
}

/**
 * 自動同期の判断(純関数・v0.7、tangoquestの方式)。
 * s = { connected, hasToken, hasPass, online, now, lastSyncAt, pending }
 * 戻り値: 'silent'(いま静かに) | 'gesture'(次のタップで: 鍵が無くポップアップが要る) | 'none'
 */
/**
 * 気づいてほしいこと(v0.28・実機FB ①「同期はホームの行ではなく、設定から・通知の印で」): ホームの歯車の赤い点と、設定の先頭の行の材料。純関数。
 * s = { connected, pending, lastSyncAt, now, busyFetchedAt, busyAgeMin, inDay, exportDue } → ['sync', 'busy', 'export']の部分列(この順)
 * sync: 接続済みで未同期の変更があり、前回の同期から5分以上。busy: 接続済みで(作業時間帯の中に)予定を取れていない・1時間以上前のもの。export: 控えの書き出しの期限(ui-settings.shouldRemindExport)
 */
export function attentionReasons(s) {
  const out = [];
  if (s.connected && s.pending && (!s.lastSyncAt || s.now - s.lastSyncAt > AUTO_INTERVAL_MS)) out.push('sync');
  if (s.connected && s.inDay !== false && (!s.busyFetchedAt || !(s.busyAgeMin < 60))) out.push('busy');
  if (s.exportDue) out.push('export');
  if (s.storage === 'warn' || s.storage === 'full') out.push('storage'); // v0.92: 端末の置き場所が70% を超えた
  return out;
}
export function autoSyncDecision(s) {
  if (!s.connected || s.online === false) return 'none';
  if (s.lastSyncAt && s.now - s.lastSyncAt < AUTO_INTERVAL_MS) return 'none';
  if (s.hasToken && s.hasPass) return 'silent';
  return 'gesture';
}
const autoState = () => ({ connected: isConnected(), hasToken: !!savedToken(), hasPass: !!getPass() || (quietOn() && !!devKey && !needPass), online: navigator.onLine, now: Date.now(), lastSyncAt: store.state.local.lastSyncAt || 0, pending: !!store.state.local.pendingSync });

let gesturePending = false;
const say = (r, auto) => { if (r === 'ok') toast('他の端末の記録を取り込みました'); else if (!auto) toast(r === 'same' ? '同期済み・この端末が最新' : '同期を見送りました'); };
/** 自然なタップに乗せる同期(F7-3)。未同期の変更があり、鍵が揃っていて、前回から5分以上なら静かに実行 */
export function autoSync() {
  const st = autoState();
  if (!st.pending) return;
  if (autoSyncDecision(st) !== 'silent') return;
  syncDrive({ interactive: false }).then((r) => say(r, true)).catch((e) => console.warn('auto sync', e));
}
/**
 * 開いたとき・戻ったときの同期(v0.7): 鍵があれば静かに(他の端末の変更を取り込む)。
 * 鍵が無ければ(ふつうは起動のたび: トークンとパスフレーズはsessionStorage)、次のタップ(ユーザー操作あり=ポップアップが通る)で同期する。
 */
export async function autoSyncOnOpen() {
  await loadKey(); // v0.91: この端末が鍵を覚えていれば、パスフレーズなしで静かに
  const d = autoSyncDecision(autoState());
  if (d === 'none') return;
  const wait = () => { gesturePending = true; loadGis().catch(() => {}); }; // タップ時にポップアップが止められないよう先読み
  if (d === 'silent') {
    gesturePending = false;
    syncDrive({ interactive: false }).then((r) => { say(r, true); if (r === 'skip' && needPass) wait(); }).catch((e) => console.warn('auto sync', e)); // 覚えた鍵が合わなかったら次のタップで聞き直す
    return;
  }
  wait();
}
/** 最初のタップ(pointerdownではなくclick: iOSでユーザー操作として扱われる)。同期が控えていれば、タップの処理とは別に走らせる */
export function autoSyncOnGesture() {
  if (!gesturePending) return false;
  if (autoSyncDecision({ ...autoState(), hasToken: true, hasPass: true }) !== 'silent') { gesturePending = false; return false; }
  gesturePending = false;
  syncDrive({ interactive: true }).then((r) => say(r, true)).catch((e) => { console.warn('auto sync', e); toast(`同期できませんでした: ${e.message}`); });
  return true;
}

/** 全端末のデータ消去(世代resetAtを上げてから同期し、最後にこの端末を消す) */
export async function resetEverywhere() {
  const d = store.state.data;
  const nowISO = store.nowISO();
  store.state.data = { ...store.defaultData(), settings: d.settings, meta: { ...d.meta, resetAt: nowISO, setupAt: d.meta.setupAt } };
  store.state.data.settings.settingsUpdatedAt = nowISO;
  store.save();
  await syncDrive({ interactive: true });
}
