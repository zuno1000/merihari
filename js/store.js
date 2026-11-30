// merihari ─ store.js: localStorage 読み書き・スキーマ検証・移行(仕様書 §7)
// 同期対象: KEY(merihari.v1)。端末ローカル: LOCAL_KEY(merihari.local)。
// 純関数(defaultSettings / migrate / validateImport)は副作用を持たず、tests から window.M 経由で検証する。

export const KEY = 'merihari.v1';
export const LOCAL_KEY = 'merihari.local';
export const SCHEMA = 1;

import { DEFAULT_COLORS, LEGACY_COLORS } from './palette.js';
import { normalizeRegion, MAX_REGIONS } from './weather.js';
import { normalizeBgm } from './bgm.js';
import { normalizeExt } from './ext.js';
import { normalizeJacket, normalizeItem as normalizeJacketItem } from './jacket.js'; // v0.97・F29(v0.102: お気に入りの 1 件の 検査)
import { normalizeRpg } from './rpg.js'; // v0.98・F30(rpg.js は 何も import しない)
import { normalizeStage } from './stage.js'; // v0.106・F32(stage.js は time.js だけを import)
import { normalizeWatch } from './watch.js'; // v0.103・F31(watch.js も 何も import しない)
import { normalizeArt } from './art.js';
import { normalizeBuddy } from './buddy.js'; // v0.62・F24(buddy.js は store の entryRole を関数の中でしか使わないので、循環しても動く) // v0.58・F23(art.js は何も import しないので循環しない)
import { normalizeFeed } from './feed.js';
import { normalizeVocab, normalizeRec as normalizeVocabRec } from './vocab.js'; // v0.85・F27(vocab.js は time.js だけを import)
import { normalizeSleep } from './sleep.js'; // v0.83・F26(sleep.js は time.js だけを import)
import { normalizePomo } from './pomo.js'; // v0.72・F25(pomo.js は何も import しないので循環しない)
import { normalizeTrain } from './train.js';
import { normalizeDrink, normalizePref as normalizeDrinkPref } from './drinks.js';
import { normalizeItem as normalizeShopping } from './shopping.js';

/** 種別(v0.15.2: ユーザーが増減できる)。work=レポートの「作業」に数える、drift=「ダラダラ」(先週より減ると良い)として数える */
export function defaultKinds() {
  return [
    { id: 'work', name: '作業', work: true, drift: false },
    { id: 'fixed', name: '決まった作業', work: true, drift: false },
    { id: 'life', name: '生活', work: false, drift: false },
    { id: 'rest', name: '休憩', work: false, drift: false },
    { id: 'drift', name: 'ダラダラ', work: false, drift: true },
    { id: 'hobby', name: '趣味', work: false, drift: false },
  ];
}
export const CATEGORY_KINDS = Object.fromEntries(defaultKinds().map((k) => [k.id, k.name]));
/** 種別 id → 役割 { work, drift, rest, name }。settings に kinds が無ければ既定(旧データ・テストの素の settings) */
export function kindRole(settings, kindId) {
  const k = (Array.isArray(settings?.kinds) && settings.kinds.length ? settings.kinds : defaultKinds()).find((x) => x.id === kindId);
  if (k) return { work: !!k.work, drift: !!k.drift, rest: kindId === 'rest', name: k.name };
  return { work: kindId === 'work' || kindId === 'fixed', drift: kindId === 'drift', rest: kindId === 'rest', name: String(kindId || '') };
}
/** カテゴリ id → 役割(カテゴリが無ければ id から推定: rest/sns/life/transit、他は作業) */
export function catRole(settings, catId) {
  const c = (settings?.categories || []).find((x) => x.id === catId);
  return kindRole(settings, c ? c.kind : (catId === 'rest' ? 'rest' : catId === 'sns' ? 'drift' : catId === 'life' || catId === 'transit' || catId === 'sleep' ? 'life' : 'work'));
}
/**
 * 記録ごとの「数え方」(v0.30・F1-20): entry.asKind(種別 id)があればその種別の役割、無ければカテゴリの種別の役割。
 * 「サークル(趣味)でも作業をした日は作業に数える」をカテゴリを分けずに実現する。純関数
 */
export function effectiveKind(settings, entry) {
  const kinds = Array.isArray(settings?.kinds) && settings.kinds.length ? settings.kinds : defaultKinds();
  if (entry && typeof entry.asKind === 'string' && kinds.some((k) => k.id === entry.asKind)) return entry.asKind;
  const c = (settings?.categories || []).find((x) => x.id === entry?.categoryId);
  if (c) return c.kind;
  const id = entry?.categoryId;
  return id === 'rest' ? 'rest' : id === 'sns' ? 'drift' : id === 'life' || id === 'transit' || id === 'sleep' ? 'life' : 'work';
}
/** カテゴリの種別の一覧(v0.31): 主の種別 + ほかの種別(alsoKinds)。純関数 */
export function catKinds(cat) {
  return [cat?.kind, ...((cat && Array.isArray(cat.alsoKinds)) ? cat.alsoKinds : [])].filter((k, i, a) => typeof k === 'string' && a.indexOf(k) === i);
}
export function entryRole(settings, entry) {
  return kindRole(settings, effectiveKind(settings, entry));
}

/** 既定カテゴリ(§3・§13-2)。id は固定で、名前・並び・種別は編集可 */
export function defaultCategories() {
  return [
    { id: 'research', name: '研究', kind: 'work', color: DEFAULT_COLORS.research, order: 1 },
    { id: 'class', name: '授業', kind: 'fixed', color: DEFAULT_COLORS.class, order: 2 },
    { id: 'english', name: '英語', kind: 'work', color: DEFAULT_COLORS.english, order: 3 },
    { id: 'job', name: 'バイト', kind: 'fixed', color: DEFAULT_COLORS.job, order: 4 },
    { id: 'hunt', name: '就活', kind: 'work', color: DEFAULT_COLORS.hunt, order: 5 },
    { id: 'life', name: '生活', kind: 'life', color: DEFAULT_COLORS.life, order: 6 },
    { id: 'rest', name: '休憩', kind: 'rest', color: DEFAULT_COLORS.rest, order: 7 },
    { id: 'sns', name: 'SNS・動画', kind: 'drift', color: DEFAULT_COLORS.sns, order: 8 },
    { id: 'transit', name: '移動', kind: 'life', color: DEFAULT_COLORS.transit, order: 9 },
    { id: 'sleep', name: '睡眠', kind: 'life', color: DEFAULT_COLORS.sleep, order: 10 }, // v0.12: 既定で用意(ワンタップで寝る/起きるを記録)
    { id: 'other', name: 'その他', kind: 'work', color: DEFAULT_COLORS.other, order: 11 },
  ];
}

