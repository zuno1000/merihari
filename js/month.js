// merihari ─ month.js: 今月の習慣(v0.115・F35・FEATURES.MONTHで隔離)。すべて純関数。importはtime.jsだけ(store.jsがnormalizeMonthを使うので、storeもplanも読まない。届いたかどうかの判定は呼ぶ側が関数metOnで渡す)。
// ユーザー要望(2026-12-01・月の初め): 「今月の目標のような感じで、習慣化をサポートしてほしい」。参考にした考え方: 目標は1つだけ・5分でできるくらい小さく・毎日・済んだらワンタップ・ほめる。
// 形: 毎日の習慣(タスクのrepeat.type = 'daily')から、今月つづけるものを1つだけえらぶ(settings.month = { ym:'YYYY-MM', taskId }・同期)。済んだ日は習慣の印と記録から数え直す(ここでは何も保存しない)。
// ひとことはアシスタントの場面(buddy.jsのmonth_ask / month_last / month_done)。ここは材料(topic)だけを返す。
import { addDays, weekday } from './time.js';

/** 月の初めの何日めまで「今月の習慣を決める」を出すか */
export const ASK_DAYS = 7;
/** 新しく作る習慣の目安(分)。印だけで済ませる(時間を計らない)ので、表示には出ない */
export const NEW_MIN = 5;
export const NAME_MAX = 60;
/** 今月の習慣に英単語(1日のめやす)をえらんだときのid(v0.118)。タスクではないので、呼ぶ側がその場で作った入れ物をtasksに足して渡す */
export const VOCAB_ID = 'vocab:daily';

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const YM_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const pad2 = (n) => String(n).padStart(2, '0');

/** その日の月('YYYY-MM')。純関数 */
export const ymOf = (date) => (DATE_RE.test(String(date)) ? String(date).slice(0, 7) : '');
/** 前の月。純関数 */
export function prevYm(ym) {
  if (!YM_RE.test(String(ym))) return '';
  const y = +ym.slice(0, 4), m = +ym.slice(5, 7);
  return m === 1 ? `${y - 1}-12` : `${y}-${pad2(m - 1)}`;
}
/** その月の日数。純関数 */
export const daysIn = (ym) => (YM_RE.test(String(ym)) ? new Date(+ym.slice(0, 4), +ym.slice(5, 7), 0).getDate() : 0);
/** 月の数字(12など)。純関数 */
export const monthNo = (ym) => (YM_RE.test(String(ym)) ? +ym.slice(5, 7) : 0);

/** 設定settings.monthを正規化(純関数): { ym, taskId }。決めていなければ{ ym:'', taskId:null } */
export function normalizeMonth(raw) {
  const o = isObj(raw) ? raw : {};
  const ok = YM_RE.test(String(o.ym)) && typeof o.taskId === 'string' && o.taskId.length > 0 && o.taskId.length <= 80;
  return ok ? { ym: o.ym, taskId: o.taskId } : { ym: '', taskId: null };
}
/** 今月の習慣にえらべるタスクか(生きている・済んでいない・毎日の習慣)。純関数 */
export const pickable = (t) => isObj(t) && !t.deletedAt && !t.doneAt && t.kind !== 'wish' && isObj(t.repeat) && t.repeat.type === 'daily';
/** 新しく作る名前を整える(純関数) */
export const cleanName = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX) : '');

/**
 * その月のこよみ(純関数)。metOn(date) = その日に届いたか。today = 今日。月曜はじまり。
 * 戻り値{ ym, days:[{ date, d, met, today, future }], met(届いた日数), total(月の日数), upto(今日までの日数。過ぎた月はtotal・先の月は0), lead(1日の前に空ける升の数) }
 */
export function calendar(ym, today, metOn) {
  const total = daysIn(ym);
  if (!total) return { ym: '', days: [], met: 0, total: 0, upto: 0, lead: 0 };
  const first = `${ym}-01`, days = [];
  let met = 0, upto = 0;
  for (let i = 0, date = first; i < total; i++, date = addDays(date, 1)) {
    const future = date > today, m = !future && !!metOn(date);
    if (m) met++;
    if (!future) upto++;
    days.push({ date, d: i + 1, met: m, today: date === today, future });
  }
  return { ym, days, met, total, upto, lead: (weekday(first) + 6) % 7 };
}

/**
 * いまの様子(純関数)。setting = settings.month・tasks = タスクの入れ物・metOn(task, date) = その習慣がその日に届いたか。
 * 戻り値{ state:'on'(今月の分を決めてある)|'last'(先月の分がある・今月はまだ)|'none', task, ym(今月), cal(onは今月・lastは先月のこよみ・noneはnull), todayMet, ask(月の初めのASK_DAYS日めまでで、今月はまだ決めていない) }
 */
export function view(setting, tasks, today, metOn) {
  const s = normalizeMonth(setting), ym = ymOf(today), t = s.taskId && isObj(tasks) ? tasks[s.taskId] : null;
  const dom = ym ? +String(today).slice(8, 10) : 99;
  const none = { state: 'none', task: null, ym, cal: null, todayMet: false, ask: dom <= ASK_DAYS };
  if (!ym || !isObj(t) || t.deletedAt) return none;
  const m = (d) => metOn(t, d);
  if (s.ym === ym && pickable(t)) return { state: 'on', task: t, ym, cal: calendar(ym, today, m), todayMet: !!m(today), ask: false };
  if (s.ym === prevYm(ym)) return { state: 'last', task: t, ym, cal: calendar(s.ym, today, m), todayMet: false, ask: dom <= ASK_DAYS };
  return none;
}

/**
 * アシスタントに渡す話題(純関数): 今日の分が済んだ → month_done / 月の初めでまだ決めていない → month_last(先月の分があるとき)かmonth_ask。ほかはnull。
 * 戻り値{ key, vars } | null
 */
export function topic(v) {
  if (!isObj(v)) return null;
  if (v.state === 'on') return v.todayMet ? { key: 'month_done', vars: { name: v.task.name, n: v.cal.met } } : null;
  if (!v.ask) return null;
  return v.state === 'last' ? { key: 'month_last', vars: { name: v.task.name, n: v.cal.met } } : { key: 'month_ask', vars: {} };
}
