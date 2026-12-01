// merihari ─ stage.js: 予定のある日に時間をつぶさない(v0.106・F32・FEATURES.STAGEで隔離)。すべて純関数。importはtime.jsだけ(store.jsがnormalizeStageを使うので、storeは読まない)。
// ユーザー要望(2026-11-30): 「1時間の予定が1日をつぶす」しくみ(時間縮み・一口サイズの罠・隠れマルチタスク・区切り待ち)をアプリの側から防ぐ。
//   ①時間縮み → 予定の手前の「使える時間」を数字で見せる(ahead)  ②隠れマルチタスク → 出る時刻を計算して預ける(leaveAt = 始まり − 準備と移動 − 余裕10分)。それまでは忘れてよい
//   ③一口サイズの罠 → 15分だけ始める(BITE_MIN)・タスクの「最初の一歩」・前回のセーブ(resumeOf)  ④区切り待ち → 1日を朝 / 昼 / 夜の3ステージに分け、ステージごとにボスを1つ(stagesOf・bossState)。予定のあとは「新しい区切り」(justEnded)
// 予定(アンカー)= Googleカレンダーの予定の時間(busy。中身は持っていない)と、自分で置いた予定のうち作業でないもの・「決まった作業」(授業・バイト)。自分で置いた作業の予定はアンカーにしない(ステージの中でやること)。
// ひとことはアシスタントの場面(buddy.jsのahead_free / ahead_short / ahead_leave / stage_fresh)。ここは材料(topic)だけを返す。
import { hm, mm, fmtMin } from './time.js';

/** 準備と移動に足す余裕(分) */
export const BUFFER_MIN = 10;
/** 準備と移動の選び(分)と既定。v0.115(実機FB「準備も含めると90分以上前に出ることがある」): 2時間・2時間30分・3時間を足した */
export const LEAD_CHOICES = Object.freeze([0, 15, 30, 45, 60, 90, 120, 150, 180]);
export const LEAD_DEFAULT = 30;
/** 出る時刻の何分前から「そろそろ」と知らせるか */
export const SOON_MIN = 10;
/** 予定のあと・ステージの始まりから、何分のあいだ「新しい区切り」と言うか */
export const FRESH_MIN = 60;
/** 一口サイズで始める長さ(分) */
export const BITE_MIN = 15;
/** ボスにこれだけ取り組めば「倒した」(分) */
export const BOSS_MIN = 15;
/** これより長いカレンダーの予定は終日の予定とみなしてアンカーにしない(分) */
export const ALLDAY_MIN = 600;
/** セーブ(次はここから)の長さと、何日前のものまで出すか */
export const SAVE_MAX = 120, SAVE_DAYS = 30;
/** 使える時間がこれより短いときは「短くても1つだけ」の声かけ(分) */
export const SHORT_MIN = 30;
/** ホームの行で次の予定を先に見せる幅(これより先の予定はステージの行に)(分) */
export const NEAR_MIN = 360;
/** 3ステージ: 朝(〜12:00)/ 昼(12:00〜18:00)/ 夜(18:00〜) */
export const STAGE_DEFS = Object.freeze([{ id: 'am', name: '朝', to: 720 }, { id: 'pm', name: '昼', to: 1080 }, { id: 'night', name: '夜', to: null }]);
export const STAGE_IDS = Object.freeze(STAGE_DEFS.map((s) => s.id));
/** 作業時間帯を決めていない日の1日の幅 */
export const DAY_FROM = 420, DAY_TO = 1380;

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const alive = (x) => isObj(x) && !x.deletedAt;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const dayNo = (key) => { const [y, m, d] = String(key).split('-').map(Number); return Math.round(Date.UTC(y, m - 1, d) / 86400000); };

/** 設定settings.stageを正規化(純関数): enabled(既定は入)・lead(準備と移動の既定の分) */
export function normalizeStage(raw) {
  const o = isObj(raw) ? raw : {};
  return { enabled: o.enabled !== false, lead: LEAD_CHOICES.includes(o.lead) ? o.lead : LEAD_DEFAULT };
}
/** 端末だけの控えlocal.stageを正規化(純関数): その日の分だけ(日付が替わったら空に)。boss = ステージごとのボス・lead = 予定ごとの準備と移動(v0.116まで)・held = 出る時刻を預けた予定・leave = 予定ごとにじかに決めた出る時刻(v0.117) */
/**
 * 時計の時刻(0〜1439の分)を、その予定のための出る時刻(その日の分。深夜の予定は1440を超える)に直す(v0.117・純関数): 予定の始まり以前で、12時間より前でないもの。無ければnull
 */