/** お金のカテゴリ(v0.19・F10)。続かない理由の 1 位は「カテゴリ分類」なので少なく。id は固定・名前と色は編集可・消す代わりに非表示 */
export function defaultMoneyCategories() {
  return [
    { id: 'food', name: '食費', color: '#f9cfa8', order: 1 },
    { id: 'daily', name: '日用品', color: '#cfe9c3', order: 2 },
    { id: 'transport', name: '交通', color: '#dbe1e8', order: 3 },
    { id: 'social', name: '交際', color: '#f7bdbd', order: 4 },
    { id: 'hobby', name: '趣味', color: '#cfc3ef', order: 5 },
    { id: 'study', name: '学び', color: '#9ccbee', order: 6 },
    { id: 'health', name: '医療・健康', color: '#b4e3d2', order: 7 },
    { id: 'fixed', name: '固定費', color: '#e0dcd3', order: 8 },
    { id: 'misc', name: 'その他', color: '#cfd7e1', order: 9 },
    { id: 'income', name: '収入', color: '#f7e6a8', order: 10, income: true },
  ];
}
/** 既定の設定(§7)。v0.15: 理想スケジュールの設定(ルーティン・習慣・休憩・移動・割合)は廃止し、記録に関わるものだけ */
export function defaultSettings() {
  return {
    moneyCategories: defaultMoneyCategories(), // v0.19: お金のカテゴリ(id ごとに同期で統合)
    budget: { monthMax: null, startBalance: null }, // v0.19: 月の支出の上限(円・null=決めない)。v0.20: 開始残高(null=資産は出さない)
    window: {
      mon: ['07:00', '23:30'], tue: ['07:00', '23:30'], wed: ['07:00', '23:30'],
      thu: ['07:00', '23:30'], fri: ['07:00', '23:30'],
      sat: ['08:00', '23:00'], sun: ['08:00', '23:00'],
    },
    busyMemory: {},          // '曜日:開始分' → categoryId(予定の時間を記録したときに覚える。次からその予定の候補にする)
    dayStart: '00:00',       // タイムラインの1日の始まり(v0.11)。'02:00' なら 2:00〜翌 2:00 を1日として描く(26時に寝る人向け)
    gapAbsorbMin: 10,        // 記録のすき間(v0.12): この分までの空白は次の記録に含める(0 で無効)
    startFromLast: false,    // 記録を始めるとき最後の記録の終わりから数える(v0.13)
    catSchema: 2,            // 既定カテゴリの世代(2: 睡眠を追加)。古いデータに1回だけ足すための印
    habitsMigrated: true,    // v0.15: 旧「毎日の習慣」をタスク(毎日 ◯分)へ移したか
    kinds: defaultKinds(),   // v0.15.2: 種別(増減できる)
    kindSchema: 1,           // 1: 授業・バイトを「決まった作業」へ移した印
    palette: null,           // v0.15.3: 適用中の配色セット id(組み込み pastel/soft/vivid/pt2/mono か自分のセット。null=既定。選ぶと旧既定色の自動置き換えをしない)
    palettes: [],            // v0.15.4: 自分の配色セット [{ id, name, colors: { categoryId: '#rrggbb' } }]
    bgm: normalizeBgm(null),
    stage: normalizeStage(null), // v0.106・F32: ステージと 出る時刻(enabled・lead = 準備と移動の 既定の分)。その日の ボスなどは local.stage(端末ごと)
    watch: normalizeWatch(null), // v0.103・F31: 端末(merihari-watch)への 受け渡し(既定は 切)。enabled と 端末だけの鍵 key(16 進 64 字)。書いた時刻と 指紋は local.watchAt / watchSig(端末ごと)
    rpg: normalizeRpg(null), // v0.98・F30(試作): ステータス(既定は 入)。レベルも HP / MP も 保存せず 記録から 計算する
    jacket: normalizeJacket(null), // v0.97・F29: アルバムジャケット(既定は 入・好みの語・探す国)。見た順の控えは local.jacket(端末ごと)
    ext: normalizeExt(null), // v0.96・F28: 外部のタスクリスト(任意)。enabled と 読むファイルの paths。中身の写しは local.extCache・印は local.extMarks // v0.32・F16: 作業用 BGM(任意)。ホームの ♪・好みのジャンル・YouTube アプリで開く。聞いた曲は data.bgm
    feed: { enabled: false, genres: [], kw: {}, n: 5, off: [], img: true, repo: '', hue: {}, order: [] }, // v0.34・F17(v0.35: off=OFF にした取得元 id・v0.36: img=記事の画像・v0.39: kw={ '*':[共通の語], genre:[語] }・v0.41: repo=自分だけの取得元リポジトリ owner/repo・空なら公開のカタログ): キャッチアップ(任意)。ホームの折りたたみ・ジャンル(空=全部)・気になる語・1 回の件数。開いた / 読まない の印は data.feed
    train: { enabled: false, lines: [] }, // v0.50・F18: 次の電車(任意)。路線 [{ id, name, src:'odpt'|'manual', station, direction, railway, operator, tables?(手入力) }](5 つまで・同期する)。ODPT の時刻表の控えは local.trainCache(端末内・30 日)・トークンは local.odptKey(端末内)
    buddy: { enabled: true, name: 'リブ', tone: 'bright', idle: true, lines: [], custom: [], chars: [{ id: 'main', name: 'リブ', tone: 'bright' }], cur: 'main' }, // chars / cur(v0.68・F24-17): キャラクター [{ id, name, tone }] と 選んでいる id(name / tone は その写し)。 custom(v0.67・F24-16): 足した性格 [{ id, label, hint, base, set }]。 lines(v0.63): 覚えた台詞 [{ k, t, s }]。 v0.62・F24: アシスタント(名前・口調 bright / polite / cool・ホームで声をかける)。絵は端末の IndexedDB、会話の控えは local.buddy
    art: { enabled: true, since: null, set: 'all' }, // set(v0.61): 集めるもの all=名画と写真を交互 / art / photo。 v0.58・F23: 名画のピース(作業 5 分で 1 ピース)。since=数え始めの日(null なら art.EPOCH)。進みは保存せず記録から計算する。見た印は local.art(端末ごと)
    quest: { enabled: true, since: null, book: 'haeotoko' }, // v0.56・F22: 解読(作業の記録時間で小説の続きが開く)。since=数え始めの日(null なら quest.EPOCH)。book=読んでいる本(data/books.json の id・v0.57)。進みは保存せず記録から計算する。読んだ印と音は local.quest(端末ごと)
    drinkPref: {}, // v0.86・F19-14: 飲み物の好みの自己申告 { coffee / sake / wine: { 軸: 1〜5 } }(記録が少ないうちの おすすめのもと)
    vocab: normalizeVocab(null), // v0.85・F27: 英単語(既定は 使わない・1 回 20 問・学習した時間を記録するカテゴリ)。進みは data.vocab
    sleep: normalizeSleep(null), // v0.83・F26: 睡眠の管理(ホームのタイル・目安 7 時間)
    pomo: normalizePomo(null), // v0.72・F25: ポモドーロ(作業 25 分・休憩 5 分・4 セット・音・画面を消さない・通知は切)。走っている回は local.pomo(端末ごと)
    brief: { enabled: true }, // v0.55・F21: ブリーフィング(朝 / 昼 12 時以降 / 19 時以降 に初めて開いたときのシート)。見た印は local.briefSeen(端末ごと)・アイコンの数字は local.appBadge(端末ごと)
    weather: { enabled: false, regions: [] }, // v0.29・F15: 天気(任意)。地域 [{ id, name, lat, lon }](5 つまで・同期する)。取得した天気は local.weatherCache(端末内・1 時間)
    tiles: null,             // v0.26.1・F3-13: レポート「今日」の先頭のタイル(['kind:work','cat:research'…]・選んだ順)。null=既定(defaultTiles: 作業の種別+ダラダラの種別)
    goals: { workMin: null, driftMax: null, chunkMin: 30 }, // v0.17: 1 日の目標。v0.31.4: chunkMin=期限つきの目安の 1 回の大きさ(分・既定 30・plan.CHUNK_MIN)(作業の合計の目標・ダラダラの上限。分。null=決めない)。ふり返りはこれと比べる(無ければ先週平均)
    fieldStamps: {},         // v0.17: スカラー設定(window/dayStart/gapAbsorbMin/startFromLast/goals)ごとの updatedAt。同期で項目ごとに新しい方を採る(「1日の始まり」が他端末の初期値に戻されていた)
    categories: defaultCategories(),
    settingsUpdatedAt: null,
  };
}
/** 同期で項目ごとに新しい方を採るスカラー設定(v0.17) */
export const SCALAR_FIELDS = ['window', 'dayStart', 'gapAbsorbMin', 'startFromLast', 'goals', 'budget', 'tiles', 'weather', 'bgm', 'feed', 'train', 'brief', 'quest', 'art', 'buddy', 'pomo', 'sleep', 'vocab', 'drinkPref', 'ext', 'jacket', 'rpg', 'watch', 'stage'];
/** 天気の設定を正規化(v0.29・F15): enabled は true のときだけ true、地域は 5 つまで・id 必須(無ければ付ける)・name 40 字・緯度経度の範囲。純関数 */
export function normalizeWeather(raw) {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const regions = (Array.isArray(o.regions) ? o.regions : []).map((r) => normalizeRegion(r)).filter(Boolean).slice(0, MAX_REGIONS).map((r, i) => ({ ...r, id: r.id || `r_${i + 1}` }));
  return { enabled: o.enabled === true && regions.length > 0, regions };
}
/** レポートのタイルの既定(v0.26.1・F3-13): 作業として数える種別(設定の順)+ダラダラとして数える種別。純関数 */
export function defaultTiles(settings) {
  const kinds = Array.isArray(settings?.kinds) && settings.kinds.length ? settings.kinds : defaultKinds();
  return [...kinds.filter((k) => k.work).map((k) => `kind:${k.id}`), ...kinds.filter((k) => k.drift && !k.work).map((k) => `kind:${k.id}`)];
}
const TILE_KEY = /^(kind|cat):[A-Za-z0-9_-]{1,40}$/;

