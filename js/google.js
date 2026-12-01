// merihari ─ google.js: Google Identity Services(token model・リダイレクト無し)とCalendar freeBusy(仕様書F6・§8)。
// - スコープはcalendar.freebusyとdrive.appdataだけ。タイトル等は取得しない。
//   v0.119(ユーザー判断「端末のように、予定の名前まで読めるようにしたい。書き込みは不要」): 「予定の名前も読む」(local.calNames・端末ごと・既定は切)を入れた端末だけ、calendar.events.readonlyを足して
//   主カレンダーの予定の名前と時刻を読む(namesOn / scopes / parseEvents / busyNameOf)。名前はlocal.busyCache.namesにだけ置き、Driveにも受け渡しファイルにも入れない。
// - トークンはsessionStorage(閉じれば消える)。ユーザー操作のないタイミングで認証ポップアップは出さない(interactive=falseならnull)。
// - v0.91(実機FB「開くたびにポップアップが出て数秒操作できない」): 「静かに同期する」(local.quietSync・既定は入)の端末では、トークンを期限(約1時間)までlocalStorageに置く
//   (1時間以内に開き直したときは確認なしで同期できる)。切れたあとはGoogleの確認が要る: ふつうは最初のタップでポップアップ。
//   「画面を切り替えて確認」(local.silentAuth・試験的・既定は切)を入れると、開いたときにGoogleの確認ページへいちど移ってすぐ戻る(prompt=none・ポップアップなし・タップ不要)。
// - busyは端末ローカル(local.busyCache)にだけ置き、Driveには送らない(F6-4)。
import * as store from './store.js';
import { dateKey, parseDateKey, addDays } from './time.js';

export const CLIENT_ID = '185210274192-pjegs7nm2doakoge7jofo9rjemhlk6bv.apps.googleusercontent.com';
export const SCOPES = 'https://www.googleapis.com/auth/calendar.freebusy https://www.googleapis.com/auth/drive.appdata';
/** 予定の名前を読むための権限(v0.119・読むだけ)。「予定の名前も読む」を入れた端末だけが求める */
export const EVENTS_SCOPE = 'https://www.googleapis.com/auth/calendar.events.readonly';
export const NAME_MAX = 60;
/** 予定の名前も読むか(この端末だけの設定・既定は切) */
export const namesOn = () => store.state.local.calNames === true;
/** いま求める権限(純関数): on = 予定の名前も読む */
export const scopesFor = (on) => (on ? `${SCOPES} ${EVENTS_SCOPE}` : SCOPES);
export const scopes = () => scopesFor(namesOn());
const TOKEN_KEY = 'merihari.gtok';
const GSI_SRC = 'https://accounts.google.com/gsi/client';
const BUSY_TTL_MS = 30 * 60000;    // F6-3: 30分以内の再取得はしない
const LOOKAHEAD_DAYS = 7;          // F6-1: 今日〜7日先

let tokenClient = null, tokenClientId = null, gisPromise = null;

export const clientId = () => store.state.local.clientIdOverride || CLIENT_ID;
export const isConnected = () => !!store.state.local.gAuthed;

/** 静かに同期する(v0.91): この端末にトークン(期限まで)と同期の鍵を覚える。既定は入 */
export const quietOn = () => store.state.local.quietSync !== false;
const readTok = (st) => { try { const t = JSON.parse(st.getItem(TOKEN_KEY)); if (t && t.tok && t.exp > Date.now()) return t.tok; } catch { /* ignore */ } return null; };
export function savedToken() {
  return readTok(sessionStorage) || (quietOn() ? readTok(localStorage) : null);
}
function saveToken(tok, expiresIn) {
  const v = JSON.stringify({ tok, exp: Date.now() + Math.max(60, (+expiresIn || 3600) - 60) * 1000 });
  try { sessionStorage.setItem(TOKEN_KEY, v); } catch { /* ignore */ }
  try { if (quietOn()) localStorage.setItem(TOKEN_KEY, v); else localStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ }
}
export function clearToken() { try { sessionStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ } try { localStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ } }

// ---- 画面を切り替えて確認(v0.91・試験的): ポップアップの代わりに、ページごとGoogleの確認へ移って戻る(OAuthのimplicit flow・prompt=none) ----
const SILENT_GAP_MS = 10 * 60000; // 続けて試さない(戻れなかったときに行ったり来たりしない)
/** 戻り先(Google Cloudの「承認済みのリダイレクトURI」に登録するもの): アプリの入口。index.htmlは外す */
export const redirectUri = () => location.origin + location.pathname.replace(/index\.html$/, '');
/** 戻ってきたURLの # を読む(純関数): { token, expiresIn, state } | { error, state } | null(認証の戻りではない) */
export function parseAuthHash(hash) {
  const h = String(hash || '').replace(/^#/, '');
  if (!/(^|&)state=mh-/.test(h) || !/(^|&)(access_token|error)=/.test(h)) return null;
  const q = new URLSearchParams(h);
  const state = q.get('state') || '';
  if (q.get('access_token')) return { token: q.get('access_token'), expiresIn: +q.get('expires_in') || 3600, state };
  return { error: q.get('error') || 'error', state };
}
/** 確認ページのURL(純関数) */
export function silentAuthUrl(cid, redirect, state, scope = SCOPES) {
  return 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({ client_id: cid, redirect_uri: redirect, response_type: 'token', scope, prompt: 'none', include_granted_scopes: 'true', state }).toString();
}
/**
 * 起動のいちばん最初に呼ぶ: 確認から戻ってきていればトークンを受け取り、URLの # を消す。
 * 戻り値'ok' | 'error'(確認が要る = ふつうのポップアップへ)| 'lost'(行ったきり戻らなかった → 自動で切にした)| null
 */
export function takeRedirect() {
  const local = store.state.local;
  const r = parseAuthHash(location.hash);
  if (!r) {
    if (local.silentPending) { local.silentPending = 0; local.silentAuth = false; store.saveLocal(); return 'lost'; }
    return null;
  }
  try { history.replaceState(null, '', location.pathname + location.search); } catch { /* ignore */ }
  const good = r.token && local.silentNonce && r.state === `mh-${local.silentNonce}`;
  local.silentPending = 0; local.silentNonce = '';
  if (good) { saveToken(r.token, r.expiresIn); local.gAuthed = true; local.silentErr = 0; store.saveLocal(); return 'ok'; }
  local.silentErr = (local.silentErr || 0) + 1;
  if (local.silentErr >= 2) local.silentAuth = false; // 2回続けてだめなら切る(ポップアップの確認に戻る)
  store.saveLocal();
  return 'error';
}
/** 開いたとき / 戻ったとき: 条件がそろっていれば確認ページへ移る(trueを返したらこの画面はすぐ替わる)。条件 = 入・接続済み・トークン切れ・同期の鍵をこの端末が覚えている・オンライン・前回から10分以上 */
export function trySilentRedirect() {
  const local = store.state.local;
  if (!local.silentAuth || !quietOn() || !isConnected() || !local.hasDevKey || savedToken() || navigator.onLine === false) return false;
  if (location.protocol !== 'https:' && location.hostname !== 'localhost') return false;
  if (Date.now() - (local.silentTryAt || 0) < SILENT_GAP_MS) return false;
  const nonce = store.uid().replace(/-/g, '').slice(0, 20);
  local.silentTryAt = Date.now(); local.silentPending = Date.now(); local.silentNonce = nonce;
  store.saveLocal();
  location.replace(silentAuthUrl(clientId(), redirectUri(), `mh-${nonce}`, scopes()));
  return true;
}

/** GISスクリプトを先読み(表示時に読んでおくとタップ→ポップアップがユーザー操作由来のまま通る) */
export function loadGis() {
  if (globalThis.google?.accounts?.oauth2) return Promise.resolve();
  if (gisPromise) return gisPromise;
  gisPromise = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = GSI_SRC; s.async = true; s.defer = true;
    s.onload = () => res();
    s.onerror = () => { gisPromise = null; rej(new Error('Googleのスクリプトを読み込めません(オフライン?)')); };
    document.head.appendChild(s);
  });
  return gisPromise;
}

/**
 * アクセストークン。保存済みがあればそれを返す。無ければinteractiveのときだけポップアップで取得(ユーザー操作の中で呼ぶこと)。
 * 初回は同意画面、2回目以降はprompt:''で確認なし。
 */
