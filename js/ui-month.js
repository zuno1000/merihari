// merihari ─ ui-month.js: 今月の習慣(v0.115・F35・FEATURES.MONTH)の画面。計算はmonth.js(純関数)。
// 入口: ホームの「今日やること」のいちばん上の行(monthHome。決めてあればその習慣の行 + 今月の日の点、月の初めでまだなら「今月の習慣を1つ決める」)と、タスクのタブのリスト(monthTile)→ monthSheet。ホームにタイルは足さない。
// 置き場所: えらんだ習慣はsettings.month(同期)。済んだ日は習慣の印(task.checks)と記録から数え直す(ここでは数を保存しない)。
import { el, sheet, toast } from './ui.js';
import * as store from './store.js';
import * as plan from './plan.js';
import * as month from './month.js';
import { FEATURES } from './features.js';
import { dateKey, minuteOfDay, effectiveDay } from './time.js';
import { bubble } from './ui-buddy.js';
import { autoSync } from './sync.js';
import { vocabOn, vocabMetOn, vocabDaily, vocabSheet } from './ui-vocab.js'; // v0.118: 今月の習慣に英単語(1日のめやす)をえらべる

const S = () => store.state.data.settings;
const T = () => store.state.data.tasks;
const E = () => store.state.data.entries;
const today = () => effectiveDay(S(), dateKey(), minuteOfDay()).date;
export const monthOn = () => FEATURES.MONTH && !!store.state.data.meta.setupAt;
const VID = month.VOCAB_ID;
/** えらべるもの: 毎日の習慣(タスク)と、英単語を使っていれば「英単語を◯問」(その場で作る入れ物。済んだかは、その日に1日のめやすへ届いたかで決まる) */
const tasksNow = () => (vocabOn() ? { ...T(), [VID]: { id: VID, name: `英単語を${vocabDaily()}問`, kind: 'duty', repeat: { type: 'daily', min: 5 }, noTime: true, checks: [], doneAt: null, deletedAt: null } } : T());
const metOn = (t, d) => (t.id === VID ? vocabMetOn(d) : plan.habitMetOn(t, E(), d));
const viewNow = () => month.view(S().month, tasksNow(), today(), metOn);

/** アシスタントに渡す話題(ホームの吹き出し・ui-buddy.homeState): { key, vars } | null */
export const monthTopic = () => (monthOn() ? month.topic(viewNow()) : null);

/** 今月の日の点(ホームの行の下とシートの上): 済んだ日 = 塗る・今日 = 輪・これからの日 = うすく。文字は出さない */
function strip(cal) {
  return el('div.mo-strip', { 'aria-hidden': 'true' }, cal.days.map((d) => el('i', { class: `mo-dot${d.met ? ' met' : ''}${d.today ? ' today' : ''}${d.future ? ' future' : ''}` })));
}
/** 今日の印を付ける / 外す(いまのデータの同じidに書く) */
function toggleToday(taskId) {
  const t = T()[taskId], d = today();
  if (!t || t.deletedAt) return false;
  t.checks = plan.toggleCheck(t, d); t.updatedAt = store.nowISO();
  store.save(); autoSync();
  return plan.isChecked(t, d);
}

/**
 * ホームの「今日やること」に渡す材料: { kind:'on', taskId, strip(node), meta, checked, onCheck, open } | { kind:'ask', open } | null。
 * 'on'のときは、呼ぶ側がその習慣の行をいちばん上に出して下に点を置く(習慣の並びには出さない)
 */
export function monthHome(rerender) {
  if (!monthOn()) return null;
  const v = viewNow(), open = () => monthSheet(rerender);
  if (v.state === 'on') {
    const st = plan.habitStats(v.task, E(), today());
    return {
      kind: 'on', taskId: v.task.id, name: v.task.name, strip: strip(v.cal), checked: v.todayMet, open,
      meta: [`今月${v.cal.met}日`, st && st.streak >= 2 ? `${st.streak}日続いてる` : null].filter(Boolean).join('・'),
      onCheck: v.task.id === VID ? () => vocabSheet(rerender) // 英単語は、解いた数で済みになる(✓ を押すと英単語が開く)
        : () => { const on = toggleToday(v.task.id); const n = viewNow(); toast(on && n.cal ? `今月${n.cal.met}日目` : '印を外しました'); rerender(); },
    };
  }
  return v.ask ? { kind: 'ask', open } : null;
}
/** タスクのタブのリストに置く行(いつでも開ける入口) */
export function monthTile(rerender) {
  if (!monthOn()) return null;
  const v = viewNow();
  return el('button.ltile', { type: 'button', 'aria-label': '今月の習慣を開く', onclick: () => monthSheet(rerender) }, [
    el('span.lt-main', [el('span.lt-name', '今月の習慣'), el('span.lt-sub', v.state === 'on' ? v.task.name : 'まだ決めていません')]), v.state === 'on' ? el('b.lt-n', `${v.cal.met}日`) : null, el('span.chev', '›'),
  ].filter(Boolean));
}