/**
 * カテゴリを種別で束ねる(v0.28.1・実機 FB ⑤「カテゴリが増えるほど煩雑」): 設定の種別の順に { id, name, cats }。カテゴリが 1 つも無い種別は出さない。
 * 種別が無い(消えた)カテゴリは末尾の 'other'「その他」に。純関数
 */
export function kindGroups(settings, cats, { fav = false } = {}) {
  const kinds = Array.isArray(settings?.kinds) && settings.kinds.length ? settings.kinds : defaultKinds();
  const groups = kinds.map((k) => ({ id: k.id, name: k.name, cats: cats.filter((c) => c.kind === k.id) })).filter((g) => g.cats.length); // v0.31.1: チップは主の種別の束にだけ(ほかの種別はタップのあとに選ぶ)
  const rest = cats.filter((c) => !kinds.some((k) => k.id === c.kind));
  if (rest.length) groups.push({ id: 'other', name: 'その他', cats: rest });
  // v0.30(F1-21 お気に入り): fav=true なら ★ を付けたカテゴリの束を先頭に(id 'fav'・fav: true)。1 つも無ければ付けない
  if (fav) { const favs = cats.filter((c) => c.fav); if (favs.length) groups.unshift({ id: 'fav', name: '★', fav: true, cats: favs }); }
  return groups;
}
/** 種別で絞る価値があるか: 種別が 2 つ以上あり、カテゴリが min(既定 8)以上。★ の束があれば(種別が 2 つ以上なら)件数に関わらず絞る。純関数 */
export const KIND_FILTER_MIN = 8;
export function needsKindFilter(groups, min = KIND_FILTER_MIN) {
  const real = groups.filter((g) => !g.fav);
  if (real.length < 2) return false;
  if (groups.some((g) => g.fav)) return true;
  return real.reduce((a, g) => a + g.cats.length, 0) >= min;
}
/** 並べ替え(v0.28.1・設定のドラッグ): list の from 番目を to 番目へ動かした新しい配列(order は 1 から振り直す)。範囲外や同じ位置ならそのまま(同じ参照を返す)。純関数 */
export function moveItem(list, from, to) {
  if (!Array.isArray(list) || from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list;
  const out = list.slice();
  const [x] = out.splice(from, 1);
  out.splice(to, 0, x);
  return out.map((c, i) => ({ ...c, order: i + 1 }));
}

export function defaultData() {
  return {
    schema: SCHEMA,
    settings: defaultSettings(),
    entries: {},
    tasks: {},
    plans: {},
    reports: {},
    ledger: {},
    diary: {},   // v0.18: 日記(日付キー → { date, mood, good, hard, tomorrow, note, updatedAt, deletedAt })
    money: {},   // v0.19: お金(id → { id, date, time, amount, type, categoryId, note, entryId, updatedAt, deletedAt })
    wants: {},   // v0.20: ほしいもの(id → { id, name, price, targetDate, categoryId, note, doneAt, updatedAt, deletedAt })
    recurring: {}, // v0.47: 定期(F10-10・id → { id, name, amount, type:'out'|'in', day(1〜31), via(支払いサービス / 振込先), categoryId, note, updatedAt, deletedAt })。サブスクの支払日と給料日。自動では記録しない
    planBlocks: {}, // v0.23: 自分で置く予定(id → { id, date, start:'HH:MM', end:'HH:MM', categoryId, taskId, note, updatedAt, deletedAt })。自動生成はしない(F12)
    busyNotes: {}, // v0.22: 予定(カレンダーの busy)のメモ('日付:開始分' → { id, date, start, text, updatedAt, deletedAt })。本文は自分で書いた短文だけ(予定の中身は取得しない)
    kiai: {},    // v0.25: 気合(F13・id → { id, date, time:'HH:MM', categoryId|null, entryId|null, updatedAt, deletedAt })。「気合を入れた」瞬間の印。ワンタップ・中身は持たない
    bgm: {},     // v0.32: 聞いた BGM(F16・動画 id → { id, at(ISO), date, rating: 1|-1|null, updatedAt, deletedAt })。同じ曲を二度すすめないための印と 👍 / 👎
    shopping: {}, // v0.52: 買い物リスト(F20・id → { id, name, qty, note, doneAt, updatedAt, deletedAt })
    drinks: {},  // v0.51: 飲んだもの(F19・id → { id, kind:'coffee'|'sake'|'wine'|'beer'|'other', name, maker, place, date, taste:{軸:1〜5}, overall:0.0〜5.0, note, photo:bool(写真は端末の IndexedDB・同期しない), updatedAt, deletedAt })
    feed: {},    // v0.34: 記事の印(F17・記事 id → { id, state:'open'|'skip', at(ISO), date, updatedAt, deletedAt })。開いた / 読まない 記事を次から出さない
    vocab: {},   // v0.85: 英単語の進み(F27・id → 単語 { id: en, s: [段, 期限, 正解, ミス, 続けてのミス, 戻る段, 最後に解いた時刻] | null, my, ja, pos, updatedAt, deletedAt } / 日 { id: 'd:日付', n, ok, updatedAt, deletedAt })
    jacket: {},  // v0.102: ジャケットの お気に入り(F29-9・アルバムの id → { id, name, artist, art(画像の場所), year, genre, url, at(ISO), updatedAt, deletedAt })。画像そのものは 置かない
    meta: { resetAt: null, lastSyncAt: null, setupAt: null, appVersion: null },
  };
}

export function defaultLocal() {
  return { busyCache: null, uiState: { tab: 'today' }, pendingSync: false, gAuthed: false, lastSyncAt: 0, syncHint: '', clientIdOverride: '', ai: { enabled: false, shortcutName: 'メリハリ' } }; // ai(v0.21): 端末ごとの任意機能(同期しない)
}

const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
const isHM = (s) => typeof s === 'string' && /^\d{1,2}:\d{2}$/.test(s);
const posInt = (v, dflt) => (Number.isFinite(+v) && +v > 0 ? Math.round(+v) : dflt);

const LEGACY_SETTING_KEYS = ['routines', 'transitMin', 'outingDefault', 'outingDays', 'outingMemory', 'outingByBusy', 'outingMinBusyMin', 'transitMemory', 'habits', 'restEvery', 'longRest', 'eveningRest', 'ratio', 'weeklyReviewDay'];
function normalizeSettings(raw) {
  const d = defaultSettings();
  if (!isObj(raw)) return d;
  const s = {}; for (const k of Object.keys(raw)) if (!UNSAFE_KEYS.has(k)) s[k] = raw[k]; // 未知キーは保持(前方互換)・危険なキーは捨てる
  // window: 曜日ごとに ['HH:MM','HH:MM'] でなければ既定
  const w = {};
  for (const k of Object.keys(d.window)) {
    const v = raw.window?.[k];
    w[k] = Array.isArray(v) && isHM(v[0]) && isHM(v[1]) ? [v[0], v[1]] : d.window[k];
  }
  s.window = w;
  s.busyMemory = {};
  if (isObj(raw.busyMemory)) for (const [k, v] of Object.entries(raw.busyMemory)) if (/^[0-6]:\d{1,4}$/.test(k) && typeof v === 'string' && v.length <= 40) s.busyMemory[k] = v;
  s.dayStart = isHM(raw.dayStart) && /^0[0-6]:[0-5]\d$/.test(raw.dayStart) ? raw.dayStart : d.dayStart;
  s.startFromLast = raw.startFromLast === true;
  s.gapAbsorbMin = Number.isFinite(+raw.gapAbsorbMin) && +raw.gapAbsorbMin >= 0 && +raw.gapAbsorbMin <= 60 ? Math.round(+raw.gapAbsorbMin) : d.gapAbsorbMin;
  // 種別(v0.15.2): 無ければ既定。カテゴリの種別は存在するものだけ(無ければ work か先頭)
  const kindsRaw = Array.isArray(raw.kinds) ? raw.kinds.filter((k) => isObj(k) && k.id && String(k.name || '').length <= 40).map((k) => ({ id: String(k.id).slice(0, 40), name: String(k.name || k.id).slice(0, 40), work: k.work === true, drift: k.drift === true, ...(typeof k.updatedAt === 'string' ? { updatedAt: k.updatedAt.slice(0, 40) } : {}) })) : null;
  s.kinds = kindsRaw && kindsRaw.length ? kindsRaw : defaultKinds();
  const kindIds = new Set(s.kinds.map((k) => k.id));
  const kindFallback = kindIds.has('work') ? 'work' : s.kinds[0].id;
  s.categories = (Array.isArray(raw.categories) && raw.categories.length ? raw.categories : d.categories).filter((c) => isObj(c) && c.id).map((c, i) => ({
        ...c, id: String(c.id), name: String(c.name || c.id),
        kind: typeof c.kind === 'string' && kindIds.has(c.kind) ? c.kind : kindFallback,
        // v0.31(F1-20 改): ほかの種別でも記録できる(存在する種別だけ・主の種別は除く・重複なし・5 つまで)
        alsoKinds: (Array.isArray(c.alsoKinds) ? c.alsoKinds : []).filter((k, j, a) => typeof k === 'string' && kindIds.has(k) && k !== (typeof c.kind === 'string' && kindIds.has(c.kind) ? c.kind : kindFallback) && a.indexOf(k) === j).slice(0, 5),
        archived: c.archived === true, // v0.15.2: 消す代わりに非表示(記録は名前と色のまま残る)
        fav: c.fav === true, // v0.30: お気に入り(チップの先頭の ★ の束に出す)
        color: typeof c.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(c.color)
          ? (!raw.palette && (LEGACY_COLORS[c.id] || []).includes(c.color.toLowerCase()) ? DEFAULT_COLORS[c.id] : c.color) // 過去の既定色は新しい既定色へ(自分で選んだ色・配色のプリセットを選んだあとは保持)
          : (DEFAULT_COLORS[c.id] || DEFAULT_COLORS.life),
        order: Number.isFinite(+c.order) ? +c.order : i + 1,
      }));
  // v0.12: 既定カテゴリに「睡眠」を足す(古いデータには1回だけ。消したら戻さない)
  s.catSchema = Number.isFinite(+raw.catSchema) ? +raw.catSchema : 1;
  if (s.catSchema < 2) { if (!s.categories.some((c) => c.id === 'sleep')) s.categories.push({ id: 'sleep', name: '睡眠', kind: 'life', color: DEFAULT_COLORS.sleep, order: s.categories.length + 1 }); s.catSchema = 2; }
  // v0.15.2: 旧データの 授業・バイト を「決まった作業」へ 1 回だけ移す(種別を自分で定義していれば触らない)
  s.kindSchema = Number.isFinite(+raw.kindSchema) ? +raw.kindSchema : 0;
  if (s.kindSchema < 1) { if (!kindsRaw && kindIds.has('fixed')) for (const c of s.categories) if ((c.id === 'class' || c.id === 'job') && c.kind === 'work') c.kind = 'fixed'; s.kindSchema = 1; }
  // v0.15: 理想スケジュール用の設定は捨てる(習慣は migrate でタスクへ移してから habitsMigrated を立てる)
  s.palette = typeof raw.palette === 'string' && raw.palette.length <= 40 ? raw.palette : null;
  s.palettes = Array.isArray(raw.palettes) ? raw.palettes.filter((p) => isObj(p) && p.id).slice(0, 50).map((p) => { const colors = {}; if (isObj(p.colors)) for (const [k, v] of Object.entries(p.colors)) if (safeKey(k) && typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v)) colors[k] = v.toLowerCase(); const extra = Array.isArray(p.extra) ? p.extra.filter((v) => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v)).map((v) => v.toLowerCase()).slice(0, 24) : []; return { id: String(p.id).slice(0, 40), name: String(p.name || '配色').slice(0, 40), colors, extra, ...(typeof p.updatedAt === 'string' ? { updatedAt: p.updatedAt.slice(0, 40) } : {}) }; }) : []; // v0.29.3: extra=予備の色(新しいカテゴリに順に使う・パレットにも出す)
  // v0.17: 1 日の目標(分)。作業は 15 分〜16 時間、ダラダラの上限は 0〜12 時間。他は null
  const gMin = (v, max) => (v != null && v !== '' && Number.isFinite(+v) && +v >= 0 && +v <= max ? Math.round(+v) : null);
  const gw = isObj(raw.goals) ? gMin(raw.goals.workMin, 960) : null;
  const gc = isObj(raw.goals) ? gMin(raw.goals.chunkMin, 180) : null; // v0.31.4: 塊の大きさは 15〜180 分。他は既定の 30
  s.goals = { workMin: gw != null && gw >= 15 ? gw : null, driftMax: isObj(raw.goals) ? gMin(raw.goals.driftMax, 720) : null, chunkMin: gc != null && gc >= 15 ? gc : d.goals.chunkMin };
  // v0.26.1: レポートのタイル('kind:id' / 'cat:id' の文字列だけ・6 つまで・無ければ null=既定)
  s.tiles = Array.isArray(raw.tiles) ? raw.tiles.filter((x) => typeof x === 'string' && TILE_KEY.test(x)).slice(0, 6) : null;
  s.weather = normalizeWeather(raw.weather); // v0.29・F15
  s.bgm = normalizeBgm(raw.bgm); // v0.32・F16
  s.ext = normalizeExt(raw.ext); // v0.96・F28
  s.jacket = normalizeJacket(raw.jacket); // v0.97・F29
  s.rpg = normalizeRpg(raw.rpg); // v0.98・F30
  s.watch = normalizeWatch(raw.watch); // v0.103・F31
  s.stage = normalizeStage(raw.stage); // v0.106・F32
  s.feed = normalizeFeed(raw.feed); // v0.34・F17
  s.train = normalizeTrain(raw.train); // v0.50・F18
  s.quest = { enabled: !(isObj(raw.quest) && raw.quest.enabled === false), since: isObj(raw.quest) && typeof raw.quest.since === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.quest.since) ? raw.quest.since : null, book: isObj(raw.quest) && typeof raw.quest.book === 'string' && /^[a-z0-9_-]{1,40}$/.test(raw.quest.book) ? raw.quest.book : 'haeotoko' }; // v0.56・F22: 解読(既定は有効・quest.normalizeQuest と同じ形。v0.57: book)
  s.art = normalizeArt(raw.art); // v0.58・F23
  s.buddy = normalizeBuddy(raw.buddy); // v0.62・F24
  s.pomo = normalizePomo(raw.pomo); // v0.72・F25
  s.sleep = normalizeSleep(raw.sleep); // v0.83・F26
  s.vocab = normalizeVocab(raw.vocab); // v0.85・F27
  s.drinkPref = normalizeDrinkPref(raw.drinkPref); // v0.86・F19-14
  s.brief = { enabled: !(isObj(raw.brief) && raw.brief.enabled === false), ...(isObj(raw.brief) && [0, 1320, 1440].includes(raw.brief.bed) ? { bed: raw.brief.bed } : {}) }; // v0.55・F21: ブリーフィング(既定は有効)。bed(v0.76): 寝る前の枠の時刻(分・0 = 出さない・既定 23:00 は持たない)
  s.fieldStamps = {};
  if (isObj(raw.fieldStamps)) for (const k of SCALAR_FIELDS) if (typeof raw.fieldStamps[k] === 'string') s.fieldStamps[k] = raw.fieldStamps[k].slice(0, 40);
  // v0.19: お金のカテゴリ(無ければ既定)と月の予算
  const normMC = (list) => list.filter((c) => isObj(c) && c.id).map((c, i) => ({ id: String(c.id).slice(0, 40), name: String(c.name || c.id).slice(0, 40), color: typeof c.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(c.color) ? c.color.toLowerCase() : '#cfd7e1', order: Number.isFinite(+c.order) ? +c.order : i + 1, archived: c.archived === true, ...(c.income === true ? { income: true } : {}), ...(typeof c.updatedAt === 'string' ? { updatedAt: c.updatedAt.slice(0, 40) } : {}) }));
  const mcRaw = Array.isArray(raw.moneyCategories) ? normMC(raw.moneyCategories) : [];
  s.moneyCategories = mcRaw.length ? mcRaw : normMC(defaultMoneyCategories()); // 既定も同じ形に(migrate の冪等性)
  const bm = isObj(raw.budget) && raw.budget.monthMax != null && raw.budget.monthMax !== '' && Number.isFinite(+raw.budget.monthMax) && +raw.budget.monthMax > 0 && +raw.budget.monthMax <= 100000000 ? Math.round(+raw.budget.monthMax) : null;
  const sb = isObj(raw.budget) && raw.budget.startBalance != null && raw.budget.startBalance !== '' && Number.isFinite(+raw.budget.startBalance) && Math.abs(+raw.budget.startBalance) <= 1000000000 ? Math.round(+raw.budget.startBalance) : null;
  s.budget = { monthMax: bm, startBalance: sb }; // v0.20: 開始残高(資産 = 開始残高 + これまでの収入 − 支出)
  s.habitsMigrated = raw.habitsMigrated === true;
  if (s.habitsMigrated || !Array.isArray(raw.habits) || !raw.habits.length) s.habitsMigrated = true;
  for (const k of LEGACY_SETTING_KEYS) if (k !== 'habits' || s.habitsMigrated) delete s[k];
  s.settingsUpdatedAt = typeof raw.settingsUpdatedAt === 'string' ? raw.settingsUpdatedAt : null;
  return s;
}

