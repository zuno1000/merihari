// merihari ─ main.js: 起動・ルーティング・URLパラメータ・版情報(仕様書§10)
// 版の上げ方: APP_VERSION・news.jsonの先頭・sw.jsのCACHEを同じコミットで更新する(§9版管理)。
import * as store from './store.js';
import * as time from './time.js';
import * as log from './log.js';
import * as plan from './plan.js';
import * as report from './report.js';
import * as google from './google.js';
import * as sync from './sync.js';
import * as passkey from './passkey.js';
import { toast, el } from './ui.js';
import * as ui from './ui.js';
import { renderNow, renderTimeline, startCategory, stopRecording, checkOpenEntry, finalizePending, openAdd, refreshAddButton, uiBusy } from './ui-today.js';
import * as kiai from './kiai.js';
import { renderTasks, overdueCheck } from './ui-tasks.js';
import { renderSettings, exportJSONFile } from './ui-settings.js';
import { renderDiary } from './ui-diary.js';
import * as diary from './diary.js';
import * as uiReport from './ui-report.js';
import { renderMoney } from './ui-money.js';
import * as money from './money.js';
import * as ai from './ai.js';

import { FEATURES } from './features.js';
import * as calendar from './calendar.js';
import * as weather from './weather.js';
import * as bgm from './bgm.js';
import * as feed from './feed.js';
import * as train from './train.js';
import * as drinks from './drinks.js';
import * as shopping from './shopping.js';
import * as brief from './brief.js';
import * as reply from './reply.js';
import * as ext from './ext.js'; // v0.96・F28: 外部のタスクリスト
import * as jacket from './jacket.js'; // v0.97・F29: アルバムジャケット
import * as rpg from './rpg.js'; // v0.98・F30: ステータス(試作)
import * as watch from './watch.js'; // v0.103・F31: 端末への受け渡し
import * as stage from './stage.js'; // v0.106・F32: ステージと出る時刻
import * as month from './month.js'; // v0.115・F35: 今月の習慣
import { syncWatchPics } from './ui-watch.js'; // v0.109・F31-7
import * as thumb from './thumb.js'; // v0.107・F33: YouTubeのサムネイル
import * as next from './next.js'; // v0.71: 次はこれ
import * as sleep from './sleep.js'; // v0.83・F26
import * as vocab from './vocab.js'; // v0.85・F27
import * as pomo from './pomo.js'; // v0.72・F25: ポモドーロ
import { pomoCheck } from './ui-pomo.js';
import * as quest from './quest.js';
import * as art from './art.js';
import * as buddy from './buddy.js';
import { TOPICS as HELP_TOPICS, TABS as HELP_TABS, FIRST as HELP_FIRST } from './ui-help.js'; // v0.70
import { maybeBrief, openBrief, refreshTaskBadge } from './ui-brief.js';
export const APP_VERSION = '0.122.0';
/** 更新履歴(v0.25: news.jsonに分離・レビューA-6。設定 › 更新履歴を開いたときだけ読む。版の上げ方: APP_VERSION・news.jsonの先頭・sw.jsのCACHEを同じコミットで) */
export async function loadNews() { const r = await fetch('news.json', { cache: 'no-cache' }); if (!r.ok) throw new Error('更新履歴を読めません'); return r.json(); }

const view = document.getElementById('view');
const tabs = document.getElementById('tabs');