export async function getToken({ interactive = false } = {}) {
  const t = savedToken();
  if (t) return t;
  if (!interactive) return null;
  await loadGis();
  const cid = clientId();
  if (!tokenClient || tokenClientId !== cid) {
    tokenClientId = cid;
    tokenClient = null;
  }
  return new Promise((res, rej) => {
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: cid, scope: scopes(),
      callback: (r) => {
        if (!r || r.error || !r.access_token) return rej(new Error(r?.error_description || r?.error || '認証がキャンセルされました'));
        saveToken(r.access_token, r.expires_in);
        store.state.local.gAuthed = true; store.saveLocal();
        res(r.access_token);
      },
      error_callback: (e) => rej(new Error(e?.type === 'popup_closed' ? '認証ウィンドウが閉じられました' : e?.type === 'popup_failed_to_open' ? 'ポップアップを開けませんでした。Safariで開いて接続してください' : (e?.message || e?.type || '認証に失敗しました'))),
    });
    tokenClient.requestAccessToken(store.state.local.gAuthed ? { prompt: '' } : { prompt: 'consent' });
  });
}

export async function gfetch(url, opt = {}, { interactive = false } = {}) {
  const tk = await getToken({ interactive });
  if (!tk) throw new Error('未接続です。設定のGoogleから接続してください');
  const r = await fetch(url, { ...opt, headers: { Authorization: 'Bearer ' + tk, ...(opt.headers || {}) } });
  if (r.status === 401) { clearToken(); throw new Error('認証が切れました。もう一度タップしてください'); }
  if (!r.ok) { let m = String(r.status); try { m = (await r.json()).error?.message || m; } catch { /* ignore */ } throw new Error(m); }
  return r;
}

export function disconnect() {
  const t = savedToken();
  if (t && globalThis.google?.accounts?.oauth2) { try { google.accounts.oauth2.revoke(t, () => {}); } catch { /* ignore */ } }
  clearToken();
  store.state.local.gAuthed = false;
  store.state.local.silentPending = 0;
  store.state.local.busyCache = null;
  store.saveLocal();
}

/** ローカル日付0:00のISO(タイムゾーン付き) */
function dayStartISO(key) {
  const d = parseDateKey(key);
  const z = (n) => String(n).padStart(2, '0');
  const off = -d.getTimezoneOffset(), sign = off >= 0 ? '+' : '-', a = Math.abs(off);
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T00:00:00${sign}${z(Math.floor(a / 60))}:${z(a % 60)}`;
}

/**
 * free/busyを取得してlocal.busyCacheに置く。戻り値は「更新したか」。
 * 未接続・トークン無し(非interactive)・30分以内なら何もしない。失敗はbusyCache.errorに残して投げる。
 */
export async function fetchBusy({ force = false, interactive = false } = {}) {
  const local = store.state.local;
  if (!isConnected() && !interactive) return false;
  const cache = local.busyCache;
  if (!force && cache?.fetchedAt && Date.now() - cache.fetchedAt < BUSY_TTL_MS) return false;
  const tk = await getToken({ interactive });
  if (!tk) return false;
  const today = dateKey();
  try {
    const r = await gfetch('https://www.googleapis.com/calendar/v3/freeBusy', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ timeMin: dayStartISO(today), timeMax: dayStartISO(addDays(today, LOOKAHEAD_DAYS + 1)), items: [{ id: 'primary' }] }),
    }, { interactive });
    const j = await r.json();
    const cal = j.calendars?.primary || {};
    const busy = (cal.busy || []).map((b) => ({ start: b.start, end: b.end }));
    local.busyCache = { busy, fetchedAt: Date.now(), error: cal.errors ? cal.errors.map((e) => e.reason).join(',') : '' };
    // v0.119: 予定の名前(入れた端末だけ)。取れなくても、予定の時間はそのまま使う(namesErrorに理由を残す)
    if (namesOn()) {
      try {
        const q = new URLSearchParams({ timeMin: dayStartISO(today), timeMax: dayStartISO(addDays(today, LOOKAHEAD_DAYS + 1)), singleEvents: 'true', orderBy: 'startTime', maxResults: '250', fields: 'items(summary,status,transparency,start/dateTime,end/dateTime)' });
        const er = await gfetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events?${q}`, {}, { interactive });
        local.busyCache.names = parseEvents(await er.json());
        local.busyCache.namesError = '';
      } catch (e) { local.busyCache.names = cache?.names || []; local.busyCache.namesError = e.message || 'error'; }
    }
    store.saveLocal();
    return true;
  } catch (e) {
    local.busyCache = { ...(cache || { busy: [], fetchedAt: 0 }), error: e.message };
    store.saveLocal();
    throw e;
  }
}