/** v0.15: 旧 settings.habits({id,name,categoryId,min}) を「毎日 ◯分」のタスクへ移す(1回だけ・同じ id があれば足さない)。純関数 */
export function migrateHabits(settings, tasks) {
  const out = { ...tasks };
  if (settings.habitsMigrated || !Array.isArray(settings.habits)) return { settings: { ...settings, habitsMigrated: true, habits: undefined }, tasks: out };
  for (const h of settings.habits) {
    if (!isObj(h) || !h.name) continue;
    const id = 'habit_' + String(h.id || h.name);
    if (out[id]) continue;
    out[id] = { id, name: String(h.name).slice(0, 200), kind: 'duty', deadline: null, remainingH: 0, minUnit: 15, remainingSetAt: null, categoryId: String(h.categoryId || 'other'), starter: '', repeat: { type: 'daily', min: posInt(h.min, 30) }, note: '', doneAt: null, updatedAt: nowISO(), deletedAt: null };
  }
  const s2 = { ...settings, habitsMigrated: true }; delete s2.habits;
  return { settings: s2, tasks: out };
}

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const safeKey = (k) => typeof k === 'string' && k.length <= 120 && !UNSAFE_KEYS.has(k);
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const optStr = (v, max) => (typeof v === 'string' ? v.slice(0, max) : v == null ? null : null);
const str = (v, max, dflt = '') => (typeof v === 'string' ? v.slice(0, max) : dflt);
const num = (v, min, max, dflt) => (Number.isFinite(+v) && +v >= min && +v <= max ? +v : dflt);
const BLOCK_TYPES = new Set(['busy', 'transit', 'routine', 'habit', 'task', 'rest', 'sleep']);
/** id → record のマップを検証しながら作り直す。validate が null を返したレコードは捨てる */
function cleanMap(raw, validate) {
  const out = {};
  if (!isObj(raw)) return out;
  for (const k of Object.keys(raw)) {
    if (!safeKey(k)) continue;
    const v = validate(raw[k], k);
    if (v) out[k] = v;
  }
  return out;
}
function stripUnsafe(rec) { const o = {}; for (const k of Object.keys(rec)) if (safeKey(k)) o[k] = rec[k]; return o; }
export function validateEntry(r, id) {
  if (!isObj(r) || !isDate(r.date) || !isHM(r.start) || (r.end != null && !isHM(r.end))) return null;
  return { ...stripUnsafe(r), id: String(r.id || id), date: r.date, start: r.start, end: r.end == null ? null : r.end, categoryId: str(r.categoryId, 40, 'other'), taskId: optStr(r.taskId, 80), note: str(r.note, 500),
    plannedMin: r.plannedMin == null ? null : num(r.plannedMin, 0, 1440, null), asKind: optStr(r.asKind, 40), // asKind: v0.30・F1-20(種別 id・null=カテゴリの種別どおり)
    updatedAt: optStr(r.updatedAt, 40), deletedAt: optStr(r.deletedAt, 40) };
}
export function validateTask(r, id) {
  if (!isObj(r) || typeof r.name !== 'string') return null;
  const rep = isObj(r.repeat) && r.repeat.type === 'weekly' ? { type: 'weekly', hours: num(r.repeat.hours, 0.5, 200, 5), weekEnd: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].includes(r.repeat.weekEnd) ? r.repeat.weekEnd : 'sun' }
    : isObj(r.repeat) && r.repeat.type === 'daily' ? { type: 'daily', min: num(r.repeat.min, 5, 600, 30) } : null; // v0.15: 毎日 ◯分(旧「習慣」)
  return { ...stripUnsafe(r), id: String(r.id || id), name: r.name.slice(0, 200), kind: r.kind === 'wish' ? 'wish' : r.kind === 'memo' ? 'memo' : 'duty', deadline: optStr(r.deadline, 20), remainingH: num(r.remainingH, 0, 10000, 0), // v0.22: kind 'memo'=メモ(雑に書き残す・目安を持たない)
    minUnit: num(r.minUnit, 5, 600, 30), remainingSetAt: optStr(r.remainingSetAt, 40) || optStr(r.updatedAt, 40), categoryId: str(r.categoryId, 40, 'other'), starter: str(r.starter, 300), repeat: rep, note: str(r.note, 2000), doneAt: optStr(r.doneAt, 40), updatedAt: optStr(r.updatedAt, 40), deletedAt: optStr(r.deletedAt, 40),
    checks: Array.isArray(r.checks) ? r.checks.filter(isDate).slice(-400) : [], // v0.16: 習慣の「済んだ」の印(日付キー)
    noTime: r.noTime === true,                       // v0.17: 時間を計らないタスク(用事: 銀行・メール。チェックで済ませる)
    recur: r.recur === 'weekly' ? 'weekly' : null,
    overdueKeep: optStr(r.overdueKeep, 20) }; // v0.60・F5-17: 「期限切れのまま置く」の印(そのときの期限。plan.overdueKept) // v0.17: 期限つきタスクの繰り返し(毎週の課題: 済んで期限を過ぎたら翌週の同じ曜日が期限になって戻る)
}
export function validatePlan(r, id) {
  if (!isObj(r) || !isDate(r.date || id)) return null;
  const blocks = (Array.isArray(r.blocks) ? r.blocks : []).filter((b) => isObj(b) && BLOCK_TYPES.has(b.type) && Number.isFinite(+b.start) && Number.isFinite(+b.end) && +b.end > +b.start)
    .map((b) => ({ ...stripUnsafe(b), id: str(b.id, 80, ''), type: b.type, start: Math.max(0, Math.min(1440, +b.start)), end: Math.max(0, Math.min(1440, +b.end)), name: str(b.name, 200) }));
  return { ...stripUnsafe(r), date: r.date || id, blocks, skipped: (Array.isArray(r.skipped) ? r.skipped : []).filter((x) => typeof x === 'string').slice(0, 200),
    shortfall: (Array.isArray(r.shortfall) ? r.shortfall : []).filter((x) => isObj(x) && typeof x.taskId === 'string').map((x) => ({ taskId: x.taskId, min: num(x.min, 0, 1440, 0) })),
    generatedAt: optStr(r.generatedAt, 40), confirmedAt: optStr(r.confirmedAt, 40), updatedAt: optStr(r.updatedAt, 40) };
}
export function validateReport(r, id) {
  if (!isObj(r)) return null;
  const strs = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === 'string').map((x) => x.slice(0, 300)).slice(0, 10) : []);
  const by = {};
  if (isObj(r.byCategory)) for (const k of Object.keys(r.byCategory)) if (safeKey(k) && isObj(r.byCategory[k])) by[k] = { planned: num(r.byCategory[k].planned, 0, 1440, 0), actual: num(r.byCategory[k].actual, 0, 1440, 0), baseline: r.byCategory[k].baseline == null ? null : num(r.byCategory[k].baseline, 0, 1440, null) };
  const byKind = {};
  if (isObj(r.byKind)) for (const k of Object.keys(r.byKind)) if (safeKey(k)) byKind[k] = num(r.byKind[k], 0, 1800, 0); // v0.43.2: 種別ごとの合計(asKind 反映)
  return { ...stripUnsafe(r), date: r.date || id, byCategory: by, byKind: isObj(r.byKind) ? byKind : null, lines: strs(r.lines), positive: strs(r.positive), improve: strs(r.improve), tomorrow: optStr(r.tomorrow, 300),
    workMin: num(r.workMin, 0, 1440, 0), plannedWorkMin: num(r.plannedWorkMin, 0, 1440, 0), driftMin: num(r.driftMin, 0, 1440, 0), unloggedMin: num(r.unloggedMin, 0, 1440, 0), coverage: num(r.coverage, 0, 1, 0), loggedMin: num(r.loggedMin, 0, 1440, 0), streak: num(r.streak, 0, 100000, 0), finalizedAt: optStr(r.finalizedAt, 40) };
}
export function validateLedger(r) { return isObj(r) ? { usableMin: num(r.usableMin, 0, 1440, 0), workMin: num(r.workMin, 0, 1440, 0) } : null; }
/** お金(v0.19・F10): 金額は 1〜1 億の整数(円)。type は out/in。time は 'HH:MM' か null */
export function validateMoney(r, id) {
  if (!isObj(r) || !isDate(r.date) || !(Number.isFinite(+r.amount) && +r.amount > 0 && +r.amount <= 100000000)) return null;
  return { ...stripUnsafe(r), id: String(r.id || id), date: r.date, time: isHM(r.time) ? r.time : null, amount: Math.round(+r.amount), type: r.type === 'in' ? 'in' : 'out', categoryId: str(r.categoryId, 40, 'misc'), note: str(r.note, 200), entryId: optStr(r.entryId, 80), recurringId: optStr(r.recurringId, 80), updatedAt: optStr(r.updatedAt, 40), deletedAt: optStr(r.deletedAt, 40) }; // v0.47: recurringId=定期から記録した印
}
/** 定期(v0.47・F10-10): 名前は必須、金額は 1〜1 億の整数、type は out/in、day は 1〜31(月末は 31)。via は 支払いサービス / 振込先(自由記述・60 字) */
export function validateRecurring(r, id) {
  if (!isObj(r) || typeof r.name !== 'string' || !r.name.trim() || !(Number.isFinite(+r.amount) && +r.amount > 0 && +r.amount <= 100000000)) return null;
  return { ...stripUnsafe(r), id: String(r.id || id), name: r.name.slice(0, 100), amount: Math.round(+r.amount), type: r.type === 'in' ? 'in' : 'out', day: Math.round(num(r.day, 1, 31, 1)), via: str(r.via, 60), categoryId: str(r.categoryId, 40, r.type === 'in' ? 'income' : 'fixed'), note: str(r.note, 200), updatedAt: optStr(r.updatedAt, 40), deletedAt: optStr(r.deletedAt, 40) };
}
/** ほしいもの(v0.20・F10-8): 名前は必須、値段は 0〜1 億の整数、目標日は任意 */
/** 飲んだもの(v0.51・F19): drinks.normalizeDrink に任せる(名前必須・種類は既知・味は 1〜5・総評は 0.0〜5.0) */
/** 買い物(v0.52・F20) */
export function validateShopping(r, id) { const x = normalizeShopping(r, id); return x ? { ...stripUnsafe(r), ...x } : null; }
/** 英単語の進み(v0.85・F27): vocab.normalizeRec に任せる(単語か 日) */
export function validateVocab(r, id) { const x = normalizeVocabRec(r, id); return x ? { ...stripUnsafe(r), ...x } : null; }
export function validateDrink(r, id) { const d = normalizeDrink(r, id); return d ? { ...stripUnsafe(r), ...d } : null; }
export function validateWant(r, id) {
  if (!isObj(r) || typeof r.name !== 'string' || !r.name.trim()) return null;
  return { ...stripUnsafe(r), id: String(r.id || id), name: r.name.slice(0, 100), price: Number.isFinite(+r.price) && +r.price >= 0 && +r.price <= 100000000 ? Math.round(+r.price) : 0, targetDate: isDate(r.targetDate) ? r.targetDate : null, categoryId: str(r.categoryId, 40, 'hobby'), note: str(r.note, 500), doneAt: optStr(r.doneAt, 40), updatedAt: optStr(r.updatedAt, 40), deletedAt: optStr(r.deletedAt, 40) };
}
/** 予定(v0.23・F12): 自分で置く予定ブロック。開始・終了は 'HH:MM'(深夜は 30:00 まで)・終了は開始より後 */
export function validatePlanBlock(r, id) {
  if (!isObj(r) || !isDate(r.date) || !isHM(r.start) || !isHM(r.end)) return null;
  const min = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
  if (!(min(r.end) > min(r.start)) || min(r.end) > 1800) return null;
  return { ...stripUnsafe(r), id: String(r.id || id), date: r.date, start: r.start, end: r.end, categoryId: str(r.categoryId, 40, 'other'), taskId: optStr(r.taskId, 80), note: str(r.note, 200), updatedAt: optStr(r.updatedAt, 40), deletedAt: optStr(r.deletedAt, 40) };
}
/** 予定のメモのキー(v0.22・F6-6): 日付と開始分。1440 以上(その日の深夜=暦では翌日)は翌日の分に正規化する(純関数) */
export function busyNoteKey(date, startMin) {
  let d = date, m = Math.round(+startMin || 0);
  while (m >= 1440) { m -= 1440; d = nextDate(d); }
  return `${d}:${m}`;
}
function nextDate(key) { const d = new Date(key + 'T00:00'); d.setDate(d.getDate() + 1); const z = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`; }
/** 予定のメモ(v0.22・F6-6): キー=日付:開始分。本文は 200 字まで */
export function validateBusyNote(r, id) {
  if (!isObj(r)) return null;
  const m = /^(\d{4}-\d{2}-\d{2}):(\d{1,4})$/.exec(String(r.id || id));
  if (!m || !isDate(m[1]) || +m[2] >= 1440) return null;
  return { ...stripUnsafe(r), id: `${m[1]}:${+m[2]}`, date: m[1], start: +m[2], text: str(r.text, 200), updatedAt: optStr(r.updatedAt, 40), deletedAt: optStr(r.deletedAt, 40) };
}
/** 気合(v0.25・F13): 日付と時刻('HH:MM'・深夜は 30:00 まで)。タグ(カテゴリ id)とメモ(200 字)は任意(v0.25.1) */
/** ジャケットの お気に入り(v0.102・F29-9): 中身は jacket.normalizeItem で 検査(id は 数字・画像は Apple の置き場の URL だけ)。at は 付けた時刻 */
export function validateJacketFav(r, id) {
  if (!isObj(r)) return null;
  const it = normalizeJacketItem({ ...r, id: r.id || id });
  return it ? { ...stripUnsafe(r), ...it, at: str(r.at, 40), updatedAt: optStr(r.updatedAt, 40), deletedAt: optStr(r.deletedAt, 40) } : null;
}
/** 聞いた BGM(v0.32・F16): id は YouTube の動画 id(英数 _ - の 6〜20 字)・at は ISO・rating は 1 / -1 / null */
export function validateBgmPlay(r, id) {
  const vid = String((isObj(r) && r.id) || id || '');
  if (!isObj(r) || !/^[A-Za-z0-9_-]{6,20}$/.test(vid) || typeof r.at !== 'string' || !r.at) return null;
  return { ...stripUnsafe(r), id: vid, at: r.at.slice(0, 40), date: isDate(r.date) ? r.date : r.at.slice(0, 10), rating: r.rating === 1 || r.rating === -1 ? r.rating : null, updatedAt: optStr(r.updatedAt, 40), deletedAt: optStr(r.deletedAt, 40) };
}
/** 記事の印(v0.34・F17): id は feed.json の記事 id(16 進 8〜16 桁)・state は open(開いた)/ skip(読まない)/ save(ブックマーク・v0.38: 題名 t / tj・URL u(http(s))・出どころ s・ジャンル g も持つ)・at は ISO */
export function validateFeedMark(r, id) {
  const fid = String((isObj(r) && r.id) || id || '');
  if (!isObj(r) || !/^[a-f0-9]{8,16}$/.test(fid) || typeof r.at !== 'string' || !r.at) return null;
  const u = typeof r.u === 'string' && /^https?:\/\/\S+$/.test(r.u) ? r.u.slice(0, 500) : null;
  const extra = {}; for (const [k, n] of [['t', 200], ['tj', 200], ['s', 40], ['g', 20]]) if (typeof r[k] === 'string' && r[k]) extra[k] = r[k].slice(0, n); if (u) extra.u = u;
  const base = stripUnsafe(r); for (const k of ['t', 'tj', 'u', 's', 'g']) delete base[k]; // 検証を通らなかった値(javascript: の URL など)を残さない
  return { ...base, ...extra, id: fid, state: r.state === 'skip' ? 'skip' : r.state === 'save' ? 'save' : 'open', at: r.at.slice(0, 40), date: isDate(r.date) ? r.date : r.at.slice(0, 10), updatedAt: optStr(r.updatedAt, 40), deletedAt: optStr(r.deletedAt, 40) };
}
export function validateKiai(r, id) {
  if (!isObj(r) || !isDate(r.date) || !isHM(r.time)) return null;
  return { ...stripUnsafe(r), id: String(r.id || id), date: r.date, time: r.time, categoryId: optStr(r.categoryId, 40), note: str(r.note, 200), updatedAt: optStr(r.updatedAt, 40), deletedAt: optStr(r.deletedAt, 40) };
}
/** 日記(v0.18・F9): 1 日 1 件(キー=日付)。気分 1〜5 か null(v0.26: 満足 sat・疲れ tired も同じ)、3 つの欄とメモは文字列(2000 字まで) */
export function validateDiary(r, id) {
  if (!isObj(r) || !isDate(r.date || id)) return null;
  const lv = (v) => (v != null && Number.isInteger(+v) && +v >= 1 && +v <= 5 ? +v : null); // 1〜5 の整数か null
  const mood = lv(r.mood), tired = lv(r.tired);
  const energy = lv(r.energy) ?? (tired != null ? 6 - tired : null); // v0.26.1: 疲れ(1=元気〜5=くたくた)は 元気(5=元気)へ引き継ぐ
  return { ...stripUnsafe(r), date: r.date || id, mood, sat: lv(r.sat), tired, energy, good: str(r.good, 2000), hard: str(r.hard, 2000), tomorrow: str(r.tomorrow, 2000), note: str(r.note, 4000), ai: str(r.ai, 6000), updatedAt: optStr(r.updatedAt, 40), deletedAt: optStr(r.deletedAt, 40) }; // ai: v0.29.4・AI の返事(F11-6)
}

/** 読み込んだ JSON を現在のスキーマへ正規化する。壊れた部分だけ既定値に戻し、未知キーは保持する(純関数)。レコードは型を検証する */
export function migrate(raw) {
  const d = defaultData();
  if (!isObj(raw)) return d;
  const out = stripUnsafe(raw);
  out.schema = SCHEMA;
  out.settings = normalizeSettings(raw.settings);
  out.entries = cleanMap(raw.entries, validateEntry);
  // v0.15.6: 記録にだけ残っているカテゴリ(「非表示」方式になる前に消したもの)は、名前の無い非表示カテゴリとして復元する(id のまま表示しない。設定で名前を付け直せる)
  const known = new Set(out.settings.categories.map((c) => c.id));
  for (const e of Object.values(out.entries)) {
    if (e.deletedAt || !e.categoryId || known.has(e.categoryId)) continue;
    known.add(e.categoryId);
    out.settings.categories.push({ id: e.categoryId, name: '消したカテゴリ', kind: (out.settings.kinds.find((k) => k.id === 'work') || out.settings.kinds[0]).id, color: DEFAULT_COLORS.other, order: out.settings.categories.length + 1, archived: true, fav: false, alsoKinds: [], restored: true }); // fav / alsoKinds: normalize と同じ形にして冪等に
  }
  out.tasks = cleanMap(raw.tasks, validateTask);
  if (!out.settings.habitsMigrated) { const m = migrateHabits({ ...out.settings, habits: raw.settings?.habits }, out.tasks); out.settings = m.settings; out.tasks = cleanMap(m.tasks, validateTask); delete out.settings.habits; }
  out.plans = cleanMap(raw.plans, validatePlan); // 旧データ(理想スケジュール)。v0.15 以降は作らないが、同期のため壊さずに保持する
  out.reports = cleanMap(raw.reports, validateReport);
  out.ledger = cleanMap(raw.ledger, validateLedger);
  out.money = cleanMap(raw.money, validateMoney);
  out.wants = cleanMap(raw.wants, validateWant);
  out.recurring = cleanMap(raw.recurring, validateRecurring); // v0.47
  out.drinks = cleanMap(raw.drinks, validateDrink); // v0.51・F19
  out.shopping = cleanMap(raw.shopping, validateShopping); // v0.52・F20
  out.vocab = {}; for (const [k, v] of Object.entries(cleanMap(raw.vocab, validateVocab))) if (!out.vocab[v.id] || k === v.id) out.vocab[v.id] = v; // v0.85・F27: キーは 英語の綴り / d:日付
  out.diary = cleanMap(raw.diary, validateDiary);
  out.planBlocks = cleanMap(raw.planBlocks, validatePlanBlock); // v0.23
  out.kiai = cleanMap(raw.kiai, validateKiai); // v0.25
  out.bgm = {}; for (const [k, v] of Object.entries(cleanMap(raw.bgm, validateBgmPlay))) if (!out.bgm[v.id] || k === v.id) out.bgm[v.id] = v; // v0.32: キーは動画 id
  out.jacket = {}; for (const v of Object.values(cleanMap(raw.jacket, validateJacketFav))) out.jacket[v.id] = v; // v0.102・F29-9: キーは アルバムの id
  out.feed = {}; for (const [k, v] of Object.entries(cleanMap(raw.feed, validateFeedMark))) if (!out.feed[v.id] || k === v.id) out.feed[v.id] = v; // v0.34: キーは記事 id
  out.busyNotes = {}; for (const [k, v] of Object.entries(cleanMap(raw.busyNotes, validateBusyNote))) if (!out.busyNotes[v.id] || k === v.id) out.busyNotes[v.id] = v; // v0.22: キーは id(日付:開始分)
  for (const [k, v] of Object.entries(out.diary)) if (v.date !== k) { delete out.diary[k]; if (!out.diary[v.date]) out.diary[v.date] = v; } // キーは日付
  out.meta = { ...d.meta, ...(isObj(raw.meta) ? stripUnsafe(raw.meta) : {}) };
  return out;
}

/** 読み込み(F8-4)用の検証。通れば migrate 済みを返し、ダメなら Error を投げる */
export function validateImport(obj) {
  if (!isObj(obj)) throw new Error('JSON がオブジェクトではありません');
  if (!('schema' in obj) || !isObj(obj.settings)) throw new Error('merihari の書き出しファイルではありません');
  if (+obj.schema > SCHEMA) throw new Error(`新しい版のデータです(schema ${obj.schema})。アプリを更新してください`);
  return migrate(obj);
}

export function uid() {
  return (globalThis.crypto && crypto.randomUUID) ? crypto.randomUUID()
    : Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

export const nowISO = () => {
  const d = new Date(), z = (n) => String(n).padStart(2, '0');
  const off = -d.getTimezoneOffset(), sign = off >= 0 ? '+' : '-', a = Math.abs(off);
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}${sign}${z(Math.floor(a / 60))}:${z(a % 60)}`;
};