// v0.92: この端末に書けなかったときは、消えない知らせ(画面の上の帯)を出す。変更はメモリの中にあるので、同期か書き出しで外へ逃がせる
let saveBar = null;
const showSaveBar = (text) => {
  if (!saveBar) {
    saveBar = el('div.savebar', { role: 'alert' }, [el('p.savebar-t'), el('div.row', [
      el('button.btn.sm', { type: 'button', onclick: () => { toast('同期中…'); sync.syncDrive({ interactive: true }).then((r) => { toast(r === 'skip' ? '同期を見送りました' : '同期しました(Driveにあります)'); }).catch((e) => toast(`同期できませんでした: ${e.message}`)); } }, 'いますぐ同期'),
      el('button.btn.sm', { type: 'button', onclick: () => exportJSONFile() }, '書き出す(JSON)'),
    ])]);
    document.body.append(saveBar);
  }
  saveBar.querySelector('.savebar-t').textContent = text;
};
store.state.onSaveError = (e) => { console.error('save', e); showSaveBar(store.state.loadBroken === 'locked' ? '前のデータを読めませんでした。上書きを止めています。アプリを閉じずに、設定 › データから状況を確かめてください。' : 'この端末に保存できていません(置き場所がいっぱい)。いまの変更はアプリを閉じると消えます。閉じる前に同期か書き出しを。'); };
store.state.onSaveOk = () => { if (saveBar) { saveBar.remove(); saveBar = null; } toast('保存できるようになりました'); };
store.init();
if (store.state.loadBroken) setTimeout(() => showSaveBar(store.state.loadBroken === 'kept' ? '保存されていたデータを読めなかったので、別の場所に退避して新しく始めました。同期していれば「いますぐ同期」で戻せます。' : '前のデータを読めませんでした。上書きを止めています。'), 0);
try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); } catch { /* ignore */ } // ブラウザの自動の掃除の対象から外してもらう(できる所だけ)
// v0.91(実機FB「開くたびに同期の確認で数秒操作できない」): 「画面を切り替えて確認」(試験的)から戻ってきていればトークンを受け取る。
// まだで、条件がそろっていれば確認ページへ移る(leaving = true。この画面はすぐ替わるので、起動の画面だけ出して何も始めない)
const authBack = google.takeRedirect();
const leaving = !authBack && google.trySilentRedirect();
sync.loadKey();

let tickFn = null;
const ctx = { version: APP_VERSION, news: loadNews, go, checkUpdate, setTick: (fn) => { tickFn = fn; }, current: () => current, redraw: () => redraw(), openBrief: () => openBrief(ctx, { manual: true }) }; // openBrief(v0.55・F21): ホームの「ブリーフィング ›」と設定から
const screens = { now: (arg) => renderNow(view, ctx, arg), timeline: (arg) => renderTimeline(view, ctx, arg), tasks: (arg) => renderTasks(view, ctx, arg), settings: (arg) => renderSettings(view, ctx, arg), diary: (arg) => renderDiary(view, ctx, arg), money: (arg) => renderMoney(view, ctx, arg) };
uiReport.hooks.go = (tab, arg) => go(tab, arg); // レポートの中から日記へ(v0.18)
let current = 'now';
let currentArg = undefined; // いまの画面の引数(タイムライン/ホームの日付・設定の項目)。同期や復帰で描き直すときに失わない(v0.16)
// 画面の描画で例外が起きても真っ白にしない(v0.13.1): メッセージと「もう一度」を出し、consoleに残す
function showError(e) {
  console.error(e);
  while (view.firstChild) view.removeChild(view.firstChild);
  view.append(el('section.card', [el('h2', '画面を描けませんでした'), el('p.muted.small', String(e && e.message || e)), el('div.row', [
    el('button.btn.primary', { type: 'button', onclick: () => go(current) }, 'もう一度'),
    el('button.btn.ghost', { type: 'button', onclick: () => go('settings') }, '設定へ')])]));
}
for (const k of Object.keys(screens)) { const f = screens[k]; screens[k] = (arg) => { try { f(arg); } catch (e) { showError(e); } }; }

function go(tab, arg) {
  if (tab === 'today') tab = 'now';
  if (!screens[tab]) tab = 'now';
  tickFn = null; // v0.29.3(実機FB「設定やタスクを見ていると勝手にホームに戻る」): 前の画面(ホームなど)の毎秒の更新を止める。ホーム/カレンダー/ふり返りは自分でsetTick(null)するが、設定・タスク・お金はしないので、ホームのtickが5分ごとにホームを描き直していた
  view.dataset.from = current; // v0.28(実機FB ⑦): どの画面から来たか(カレンダーは他のタブから来たときだけ現在時刻へ動かす)
  current = tab; currentArg = arg; redrawPending = false;
  view.dataset.screen = tab; view.dataset.date = ''; // 画面を開き直した印(v0.16: タイムラインは同じ日の描き直しだけスクロール位置を保つ)
  tabs.querySelectorAll('button').forEach((b) => { const on = b.dataset.tab === tab; b.classList.toggle('on', on); if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); }); // aria-current: v0.25(レビューC-4)
  store.state.local.uiState = Object.assign({}, store.state.local.uiState, { tab });
  store.saveLocal();
  screens[tab](arg);
  refreshAddButton();
  refreshTaskBadge(tabs); // v0.55・F5-16: タスクのタブの数字(期限切れ+今日が期限の残り)
  window.scrollTo(0, 0);
  sync.autoSync();
}
/**
 * いまの画面を描き直す(同期で他の端末の変更を取り込んだ・予定が変わった・復帰した)。画面と引数(見ている日・設定の項目)はそのまま。
 * v0.16: ドラッグ中やシートを開いている最中は描き直さない(ドラッグが途中で消える・入力中のシートの下が変わる)。後で15秒ごとの更新で描き直す。
 */
