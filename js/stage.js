// merihari ─ stage.js: 予定のある日に 時間を つぶさない(v0.106・F32・FEATURES.STAGE で隔離)。すべて純関数。import は time.js だけ(store.js が normalizeStage を 使うので、store は 読まない)。
// ユーザー要望(2026-11-30): 「1 時間の予定が 1 日を つぶす」しくみ(時間縮み・一口サイズの罠・隠れマルチタスク・区切り待ち)を アプリの側から 防ぐ。
//   ①時間縮み → 予定の 手前の「使える時間」を 数字で 見せる(ahead)  ②隠れマルチタスク → 出る時刻を 計算して 預ける(leaveAt = 始まり − 準備と移動 − 余裕 10 分)。それまでは 忘れてよい
//   ③一口サイズの罠 → 15 分だけ 始める(BITE_MIN)・タスクの「最初の一歩」・前回の セーブ(resumeOf)  ④区切り待ち → 1 日を 朝 / 昼 / 夜の 3 ステージに 分け、ステージごとに ボスを 1 つ(stagesOf・bossState)。予定の あとは「新しい区切り」(justEnded)
// 予定(アンカー)= Google カレンダーの 予定の時間(busy。中身は 持っていない)と、自分で 置いた予定のうち 作業でないもの・「決まった作業」(授業・バイト)。自分で 置いた 作業の予定は アンカーに しない(ステージの中で やること)。
// ひとことは アシスタントの場面(buddy.js の ahead_free / ahead_short / ahead_leave / stage_fresh)。ここは 材料(topic)だけを 返す。
import { hm, mm, fmtMin } from './time.js';

/** 準備と移動に 足す 余裕(分) */
export const BUFFER_MIN = 10;
/** 準備と移動の 選び(分)と 既定 */
export const LEAD_CHOICES = Object.freeze([0, 15, 30, 45, 60, 90]);
export const LEAD_DEFAULT = 30;
/** 出る時刻の 何分前から「そろそろ」と 知らせるか */
export const SOON_MIN = 10;
/** 予定の あと・ステージの 始まりから、何分のあいだ「新しい区切り」と 言うか */
export const FRESH_MIN = 60;
/** 一口サイズで 始める 長さ(分) */
export const BITE_MIN = 15;
/** ボスに これだけ 取り組めば「倒した」(分) */
export const BOSS_MIN = 15;
/** これより 長い カレンダーの予定は 終日の予定と みなして アンカーに しない(分) */
export const ALLDAY_MIN = 600;
/** セーブ(次は ここから)の 長さと、何日前の ものまで 出すか */
export const SAVE_MAX = 120, SAVE_DAYS = 30;
/** 使える時間が これより 短いときは「短くても 1 つだけ」の 声かけ(分) */
export const SHORT_MIN = 30;
/** ホームの 行で 次の予定を 先に 見せる 幅(これより 先の 予定は ステージの 行に)(分) */
export const NEAR_MIN = 360;
/** 3 ステージ: 朝(〜12:00)/ 昼(12:00〜18:00)/ 夜(18:00〜) */
export const STAGE_DEFS = Object.freeze([{ id: 'am', name: '朝', to: 720 }, { id: 'pm', name: '昼', to: 1080 }, { id: 'night', name: '夜', to: null }]);
export const STAGE_IDS = Object.freeze(STAGE_DEFS.map((s) => s.id));
/** 作業時間帯を 決めていない日の 1 日の 幅 */
export const DAY_FROM = 420, DAY_TO = 1380;

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const alive = (x) => isObj(x) && !x.deletedAt;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const dayNo = (key) => { const [y, m, d] = String(key).split('-').map(Number); return Math.round(Date.UTC(y, m - 1, d) / 86400000); };

/** 設定 settings.stage を正規化(純関数): enabled(既定は 入)・lead(準備と移動の 既定の分) */
export function normalizeStage(raw) {
  const o = isObj(raw) ? raw : {};
  return { enabled: o.enabled !== false, lead: LEAD_CHOICES.includes(o.lead) ? o.lead : LEAD_DEFAULT };
}
/** 端末だけの 控え local.stage を正規化(純関数): その日の分だけ(日付が 替わったら 空に)。boss = ステージごとの ボス・lead = 予定ごとの 準備と移動・held = 出る時刻を 預けた 予定 */
export function normalizeDay(raw, date) {
  const o = isObj(raw) && raw.date === date ? raw : {};
  const boss = {}, lead = {}, held = {};
  for (const id of STAGE_IDS) {
    const b = isObj(o.boss) ? o.boss[id] : null;
    if (isObj(b) && typeof b.categoryId === 'string') boss[id] = { taskId: typeof b.taskId === 'string' ? b.taskId : null, categoryId: b.categoryId.slice(0, 40) };
  }
  for (const [k, v] of Object.entries(isObj(o.lead) ? o.lead : {}).slice(0, 40)) if (LEAD_CHOICES.includes(v)) lead[k] = v;
  for (const [k, v] of Object.entries(isObj(o.held) ? o.held : {}).slice(0, 40)) if (v === true) held[k] = true;
  return { date, boss, lead, held };
}