// ---- 永続化(副作用あり) ----
function readJSON(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }
function writeJSON(k, v) { localStorage.setItem(k, JSON.stringify(v)); }

export const state = { data: null, local: null, onSaveError: null, onSaveOk: null, saveFailed: false, loadBroken: null };

/**
 * v0.92(ユーザーの方針「いちばん避けたいのは データが消えること」): 端末の保存先(localStorage)が いっぱいのとき・読めないときの 守り。
 * - 置き場所の上限は ブラウザごとに 約 5MB。Safari は 文字数 × 2 バイトで数えるので、文字数では 約 260 万(QUOTA_CHARS)。storageLevel で 70% から 知らせる。
 * - 書けなかったとき(save): いまある保存は そのまま残る(上書きは 全部か無しか)。捨ててよい控え(記事と 予定の キャッシュ)を消して もう一度 書く。
 *   それでも だめなら state.saveFailed = true・onSaveError(消えない知らせ)。変更は メモリの中に あるので、同期と 書き出しは できる(pendingSync は メモリの上で 立てる)。
 * - 読めなかったとき(init): 保存されていた文字列を 別の鍵(KEY + '.broken')に 退避してから 始める。退避も できなければ state.loadBroken = 'locked' で 上書きを止める。
 */
export const QUOTA_CHARS = 2600000;
/** 置き場所の使い具合(純関数): 文字数 → 'ok' | 'warn'(70% 以上)| 'full'(90% 以上) */
export function storageLevel(chars, quota = QUOTA_CHARS) { const r = (+chars || 0) / quota; return r >= 0.9 ? 'full' : r >= 0.7 ? 'warn' : 'ok'; }
/** いま 使っている文字数(この アプリの localStorage ぜんぶ・鍵の名前も含む)。読めなければ 0 */
export function usedChars() {
  try { let n = 0; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); n += k.length + (localStorage.getItem(k) || '').length; } return n; } catch { return 0; }
}
/** 捨ててよい控えを消す(また取り直せるもの)。消したものが あれば true */
function freeCaches() {
  const l = state.local;
  if (!l || (!l.feedCache && !l.busyCache && !l.extCache)) return false;
  l.feedCache = null; l.busyCache = null; l.extCache = null; // v0.96: 外部のタスクリストの写しも 取り直せる
  try { writeJSON(LOCAL_KEY, l); } catch { /* ignore */ }
  return true;
}