/** 今月の習慣のシート: 決めてあれば、こよみ(済んだ日)と「今日は済んだ」。まだなら、毎日の習慣からえらぶか新しく1つ作る */
export function monthSheet(rerender) {
  let close = () => {}, picking = false;
  const body = el('div.pm-fin.mo-sheet');
  const setMonth = (taskId) => { S().month = month.normalizeMonth(taskId ? { ym: month.ymOf(today()), taskId } : null); store.touchSettings(); autoSync(); picking = false; draw(); };
  const create = (raw) => {
    const nm = month.cleanName(raw);
    if (!nm) { toast('名前を入れてください'); return; }
    const id = store.uid(), now = store.nowISO();
    T()[id] = { id, name: nm, kind: 'duty', deadline: null, remainingH: 0, remainingSetAt: now, minUnit: plan.minUnitFor(0.5), categoryId: 'other', starter: '', repeat: { type: 'daily', min: month.NEW_MIN }, note: '', doneAt: null, updatedAt: now, deletedAt: null, checks: [], noTime: true, recur: null };
    setMonth(id);
  };
  const draw = () => {
    const v = viewNow(), no = month.monthNo(v.ym), parts = [];
    if (v.state === 'on' && !picking) {
      const st = plan.habitStats(v.task, E(), today());
      parts.push(
        el('h2', `${no}月の習慣`),
        v.todayMet ? bubble('month_done', { name: v.task.name, n: v.cal.met }, 'happy') : null,
        el('p.mo-name', v.task.name),
        el('p.mo-count', [el('b', String(v.cal.met)), el('span', `日 / ${v.cal.upto}日`), st && st.streak >= 2 ? el('span.mo-run', `${st.streak}日続いてる`) : null].filter(Boolean)),
        el('div.mo-cal', { role: 'img', 'aria-label': `${no}月に済んだ日は${v.cal.met}日` }, [
          ...['月', '火', '水', '木', '金', '土', '日'].map((w) => el('span.mo-w', w)),
          ...Array.from({ length: v.cal.lead }, () => el('span')),
          ...v.cal.days.map((d) => el('span', { class: `mo-day${d.met ? ' met' : ''}${d.today ? ' today' : ''}${d.future ? ' future' : ''}` }, String(d.d))),
        ]),
        v.task.id === VID
          ? (v.todayMet ? null : el('div.row', el('button.btn.primary.grow', { type: 'button', onclick: () => { close(); vocabSheet(rerender); } }, '英単語を始める')))
          : el('div.row', el('button.btn.grow', { type: 'button', class: `btn grow${v.todayMet ? ' ghost' : ' primary'}`, onclick: () => { toggleToday(v.task.id); draw(); } }, v.todayMet ? '今日の印を外す' : '今日は済んだ')),
        el('div.row', [el('button.btn.ghost', { type: 'button', onclick: () => { picking = true; draw(); } }, '替える'), el('button.btn.ghost.grow', { type: 'button', onclick: () => close() }, '閉じる')]),
      );
    } else {
      const list = Object.values(tasksNow()).filter(month.pickable).sort((a, b) => (a.id === VID ? -1 : b.id === VID ? 1 : (a.name || '').localeCompare(b.name || ''))).slice(0, 12);
      const input = el('input.text', { type: 'text', maxlength: month.NAME_MAX, placeholder: '例: ストレッチを1回', enterkeyhint: 'done', autocomplete: 'off', 'aria-label': '今月つづけること(新しく作る)' });
      input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && !ev.isComposing && ev.keyCode !== 229) { ev.preventDefault(); create(input.value); } });
      parts.push(
        el('h2', `${no}月の習慣`),
        bubble(v.state === 'last' ? 'month_last' : 'month_ask', v.state === 'last' ? { name: v.task.name, n: v.cal.met } : {}, 'base'),
        el('p.muted.small', '今月つづけることを1つだけ決めます。5分でできるくらい小さくすると続きます。済んだら、ホームの ✓ を押すだけです。'),
        list.length ? el('h3.help-h', 'いまの習慣から') : null,
        list.length ? el('div.list.nx-list', list.map((t) => el('button.nx-row', { type: 'button', class: `nx-row${v.state === 'on' && v.task.id === t.id ? ' on' : ''}`, onclick: () => setMonth(t.id) }, [el('span.nx-rmain', el('span.nx-rt', t.name))]))) : null,
        el('h3.help-h', '新しく決める'),
        el('div.row', [input, el('button.btn.primary', { type: 'button', onclick: () => create(input.value) }, '決める')]),
        el('div.row', [
          v.state === 'on' ? el('button.btn.ghost', { type: 'button', onclick: () => setMonth(null) }, '今月はやめる') : null,
          el('button.btn.ghost.grow', { type: 'button', onclick: () => { if (picking && v.state === 'on') { picking = false; draw(); } else close(); } }, picking && v.state === 'on' ? '戻る' : '閉じる'),
        ].filter(Boolean)),
      );
    }
    body.replaceChildren(...parts.filter(Boolean));
  };
  close = sheet((c) => { close = c; draw(); return [body]; }, () => { if (rerender) rerender(); });
}