export function leaveFromClock(clockMin, start) {
  if (!Number.isFinite(clockMin) || !Number.isFinite(start)) return null;
  for (const k of [1440, 0, -1440]) { const m = clockMin + k; if (m <= start && m >= start - 720 && m >= 0) return m; }
  return null;
}
export function normalizeDay(raw, date) {
  const o = isObj(raw) && raw.date === date ? raw : {};
  const boss = {}, lead = {}, held = {}, leave = {};
  for (const id of STAGE_IDS) {
    const b = isObj(o.boss) ? o.boss[id] : null;
    if (isObj(b) && typeof b.categoryId === 'string') boss[id] = { taskId: typeof b.taskId === 'string' ? b.taskId : null, categoryId: b.categoryId.slice(0, 40) };
  }
  for (const [k, v] of Object.entries(isObj(o.lead) ? o.lead : {}).slice(0, 40)) if (LEAD_CHOICES.includes(v)) lead[k] = v;
  for (const [k, v] of Object.entries(isObj(o.held) ? o.held : {}).slice(0, 40)) if (v === true) held[k] = true;
  for (const [k, v] of Object.entries(isObj(o.leave) ? o.leave : {}).slice(0, 40)) if (Number.isInteger(v) && v >= 0 && v <= 1800) leave[k] = v; // v0.117: じかに決めた出る時刻(分)
  return { date, boss, lead, held, leave };
}

/** そのカテゴリの自分で置いた予定はアンカー(時間の決まった用事)か。作業(「決まった作業」を除く)・休憩・ダラダラ・睡眠はアンカーにしない。純関数 */
export function isAnchorCat(settings, catId) {
  const c = (Array.isArray(settings?.categories) ? settings.categories : []).find((x) => isObj(x) && x.id === catId);
  if (!c || catId === 'sleep') return false;
  const k = (Array.isArray(settings?.kinds) ? settings.kinds : []).find((x) => isObj(x) && x.id === c.kind);
  const work = k ? !!k.work : c.kind === 'work' || c.kind === 'fixed', drift = k ? !!k.drift : c.kind === 'drift';
  if (c.kind === 'rest' || drift) return false;
  return c.kind === 'fixed' || !work;
}

/** ボスにえらべる、作業でないカテゴリ(v0.116・ユーザー要望「作業カテゴリ以外からも選べるように」): しまっていないもののうち、睡眠とskip(作業のカテゴリのid)を除く。並びは設定の順。純関数 */
export function otherCategories(settings, skip = []) {
  const no = new Set(Array.isArray(skip) ? skip : []);
  return (Array.isArray(settings?.categories) ? settings.categories : []).filter((c) => isObj(c) && !c.archived && c.id !== 'sleep' && !no.has(c.id)).sort((a, b) => (a.order || 0) - (b.order || 0));
}

/**
 * その日の予定(アンカー)の一覧(純関数・始まりの早い順・重なるものは1つに)。
 * opts = { date, busy:[{ start, end }](分), plans:[{ s, e, categoryId, note }](plan.planBlocksOfの形), settings, noteOf(startMin) → カレンダーの予定に付けたメモ, leads:{鍵: 分}(予定ごとの準備と移動), leaves:{鍵: 分}(じかに決めた出る時刻。こちらが先) }
 * 戻り値[{ key:'日付|始まり', start, end, name, src:'cal'|'plan', lead, leaveAt }]。leaveAt = 始まり − 準備と移動 − 余裕10分(出る時刻。0より前にはしない)
 */