/** ISO区間の配列を、その日のローカル分[{id,start,end}]に切り出す(純関数) */
export function busyIntervalsForDate(busyList, key) {
  const day = parseDateKey(key);
  if (!day) return [];
  const d0 = day.getTime(), d1 = d0 + 86400000;
  const out = [];
  for (const b of busyList || []) {
    const s = Date.parse(b.start), e = Date.parse(b.end);
    if (!(e > s) || e <= d0 || s >= d1) continue;
    const start = Math.max(0, Math.round((Math.max(s, d0) - d0) / 60000));
    const end = Math.min(1440, Math.round((Math.min(e, d1) - d0) / 60000));
    if (end > start) out.push({ id: `${b.start}|${b.end}`, start, end });
  }
  return out.sort((a, b) => a.start - b.start);
}

export function busyForDate(key) {
  return busyIntervalsForDate(store.state.local.busyCache?.busy, key);
}

/**
 * 予定の一覧(Calendar APIのevents.listの返事)から、名前と時刻だけを取り出す(v0.119・純関数): 時刻のある予定だけ(終日は除く)・取り消した予定と「予定なし」扱いの予定は除く・名前は60字まで。
 * 戻り値[{ start, end(ISO), name }]。場所・説明・参加者は読まない(fieldsで頼んでいない)
 */
export function parseEvents(j) {
  const out = [];
  for (const it of Array.isArray(j?.items) ? j.items : []) {
    if (!it || it.status === 'cancelled' || it.transparency === 'transparent') continue;
    const s = it.start?.dateTime, e = it.end?.dateTime, name = typeof it.summary === 'string' ? it.summary.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX) : '';
    if (typeof s !== 'string' || typeof e !== 'string' || !name || !(Date.parse(e) > Date.parse(s))) continue;
    out.push({ start: s, end: e, name });
  }
  return out.slice(0, 250);
}
/** その日のその時刻(分)に始まる / かかっている予定の名前(v0.119・純関数)。names = parseEventsの形。ちょうど始まる予定を先に、無ければその時刻にかかっている予定。同じ時刻に2つあれば「・」でつなぐ(2つまで)。無ければ'' */
export function nameAt(names, key, startMin) {
  const day = parseDateKey(key);
  if (!day || !Number.isFinite(startMin)) return '';
  const d0 = day.getTime(), at = d0 + startMin * 60000, hit = [], over = [];
  for (const n of Array.isArray(names) ? names : []) {
    const s = Date.parse(n?.start), e = Date.parse(n?.end);
    if (!(e > s) || typeof n.name !== 'string' || !n.name) continue;
    if (Math.abs(s - at) < 60000) hit.push(n.name); else if (s < at && at < e) over.push(n.name);
  }
  return [...new Set(hit.length ? hit : over)].slice(0, 2).join('・');
}
/** カレンダーの予定の名前(「予定の名前も読む」を入れていて、読めているときだけ)。startMinは1440を超えてもよい(次の日の深夜) */
export function busyNameOf(key, startMin) { return namesOn() ? nameAt(store.state.local.busyCache?.names, key, startMin) : ''; }
/** 予定の名前を読む設定を入れる(ユーザーの操作の中で呼ぶ): いまのトークンには権限が無いので捨てて、同意を取り直してから予定を読み直す。戻り値は読めた名前の数 */
export async function enableNames() {
  const local = store.state.local;
  local.calNames = true; store.saveLocal();
  clearToken();
  try {
    await getToken({ interactive: true });
    await fetchBusy({ force: true, interactive: true });
  } catch (e) { local.calNames = false; store.saveLocal(); throw e; }
  if (local.busyCache?.namesError) { const m = local.busyCache.namesError; local.calNames = false; delete local.busyCache.names; store.saveLocal(); throw new Error(`予定の名前を読めませんでした(${m})`); }
  return (local.busyCache?.names || []).length;
}
/** 予定の名前を読むのをやめる: 端末に置いた名前を消す(Googleの側の許可は、Googleアカウントの画面から取り消せる) */
export function disableNames() {
  const local = store.state.local;
  local.calNames = false;
  if (local.busyCache) { delete local.busyCache.names; delete local.busyCache.namesError; }
  store.saveLocal();
}

/** 鮮度(F6-5・4.1の1行用) */
export function freshness() {
  const c = store.state.local.busyCache;
  if (!c || !c.fetchedAt) return { fetchedAt: 0, ageMin: null, error: c?.error || '' };
  return { fetchedAt: c.fetchedAt, ageMin: Math.floor((Date.now() - c.fetchedAt) / 60000), error: c.error || '' };
}