/** その カテゴリの 自分で 置いた予定は アンカー(時間の 決まった 用事)か。作業(「決まった作業」を 除く)・休憩・ダラダラ・睡眠は アンカーに しない。純関数 */
export function isAnchorCat(settings, catId) {
  const c = (Array.isArray(settings?.categories) ? settings.categories : []).find((x) => isObj(x) && x.id === catId);
  if (!c || catId === 'sleep') return false;
  const k = (Array.isArray(settings?.kinds) ? settings.kinds : []).find((x) => isObj(x) && x.id === c.kind);
  const work = k ? !!k.work : c.kind === 'work' || c.kind === 'fixed', drift = k ? !!k.drift : c.kind === 'drift';
  if (c.kind === 'rest' || drift) return false;
  return c.kind === 'fixed' || !work;
}

/**
 * その日の 予定(アンカー)の 一覧(純関数・始まりの 早い順・重なるものは 1 つに)。
 * opts = { date, busy:[{ start, end }](分), plans:[{ s, e, categoryId, note }](plan.planBlocksOf の形), settings, noteOf(startMin) → カレンダーの予定に 付けた メモ, leads:{ 鍵: 分 }(予定ごとの 準備と移動) }
 * 戻り値 [{ key:'日付|始まり', start, end, name, src:'cal'|'plan', lead, leaveAt }]。leaveAt = 始まり − 準備と移動 − 余裕 10 分(出る時刻。0 より 前には しない)
 */
export function anchorsOf({ date, busy = [], plans = [], settings = null, noteOf = null, leads = null } = {}) {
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
    const lead = leads && LEAD_CHOICES.includes(leads[key]) ? leads[key] : st.lead;
    return { key, start: a.start, end: a.end, name: a.name || '予定', src: a.src, lead, leaveAt: Math.max(0, a.start - lead - BUFFER_MIN) };
  });
}

/**
 * いまから 次の予定まで(純関数)。予定の 最中なら state:'in'、この先に 無ければ null。
 * 戻り値 { state:'free'|'soon'|'leave'|'in', anchor, leaveAt, freeMin }: free = 出る時刻まで まだ ある / soon = あと SOON_MIN 分以内 / leave = 出る時刻を 過ぎた(予定は まだ)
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
/** 終わって FRESH_MIN 分以内の 予定(いちばん 新しいもの)。予定の 最中や 無ければ null。純関数 */
export function justEnded(anchors, nowMin, within = FRESH_MIN) {
  const list = Array.isArray(anchors) ? anchors : [];
  if (list.some((a) => a.start <= nowMin && nowMin < a.end)) return null;
  const done = list.filter((a) => a.end <= nowMin && nowMin - a.end < within);
  return done.length ? done[done.length - 1] : null;
}
/** 使える時間に ポモドーロが 何セット 入るか(最後の 休憩は 数えない)。純関数 */
export function fits(freeMin, work = 25, rest = 5) {
  const w = Math.max(1, +work || 25), r = Math.max(0, +rest || 0);
  return freeMin >= w ? Math.floor((freeMin + r) / (w + r)) : 0;
}

/**
 * 今日の 3 ステージ(純関数)。win = 作業時間帯 { start, end }(無ければ 7:00〜23:00)。予定の「出る時刻〜終わり」は 使えない時間として 引く。長さの 無い ステージは 出さない。
 * 戻り値 [{ id, name, from, to, usableMin(ステージぜんぶで 使える分), leftMin(いまから 使える分), state:'past'|'now'|'next' }]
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
/** いまの ステージ(無ければ 次の ステージ。どちらも 無ければ null)。純関数 */
export const currentStage = (stages) => (Array.isArray(stages) ? stages.find((s) => s.state === 'now') || stages.find((s) => s.state === 'next') || null : null);