export function init() {
  let raw = null;
  try { raw = localStorage.getItem(KEY); } catch { raw = null; }
  let parsed = null;
  state.loadBroken = null;
  if (raw) {
    try { parsed = JSON.parse(raw); } catch { parsed = null; }
    if (!parsed || typeof parsed !== 'object') { // 壊れていて 読めない: 上書きする前に 退避
      parsed = null;
      try { localStorage.setItem(`${KEY}.broken`, raw); state.loadBroken = 'kept'; } catch { state.loadBroken = 'locked'; }
    }
  }
  state.data = migrate(parsed);
  state.local = Object.assign(defaultLocal(), readJSON(LOCAL_KEY) || {});
  state.saveFailed = false; failed.data = false; failed.local = false;
  refreshItemSnap();
  return state;
}

export function save() {
  state.saveSeq = (state.saveSeq || 0) + 1; // v0.16: 同期の途中(アップロード中)に保存があったかを sync が見る
  refreshItemSnap();
  let err = null;
  if (state.loadBroken === 'locked') err = new Error('前のデータを読めず、退避も できていないので 上書きを止めています');
  else {
    try { writeJSON(KEY, state.data); }
    catch (e) { err = e; if (freeCaches()) { try { writeJSON(KEY, state.data); err = null; } catch (e2) { err = e2; } } }
  }
  if (err) { // 書けていない: 変更は メモリの中。同期には 乗せる
    if (state.local) state.local.pendingSync = true;
    mark('data', err);
    return;
  }
  mark('data', null);
  if (state.local && !state.local.pendingSync) { state.local.pendingSync = true; saveLocal(); }
}
export function saveLocal() {
  let err = null;
  try { writeJSON(LOCAL_KEY, state.local); }
  catch (e) { err = e; if (state.local && (state.local.feedCache || state.local.busyCache || state.local.extCache)) { state.local.feedCache = null; state.local.busyCache = null; state.local.extCache = null; try { writeJSON(LOCAL_KEY, state.local); err = null; } catch (e2) { err = e2; } } }
  mark('local', err);
}
/** 書けた / 書けなかった の印(data = 記録など・local = この端末だけの状態)。どちらかが 書けていない間は state.saveFailed。直ったら onSaveOk */
const failed = { data: false, local: false };
function mark(kind, err) {
  const was = failed.data || failed.local;
  failed[kind] = !!err;
  state.saveFailed = failed.data || failed.local;
  if (err) state.onSaveError?.(err);
  else if (was && !state.saveFailed) state.onSaveOk?.();
}
/**
 * 設定の項目(カテゴリ・種別・配色セット)ごとの updatedAt(v0.15.7・F7-6): 同期で id ごとに新しい方を選ぶための印。
 * touchSettings のたびに、前回保存時から内容が変わった項目にだけ押す(UI のどこで変えたかを知らなくてよい)。
 */