export function anchorsOf({ date, busy = [], plans = [], settings = null, noteOf = null, leads = null, leaves = null } = {}) {
  const st = normalizeStage(settings?.stage);
  const cats = Array.isArray(settings?.categories) ? settings.categories : [];
  const raw = [];
  for (const b of Array.isArray(busy) ? busy : []) {
    if (!isObj(b) || !(b.end > b.start) || b.end - b.start >= ALLDAY_MIN) continue;
    raw.push({ start: b.start, end: b.end, name: String((noteOf && noteOf(b.start)) || '').trim().slice(0, 60), src: 'cal' });
  }
  for (const p of Array.isArray(plans) ? plans : []) {
    if (!isObj(p) || !(p.e > p.s) || !isAnchorCat(settings, p.categoryId)) continue;
    raw.push({ start: p.s, end: p.e, name: String(p.note || cats.find((c) => c.id === p.categoryId)?.name || '').trim().slice(0, 60), src: 'plan' });
  }
  raw.sort((a, b) => (a.start - b.start) || (a.src === b.src ? 0 : a.src === 'plan' ? -1 : 1));
  const out = [];
  for (const a of raw) {
    const last = out[out.length - 1];
    if (last && a.start < last.end) { last.end = Math.max(last.end, a.end); if (!last.name) last.name = a.name; continue; }
    out.push({ ...a });
  }
  return out.map((a) => {
    const key = `${date}|${a.start}`;
    const lv = leaves ? leaves[key] : null;
    if (Number.isInteger(lv) && lv >= 0 && lv <= a.start) return { key, start: a.start, end: a.end, name: a.name || '予定', src: a.src, lead: a.start - lv, leaveAt: lv }; // v0.117: じかに決めた出る時刻(余裕は足さない)
    const lead = leads && LEAD_CHOICES.includes(leads[key]) ? leads[key] : st.lead;
    return { key, start: a.start, end: a.end, name: a.name || '予定', src: a.src, lead, leaveAt: Math.max(0, a.start - lead - BUFFER_MIN) };
  });
}

/**
 * いまから次の予定まで(純関数)。予定の最中ならstate:'in'、この先に無ければnull。
 * 戻り値{ state:'free'|'soon'|'leave'|'in', anchor, leaveAt, freeMin }: free = 出る時刻までまだある / soon = あとSOON_MIN分以内 / leave = 出る時刻を過ぎた(予定はまだ)
 */
export function ahead(anchors, nowMin) {
  const list = Array.isArray(anchors) ? anchors : [];
  const cur = list.find((a) => a.start <= nowMin && nowMin < a.end);
  if (cur) return { state: 'in', anchor: cur, leaveAt: cur.leaveAt, freeMin: 0 };
  const up = list.find((a) => a.start > nowMin);
  if (!up) return null;
  const freeMin = Math.max(0, up.leaveAt - nowMin);
  return { state: nowMin >= up.leaveAt ? 'leave' : freeMin <= SOON_MIN ? 'soon' : 'free', anchor: up, leaveAt: up.leaveAt, freeMin };
}
/** 終わってFRESH_MIN分以内の予定(いちばん新しいもの)。予定の最中や無ければnull。純関数 */
export function justEnded(anchors, nowMin, within = FRESH_MIN) {
  const list = Array.isArray(anchors) ? anchors : [];
  if (list.some((a) => a.start <= nowMin && nowMin < a.end)) return null;
  const done = list.filter((a) => a.end <= nowMin && nowMin - a.end < within);
  return done.length ? done[done.length - 1] : null;
}
/** 使える時間にポモドーロが何セット入るか(最後の休憩は数えない)。純関数 */
export function fits(freeMin, work = 25, rest = 5) {
  const w = Math.max(1, +work || 25), r = Math.max(0, +rest || 0);
  return freeMin >= w ? Math.floor((freeMin + r) / (w + r)) : 0;
}

/**
 * 今日の3ステージ(純関数)。win = 作業時間帯{ start, end }(無ければ7:00〜23:00)。予定の「出る時刻〜終わり」は使えない時間として引く。長さの無いステージは出さない。
 * 戻り値[{ id, name, from, to, usableMin(ステージぜんぶで使える分), leftMin(いまから使える分), state:'past'|'now'|'next' }]
 */
export function stagesOf({ win = null, anchors = [], nowMin = 0 } = {}) {
  const from0 = isObj(win) && Number.isFinite(win.start) ? win.start : DAY_FROM;
  const to0 = Math.max(from0, isObj(win) && Number.isFinite(win.end) ? Math.min(win.end, 1800) : DAY_TO);
  const blocks = (Array.isArray(anchors) ? anchors : []).map((a) => [a.leaveAt, a.end]);
  const usable = (a, b) => { if (b <= a) return 0; let cut = 0, cur = a; for (const [s, e] of blocks) { const x = Math.max(cur, s), y = Math.min(b, e); if (y > x) { cut += y - x; cur = y; } } return b - a - cut; };
  const out = [];
  let from = from0;
  for (const d of STAGE_DEFS) {
    const to = d.to == null ? to0 : Math.min(d.to, to0);
    if (to > from) out.push({ id: d.id, name: d.name, from, to, usableMin: usable(from, to), leftMin: usable(Math.max(from, nowMin), to), state: nowMin >= to ? 'past' : nowMin < from ? 'next' : 'now' });
    from = Math.max(from, to);
  }
  return out;
}
/** いまのステージ(無ければ次のステージ。どちらも無ければnull)。純関数 */
export const currentStage = (stages) => (Array.isArray(stages) ? stages.find((s) => s.state === 'now') || stages.find((s) => s.state === 'next') || null : null);