let redrawPending = false;
const redraw = () => {
  if (!store.state.data.meta.setupAt) return;
  if (uiBusy()) { redrawPending = true; return; }
  redrawPending = false;
  screens[current](currentArg);
  refreshTaskBadge(tabs);
};
sync.hooks.onChanged = redraw;
sync.hooks.afterSync = () => { syncWatchPics().catch((e) => console.warn('watch pics', e)); }; // v0.109・F31-7: お気に入りの絵を少しずつDriveへ
tabs.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-tab]');
  if (b) go(b.dataset.tab);
});
// 記録の入口 ＋(v0.19: タブバー中央の ＋ は「お金」になり、ホームの左上とタイムラインの右上に移した。ボタンはui-today.addButtonが描く)
ctx.openAdd = () => { if (!store.state.data.meta.setupAt) { toast('先に設定を済ませてください'); return; } openAdd(current, () => screens[current](currentArg)); };

// 最後に触った時刻(F1-4の候補に使う)。分が変わったときだけ保存
function markActive() {
  const la = { date: time.dateKey(), min: time.minuteOfDay() };
  const prev = store.state.local.lastActive;
  if (prev && prev.date === la.date && prev.min === la.min) return;
  store.state.local.lastActive = la;
  store.saveLocal();
}
document.addEventListener('pointerdown', markActive, { passive: true });

// URLパラメータ(F1-8): ?log=研究 / ?log=stop / ?kiai=1(v0.25・F13)。履歴は汚さない
function handleParams() {
  const q = new URLSearchParams(location.search);
  if (![...q.keys()].length) return false;
  history.replaceState(null, '', location.pathname);
  // v0.24.1: ?ctx=transit|home(v0.3の外出判定用)はv0.15の方針転換で使われなくなったので外した
  const l = q.get('log');
  if (!l) return false;
  // v0.25(レビューB-5): 外部サイトのリンクから ?log=stopを踏まされて記録が止まらないように。ショートカット・ブックマークからはreferrerが空
  let ref = null; try { ref = document.referrer ? new URL(document.referrer).origin : null; } catch { ref = null; }
  if (ref && ref !== location.origin) { toast('外部のリンクからの記録は受け付けません'); return false; }
  if (!store.state.data.meta.setupAt) { toast('先に設定を済ませてください'); return false; }
  if (l === 'stop') { stopRecording(); return true; }
  const c = store.state.data.settings.categories.find((x) => x.id === l || x.name === l);
  if (!c) { toast(`カテゴリ「${l}」がありません`); return false; }
  startCategory(c.id);
  return true;
}

// 初回は設定ウィザードへ。2回目以降は前回のタブ(未設定なら今日)
const firstRun = !store.state.data.meta.setupAt;
{ // v0.82・F1-22: これまでの記録も1日の切れ目にそろえる(切れ目より前の分を前の日へ。変わったときだけ保存)
  const aligned = log.alignToCut(store.state.data.entries, (d) => time.dayCut(store.state.data.settings, d), { uid: store.uid, nowISO: store.nowISO });
  if (aligned !== store.state.data.entries) { store.state.data.entries = aligned; store.save(); }
}
const logged = handleParams();
if (leaving) document.body.append(el('div.launch', { role: 'status' }, [el('img', { src: 'icon.svg', alt: '', width: 72, height: 72 }), el('p', 'メリハリ'), el('p.muted.small', '同期の準備をしています…')]));
else go(firstRun ? 'settings' : (logged ? 'now' : (store.state.local.uiState?.tab || 'now')));
if (authBack === 'lost') toast('画面を切り替えての確認が戻らなかったので、切にしました(設定 › Google)');
if (!firstRun && !leaving) { if (finalizePending()) screens[current](currentArg); if (!checkOpenEntry(ctx) && !pomoCheck(ctx, { force: true }) && !maybeBrief(ctx)) overdueCheck(ctx); } // v0.73: 閉じている間に終わったポモドーロは、ここで確かめてから記録 // v0.55・F21: 止め忘れの確認 → ブリーフィング(その枠で初めて開いたとき)→ 期限切れの出口(ブリーフィングを出した回は次に開いたとき)