const keyMatch = (e, k) => (k.taskId ? e.taskId === k.taskId : !e.taskId && e.categoryId === k.categoryId);
/** セーブの文を 整える(純関数): 空白を 詰めて SAVE_MAX 字まで */
export const cleanSave = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, SAVE_MAX) : '');
/** その 作業(key = { taskId, categoryId }。タスクが あれば タスクで、無ければ タスクを 付けていない その カテゴリで)の、いちばん 新しい 閉じた記録。skipId は 除く。純関数 */
export function latestOf(entries, key, skipId = null) {
  let best = null, bk = '';
  for (const e of Object.values(isObj(entries) ? entries : {})) {
    if (!alive(e) || e.end == null || e.id === skipId || !isObj(key) || !keyMatch(e, key) || !DATE_RE.test(String(e.date))) continue;
    const k = `${e.date}:${String(hm(e.end) || 0).padStart(5, '0')}`;
    if (k > bk) { bk = k; best = e; }
  }
  return best;
}
/** 前回の セーブ(「次は ここから」): その 作業の いちばん 新しい 記録に 残した 文。あとから 同じ 作業を セーブなしで 記録したら 出さない。SAVE_DAYS 日より 前も 出さない。{ text, date, id } | null。純関数 */
export function resumeOf(entries, key, today, skipId = null) {
  const e = latestOf(entries, key, skipId), text = e ? cleanSave(e.save) : '';
  if (!text || !DATE_RE.test(String(today)) || dayNo(today) - dayNo(e.date) > SAVE_DAYS) return null;
  return { text, date: e.date, id: e.id };
}

/**
 * ボスの 様子(純関数): boss = { taskId, categoryId }・stage = { from, to }。その ステージの 時間に ボスへ 取り組んだ分(タスクなら その タスク、カテゴリなら その カテゴリの 記録)。
 * 戻り値 { min, done }: done = BOSS_MIN 分以上 取り組んだ か、タスクが 済んだ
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
 * アシスタントに 渡す 話題(純関数)。opts = { anchors, stages, nowMin, open(記録中か), lastEndMin(今日の 最後の 記録の 終わり | null) }
 * 戻り値 { key, vars, urgent } | null:
 *   ahead_leave(出る時刻が 近い / 過ぎた・urgent)/ stage_fresh(予定が 終わって 60 分以内で、まだ 何も 記録していないとき。次の予定の 話より 先)/ ahead_free(出る時刻まで SHORT_MIN 分以上)/ ahead_short(5 分〜SHORT_MIN 分)/ stage_fresh(ステージの 始まり)
 */
export function topic({ anchors = [], stages = [], nowMin = 0, open = false, lastEndMin = null } = {}) {
  const a = ahead(anchors, nowMin);
  if (a && a.state === 'in') return null;
  if (a && (a.state === 'soon' || a.state === 'leave')) return { key: 'ahead_leave', vars: { time: mm(a.leaveAt % 1440) }, urgent: true };
  const cur = (Array.isArray(stages) ? stages : []).find((s) => s.state === 'now') || null;
  const je = justEnded(anchors, nowMin);
  const fresh = (since) => !open && !!cur && nowMin - since < FRESH_MIN && (lastEndMin == null || lastEndMin <= since) && cur.leftMin >= BITE_MIN;
  if (je && fresh(je.end) && (!a || a.freeMin >= SHORT_MIN)) return { key: 'stage_fresh', vars: { stage: cur.name }, urgent: false }; // 予定の あと(区切り待ちに なりやすい所)は、次の予定の 話より 先に
  if (a && a.freeMin >= SHORT_MIN && a.freeMin <= NEAR_MIN) return { key: 'ahead_free', vars: { time: mm(a.leaveAt % 1440), free: fmtMin(a.freeMin) }, urgent: false };
  if (a && a.freeMin >= 5 && a.freeMin < SHORT_MIN) return { key: 'ahead_short', vars: { free: fmtMin(a.freeMin) }, urgent: false };
  if (cur && !je && fresh(cur.from)) return { key: 'stage_fresh', vars: { stage: cur.name }, urgent: false };
  return null;
}
/** ショートカットに 渡す 通知の文(ポモドーロと 同じ形「YYYY/MM/DD HH:MM|文」)。純関数 */
export function notifyLine(ymd, hmStr, anchor) {
  return `${ymd} ${hmStr}|メリハリ: 出る時刻です(${mm(anchor.start % 1440)} ${anchor.name})。続きは ひとこと セーブして`;
}

/**
 * ホームの 時間の 帯(v0.107・F32-10)の 形(純関数): 今日の ステージ ぜんぶを 0〜100 の 横幅に。
 * 戻り値 { from, to, now(0〜100), blocks:[{ l, w, kind:'lead'|'busy' }](出る時刻〜始まり = lead / 予定の 最中 = busy), marks:[{ id, name, l, w, state }] } | null(ステージが 無い)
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
  return { from, to, now: pc(nowMin), blocks, marks: st.map((s) => ({ id: s.id, name: s.name, l: pc(s.from), w: Math.round((pc(s.to) - pc(s.from)) * 10) / 10, state: s.state })) };
}