const keyMatch = (e, k) => (k.taskId ? e.taskId === k.taskId : !e.taskId && e.categoryId === k.categoryId);
/** セーブの文を整える(純関数): 空白を詰めてSAVE_MAX字まで */
export const cleanSave = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, SAVE_MAX) : '');
/** その作業(key = { taskId, categoryId }。タスクがあればタスクで、無ければタスクを付けていないそのカテゴリで)の、いちばん新しい閉じた記録。skipIdは除く。純関数 */
export function latestOf(entries, key, skipId = null) {
  let best = null, bk = '';
  for (const e of Object.values(isObj(entries) ? entries : {})) {
    if (!alive(e) || e.end == null || e.id === skipId || !isObj(key) || !keyMatch(e, key) || !DATE_RE.test(String(e.date))) continue;
    const k = `${e.date}:${String(hm(e.end) || 0).padStart(5, '0')}`;
    if (k > bk) { bk = k; best = e; }
  }
  return best;
}
/** 前回のセーブ(「次はここから」): その作業のいちばん新しい記録に残した文。あとから同じ作業をセーブなしで記録したら出さない。SAVE_DAYS日より前も出さない。{ text, date, id } | null。純関数 */
export function resumeOf(entries, key, today, skipId = null) {
  const e = latestOf(entries, key, skipId), text = e ? cleanSave(e.save) : '';
  if (!text || !DATE_RE.test(String(today)) || dayNo(today) - dayNo(e.date) > SAVE_DAYS) return null;
  return { text, date: e.date, id: e.id };
}

/**
 * ボスの様子(純関数): boss = { taskId, categoryId }・stage = { from, to }。そのステージの時間にボスへ取り組んだ分(タスクならそのタスク、カテゴリならそのカテゴリの記録)。
 * 戻り値{ min, done }: done = BOSS_MIN分以上取り組んだか、タスクが済んだ
 */
export function bossState({ entries = {}, tasks = {}, boss = null, stage = null, date, nowMin = 1440 } = {}) {
  if (!isObj(boss) || !isObj(stage)) return { min: 0, done: false };
  let min = 0;
  for (const e of Object.values(isObj(entries) ? entries : {})) {
    if (!alive(e) || e.date !== date || (boss.taskId ? e.taskId !== boss.taskId : e.categoryId !== boss.categoryId)) continue;
    const s = hm(e.start), en = e.end == null ? Math.max(nowMin, s) : hm(e.end);
    min += Math.max(0, Math.min(stage.to, en) - Math.max(stage.from, s));
  }
  const t = boss.taskId && isObj(tasks) ? tasks[boss.taskId] : null;
  return { min, done: min >= BOSS_MIN || !!(alive(t) && t.doneAt) };
}

/**
 * アシスタントに渡す話題(純関数)。opts = { anchors, stages, nowMin, open(記録中か), lastEndMin(今日の最後の記録の終わり | null) }
 * 戻り値{ key, vars, urgent } | null:
 *   ahead_leave(出る時刻が近い / 過ぎた・urgent)/ stage_fresh(予定が終わって60分以内で、まだ何も記録していないとき。次の予定の話より先)/ ahead_free(出る時刻までSHORT_MIN分以上)/ ahead_short(5分〜SHORT_MIN分)/ stage_fresh(ステージの始まり)
 */