if (google.isConnected()) {
  google.loadGis().catch(() => {});
  google.fetchBusy().then((changed) => { if (changed && (current === 'now' || current === 'timeline')) redraw(); }).catch(() => {});
}
// 自動同期(v0.7・tangoquest方式): 開いた直後に鍵があれば静かに。無ければ最初のタップで(ユーザー操作の中なので認証ポップアップが通る)
if (!firstRun && !leaving) sync.autoSyncOnOpen();
document.addEventListener('click', () => { sync.autoSyncOnGesture(); setTimeout(() => refreshTaskBadge(tabs), 0); }, { capture: true }); // v0.55: タスクを済ませた / 足した直後にタブの数字を合わせる

// 経過時間などの軽い更新(textContentのみ)。復帰時は画面を描き直し、止め忘れを確認
setInterval(() => { try { if (redrawPending && !uiBusy()) { redraw(); return; } pomoCheck(ctx); /* v0.73: ポモドーロが終わっていたら確認のシート(ホーム以外の画面でも) */ if (tickFn) tickFn(); refreshAddButton(); refreshTaskBadge(tabs); } catch (e) { console.error(e); } }, 15000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  markActive();
  if (!store.state.data.meta.setupAt) return;
  if (!document.querySelector('.overlay') && google.trySilentRedirect()) return; // v0.91(試験的): トークンが切れていたら、シートを開いていないときに限り確認ページへ移って戻る
  finalizePending();
  const asked = checkOpenEntry(ctx) || pomoCheck(ctx, { force: true }); // v0.73: 閉じていた間に終わったポモドーロ → 確認のシート
  if (!asked && (current === 'now' || current === 'timeline')) redraw();
  if (!asked) maybeBrief(ctx); // v0.55・F21: 昼12時以降 / 19時以降に初めて戻ってきたとき
  refreshTaskBadge(tabs);
  google.fetchBusy().then((changed) => { if (changed && (current === 'now' || current === 'timeline')) redraw(); }).catch(() => {});
  sync.autoSyncOnOpen();
});

// Service Workerと更新確認(F8-2)
let reg = null;
let reloading = false;
/** 新しい版のSWが有効になった(= sw.jsのCACHEが変わって一式を先読みし終えた)ら、この画面を一度だけ読み込み直す(v0.28.4)。初回の登録(controllerが無かった)では何もしない */
const reloadForUpdate = () => { if (reloading) return; reloading = true; toast('新しい版に更新します…'); setTimeout(() => location.reload(), 400); };
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').then((r) => { reg = r; }).catch((e) => console.warn('SW登録失敗', e));
  navigator.serviceWorker.addEventListener('message', (e) => { if (e.data && e.data.type === 'activated' && hadController && e.data.cache !== `merihari-v${APP_VERSION}`) reloadForUpdate(); });
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController) reloadForUpdate(); });
}
async function checkUpdate() {
  if (!reg) { toast('この環境では更新確認できません'); return; }
  try {
    toast('確認中…');
    const r = await reg.update();
    const w = r.installing || r.waiting;
    if (!w) { toast(`最新です(v${APP_VERSION})`); return; }
    toast('新しい版を取り込んでいます…');
    w.addEventListener('statechange', () => { if (w.state === 'activated') reloadForUpdate(); });
    if (w.state === 'activated') reloadForUpdate();
  } catch (e) { toast('更新確認に失敗: ' + e.message); }
}