const itemSnap = new Map();
const ITEM_LISTS = [['categories', 'cat'], ['kinds', 'kind'], ['palettes', 'pal'], ['moneyCategories', 'mcat']];
const itemJSON = (x) => { const c = { ...x }; delete c.updatedAt; return JSON.stringify(c, Object.keys(c).sort()); };
const fieldJSON = (v) => JSON.stringify(v === undefined ? null : v);
function refreshItemSnap() {
  itemSnap.clear();
  const s = state.data?.settings; if (!s) return;
  for (const [list, pre] of ITEM_LISTS) for (const x of s[list] || []) if (x && x.id) itemSnap.set(`${pre}:${x.id}`, itemJSON(x));
  for (const k of SCALAR_FIELDS) itemSnap.set(`field:${k}`, fieldJSON(s[k])); // v0.17: スカラー設定も項目ごとに印を押す
}
export function stampChangedItems(now = nowISO()) {
  const s = state.data?.settings; if (!s) return [];
  const stamped = [];
  for (const [list, pre] of ITEM_LISTS) for (const x of s[list] || []) {
    if (!x || !x.id) continue;
    const key = `${pre}:${x.id}`;
    if (itemSnap.get(key) !== itemJSON(x)) { x.updatedAt = now; stamped.push(key); }
  }
  s.fieldStamps = s.fieldStamps || {};
  for (const k of SCALAR_FIELDS) if (itemSnap.get(`field:${k}`) !== fieldJSON(s[k])) { s.fieldStamps[k] = now; stamped.push(`field:${k}`); }
  return stamped;
}
export function touchSettings() {
  const now = nowISO();
  stampChangedItems(now);
  state.data.settings.settingsUpdatedAt = now;
  save();
}

export function exportJSON() {
  return JSON.stringify(state.data, null, 1);
}

/** 読み込んだデータで置き換える(Phase 4 で merge に差し替える) */
export function importData(obj) {
  state.data = validateImport(obj);
  save();
}

export function wipe() {
  localStorage.removeItem(KEY);
  localStorage.removeItem(LOCAL_KEY);
  sessionStorage.clear();
}