export function topic({ anchors = [], stages = [], nowMin = 0, open = false, lastEndMin = null } = {}) {
  const a = ahead(anchors, nowMin);
  if (a && a.state === 'in') return null;
  if (a && (a.state === 'soon' || a.state === 'leave')) return { key: 'ahead_leave', vars: { time: mm(a.leaveAt % 1440) }, urgent: true };
  const cur = (Array.isArray(stages) ? stages : []).find((s) => s.state === 'now') || null;
  const je = justEnded(anchors, nowMin);
  const fresh = (since) => !open && !!cur && nowMin - since < FRESH_MIN && (lastEndMin == null || lastEndMin <= since) && cur.leftMin >= BITE_MIN;
  if (je && fresh(je.end) && (!a || a.freeMin >= SHORT_MIN)) return { key: 'stage_fresh', vars: { stage: cur.name }, urgent: false }; // 予定のあと(区切り待ちになりやすい所)は、次の予定の話より先に
  if (a && a.freeMin >= SHORT_MIN && a.freeMin <= NEAR_MIN) return { key: 'ahead_free', vars: { time: mm(a.leaveAt % 1440), free: fmtMin(a.freeMin) }, urgent: false };
  if (a && a.freeMin >= 5 && a.freeMin < SHORT_MIN) return { key: 'ahead_short', vars: { free: fmtMin(a.freeMin) }, urgent: false };
  if (cur && !je && fresh(cur.from)) return { key: 'stage_fresh', vars: { stage: cur.name }, urgent: false };
  return null;
}
/** ショートカットに渡す通知の文(ポモドーロと同じ形「YYYY/MM/DD HH:MM|文」)。純関数 */
export function notifyLine(ymd, hmStr, anchor) {
  return `${ymd} ${hmStr}|メリハリ: 出る時刻です(${mm(anchor.start % 1440)} ${anchor.name})。続きはひとことセーブして`;
}

/**
 * ホームの時間の帯(v0.107・F32-10)の形(純関数): 今日のステージぜんぶを0〜100の横幅に。
 * 戻り値{ from, to, now(0〜100), blocks:[{ l, w, kind:'lead'|'busy' }](出る時刻〜始まり = lead / 予定の最中 = busy), marks:[{ id, name, l, w, state }], hi, ticks } | null(ステージが無い)
 * v0.115(実機FB「色分けが分かりにくく、グラフの意図がぱっと見で分からない」): hi = { l, w } | null = 大きい数字が指している幅(いまから出る時刻まで。6時間以内に予定が無ければ、いまのステージの終わりか次の出る時刻まで。
 *   予定の最中・出る時刻を過ぎた・ステージの外ではnull)。帯ではここだけを濃く塗る。ticks = [{ l, min }] = 帯の両端とステージの境の時刻(帯の下に書く目盛り)
 */
export function barOf({ stages = [], anchors = [], nowMin = 0 } = {}) {
  const st = Array.isArray(stages) ? stages : [];
  if (!st.length) return null;
  const from = st[0].from, to = st[st.length - 1].to, span = Math.max(1, to - from);
  const pc = (m) => Math.round(((Math.max(from, Math.min(to, m)) - from) / span) * 1000) / 10;
  const blocks = [];
  for (const a of Array.isArray(anchors) ? anchors : []) {
    if (a.end <= from || a.leaveAt >= to) continue;
    if (a.start > a.leaveAt && pc(a.start) > pc(a.leaveAt)) blocks.push({ l: pc(a.leaveAt), w: Math.round((pc(a.start) - pc(a.leaveAt)) * 10) / 10, kind: 'lead' });
    if (pc(a.end) > pc(a.start)) blocks.push({ l: pc(a.start), w: Math.round((pc(a.end) - pc(a.start)) * 10) / 10, kind: 'busy' });
  }
  const a = ahead(anchors, nowMin), cur = st.find((s) => s.state === 'now') || null;
  let hiTo = null;
  if (a && (a.state === 'in' || a.state === 'leave')) hiTo = null;
  else if (a && a.freeMin <= NEAR_MIN) hiTo = a.leaveAt;
  else if (cur) hiTo = a ? Math.min(cur.to, a.leaveAt) : cur.to;
  const hw = hiTo != null && nowMin >= from ? Math.round((pc(hiTo) - pc(nowMin)) * 10) / 10 : 0;
  const hi = hw > 0 ? { l: pc(nowMin), w: hw } : null;
  const ticks = [{ l: 0, min: from }, ...st.slice(1).map((s) => ({ l: pc(s.from), min: s.from })), { l: 100, min: to }];
  return { from, to, now: pc(nowMin), hi, ticks, blocks, marks: st.map((s) => ({ id: s.id, name: s.name, l: pc(s.from), w: Math.round((pc(s.to) - pc(s.from)) * 10) / 10, state: s.state })) };
}