// テストから触る純関数(§9)。副作用のあるstoreの関数は載せない。v0.25(レビューA-7): localhostか ?testのときだけ公開する
if (ui.DEV) window.M = {
  APP_VERSION,
  loadNews,
  features: { FEATURES },
  calendar,
  weather: { weatherLabel: weather.weatherLabel, iconKey: weather.iconKey, umbrella: weather.umbrella, parseForecast: weather.parseForecast, clothing: weather.clothing, lineText: weather.lineText, isFresh: weather.isFresh, normalizeRegion: weather.normalizeRegion, parsePlaces: weather.parsePlaces, TTL_MS: weather.TTL_MS, MAX_REGIONS: weather.MAX_REGIONS, FORECAST_URL: weather.FORECAST_URL, GEO_URL: weather.GEO_URL },
  bgm: { timeSlotMood: bgm.timeSlotMood, normalizeBgm: bgm.normalizeBgm, heard: bgm.heard, affinityTable: bgm.affinityTable, channelStats: bgm.channelStats, score: bgm.score, rank: bgm.rank, draw: bgm.draw, perGenreOf: bgm.perGenreOf, pick: bgm.pick, recent: bgm.recent, playsOf: bgm.playsOf, clockOf: bgm.clockOf, stats: bgm.stats, watchUrl: bgm.watchUrl, thumbUrl: bgm.thumbUrl, appUrl: bgm.appUrl, intentUrl: bgm.intentUrl, platformOf: bgm.platformOf, urlFor: bgm.urlFor, loadCatalog: bgm.loadCatalog, STAY_MS: bgm.STAY_MS, GENRES: bgm.GENRES, GENRE_LABELS: bgm.GENRE_LABELS, W: bgm.W, POOL: bgm.POOL, PER_GENRE: bgm.PER_GENRE, CATALOG_URL: bgm.CATALOG_URL, NFC_PAGE: bgm.NFC_PAGE, NFC_MOODS: bgm.NFC_MOODS, NFC_LABELS: bgm.NFC_LABELS, NFC_HINTS: bgm.NFC_HINTS, NFC_DEFAULT: bgm.NFC_DEFAULT, NFC_MAX_IDS: bgm.NFC_MAX_IDS, normalizeNfc: bgm.normalizeNfc, favIds: bgm.favIds, nfcUrl: bgm.nfcUrl, parseNfc: bgm.parseNfc, nfcCandidates: bgm.nfcCandidates, nfcPick: bgm.nfcPick, nfcHeard: bgm.nfcHeard },
  feed: { recentlyRead: feed.recentlyRead, RECENT_READ_MIN: feed.RECENT_READ_MIN, normalizeFeed: feed.normalizeFeed, splitKeywords: feed.splitKeywords, parseFeed: feed.parseFeed, genreName: feed.genreName, sourcesOf: feed.sourcesOf, activeMarks: feed.activeMarks, unread: feed.unread, keywordHits: feed.keywordHits, daysAgo: feed.daysAgo, score: feed.score, pick: feed.pick, countByGenre: feed.countByGenre, summaryLine: feed.summaryLine, hostOf: feed.hostOf, recentMarks: feed.recentMarks, stats: feed.stats, loadFeed: feed.loadFeed, FEED_URL: feed.FEED_URL, N_CHOICES: feed.N_CHOICES, DEFAULT_N: feed.DEFAULT_N, MAX_KEYWORDS: feed.MAX_KEYWORDS, FRESH_DAYS: feed.FRESH_DAYS, W: feed.W, HIT_SHARE: feed.HIT_SHARE, hitCap: feed.hitCap, MAX_OFF: feed.MAX_OFF, GENRE_HUES: feed.GENRE_HUES, HUE_CHOICES: feed.HUE_CHOICES, genreHue: feed.genreHue, orderedGenres: feed.orderedGenres, moveGenre: feed.moveGenre, savedOf: feed.savedOf, hitsOf: feed.hitsOf, filterItems: feed.filterItems, saved: feed.saved, wordsFor: feed.wordsFor, allWords: feed.allWords, addWords: feed.addWords, removeWord: feed.removeWord, groupOfWord: feed.groupOfWord, slugId: feed.slugId, arxivUrl: feed.arxivUrl, addSourceToCatalog: feed.addSourceToCatalog, removeSourceFromCatalog: feed.removeSourceFromCatalog, addGenreToCatalog: feed.addGenreToCatalog, removeGenreFromCatalog: feed.removeGenreFromCatalog, visible: feed.visible, isReadMark: feed.isReadMark, b64enc: feed.b64enc, b64dec: feed.b64dec, feedsEditUrl: feed.feedsEditUrl, GITHUB_REPO: feed.GITHUB_REPO, repoOf: feed.repoOf, isPrivate: feed.isPrivate, SETUP_FILES: feed.SETUP_FILES, privateFeedUrl: feed.privateFeedUrl, configureFeedSource: feed.configureFeedSource, feedSource: feed.feedSource, refreshFeed: feed.refreshFeed, FEEDS_PATH: feed.FEEDS_PATH, MAX_KW_GROUPS: feed.MAX_KW_GROUPS, titleOf: feed.titleOf, leadOf: feed.leadOf, jaStats: feed.jaStats },
  kiai,
  ext, // v0.96・F28
  jacket, // v0.97・F29
  rpg, // v0.98・F30
  watch, // v0.103・F31
  stage, // v0.106・F32
  month, // v0.115・F35
  thumb, // v0.107・F33
  train, // v0.50・F18
  drinks, // v0.51・F19
  shopping, // v0.52・F20
  brief, // v0.55・F21
  next, // v0.71・F24-20
  sleep, // v0.83・F26
  vocab, // v0.85・F27
  reply, // v0.76・F24-23
  pomo, // v0.72・F25
  quest, // v0.56・F22
  art, // v0.58・F23
  buddy, // v0.59・F24
  help: { TOPICS: HELP_TOPICS, TABS: HELP_TABS, FIRST: HELP_FIRST }, // v0.70: 使い方の中身(テストで形を確かめる)
  time,
  log,
  plan,
  report,
  diary,
  money,
  ai,
  ui: { timeField: ui.timeField, keepFocus: ui.keepFocus, sheetJustClosed: ui.sheetJustClosed, sortable: ui.sortable },
  sync: { merge: sync.merge, mergeSettings: sync.mergeSettings, pruneTombstones: sync.pruneTombstones, encrypt: sync.encrypt, decrypt: sync.decrypt, readHint: sync.readHint, autoSyncDecision: sync.autoSyncDecision, parseFile: sync.parseFile, keyPlan: sync.keyPlan, cmpStamp: sync.cmpStamp, passIssue: sync.passIssue, attentionReasons: sync.attentionReasons },
  google: { busyIntervalsForDate: google.busyIntervalsForDate, parseAuthHash: google.parseAuthHash, silentAuthUrl: google.silentAuthUrl, SCOPES: google.SCOPES, EVENTS_SCOPE: google.EVENTS_SCOPE, scopesFor: google.scopesFor, parseEvents: google.parseEvents, nameAt: google.nameAt },
  passkey: { wrap: passkey.wrap, unwrap: passkey.unwrap },
  store: { storageLevel: store.storageLevel, QUOTA_CHARS: store.QUOTA_CHARS, SCHEMA: store.SCHEMA, SCALAR_FIELDS: store.SCALAR_FIELDS, defaultTiles: store.defaultTiles, kindGroups: store.kindGroups, needsKindFilter: store.needsKindFilter, normalizeWeather: store.normalizeWeather, KIND_FILTER_MIN: store.KIND_FILTER_MIN, moveItem: store.moveItem, validatePlanBlock: store.validatePlanBlock, validateKiai: store.validateKiai, validateBgmPlay: store.validateBgmPlay, validateFeedMark: store.validateFeedMark, defaultSettings: store.defaultSettings, defaultData: store.defaultData, migrate: store.migrate, validateImport: store.validateImport, validateDiary: store.validateDiary, validateMoney: store.validateMoney, defaultMoneyCategories: store.defaultMoneyCategories, validateWant: store.validateWant, validateRecurring: store.validateRecurring, busyNoteKey: store.busyNoteKey, validateBusyNote: store.validateBusyNote, KEY: store.KEY, LOCAL_KEY: store.LOCAL_KEY, defaultLocal: store.defaultLocal, CATEGORY_KINDS: store.CATEGORY_KINDS, defaultKinds: store.defaultKinds, defaultCategories: store.defaultCategories, kindRole: store.kindRole, catRole: store.catRole, entryRole: store.entryRole, effectiveKind: store.effectiveKind, validateEntry: store.validateEntry, validateTask: store.validateTask, catKinds: store.catKinds },
};
