// merihari ─ ui-stage.js: 予定のある日に時間をつぶさない(v0.106・F32・FEATURES.STAGE)の画面。計算はstage.js(純関数)。
// 入口: stageBar(ホームのいちばん上の時間の帯・v0.107。v0.106は「今日やること」の1行stageRow)→ stageSheet(次の予定と出る時刻・今日の3ステージとボス・ひと呼吸)/ stageTopic(アシスタントの話題)/
//       resumeHint・saveField(記録を終えるときのセーブと、始めるときの「前回のセーブ」)/ sectionStage・stageSummary(設定)。ホームにタイルは足さない。
// 置き場所: 設定はsettings.stage(同期)。その日のボス・予定ごとの準備と移動・預けた印はlocal.stage(端末だけ・日付が替わると空に)。セーブの文は記録(entry.save)に付く。
import { el, sheet, toast, svg } from './ui.js';
import * as store from './store.js';
import * as stage from './stage.js';
import * as plan from './plan.js';
import * as log from './log.js';
import * as next from './next.js';
import * as pomo from './pomo.js';
import * as google from './google.js';
import { FEATURES } from './features.js';
import { dateKey, minuteOfDay, effectiveDay, windowFor, dayCut, addDays, mm, hm, fmtMin } from './time.js';
import { bubble } from './ui-buddy.js';
import { catOf, startCategory, busyLabelOf, stopSheet } from './ui-today.js';
import { startSheet as pomoStartSheet, pomoOn, runNow } from './ui-pomo.js';
import { autoSync } from './sync.js';

const S = () => store.state.data.settings;
const C = () => stage.normalizeStage(S().stage);
const T = () => store.state.data.tasks;
/** ホームの行とアシスタントの話題を出すか(設定で止められる)。セーブと最初の一歩はFEATURES.STAGEだけを見る */
export const stageOn = () => FEATURES.STAGE && !!store.state.data.meta.setupAt && C().enabled;
const now = () => effectiveDay(S(), dateKey(), minuteOfDay());
const dayOf = (date) => stage.normalizeDay(store.state.local.stage, date);
const saveDay = (d) => { store.state.local.stage = d; store.saveLocal(); };
const clock = (min) => mm(((min % 1440) + 1440) % 1440);
/** その日(1日の切れ目を考えた日)のカレンダーの予定の時間: 切れ目より前は前の日の分・切れ目までの深夜は24:00を超える分で */
function busyOf(date) {
  const from = dayCut(S(), addDays(date, -1)), cut = dayCut(S(), date);
  return [
    ...google.busyForDate(date).filter((b) => b.end > from).map((b) => ({ start: Math.max(b.start, from), end: b.end })),
    ...(cut > 0 ? google.busyForDate(addDays(date, 1)).filter((b) => b.start < cut).map((b) => ({ start: b.start + 1440, end: Math.min(cut, b.end) + 1440 })) : []),
  ];
}
/** いまの様子: { n, dd(端末の控え), anchors, stages, a(次の予定まで) } */
function view() {
  const n = now(), d = store.state.data, dd = dayOf(n.date);
  const anchors = stage.anchorsOf({ date: n.date, busy: busyOf(n.date), plans: plan.planBlocksOf(d.planBlocks, n.date), settings: S(), noteOf: (st) => busyLabelOf(n.date, st), leads: dd.lead, leaves: dd.leave });
  const stages = stage.stagesOf({ win: windowFor(S(), n.date), anchors, nowMin: n.min });
  return { n, dd, anchors, stages, a: stage.ahead(anchors, n.min) };
}
const bossName = (b) => { const t = b && b.taskId ? T()[b.taskId] : null; return t && !t.deletedAt ? t.name : catOf(b.categoryId).name; };
const bossDone = (v, st) => stage.bossState({ entries: store.state.data.entries, tasks: T(), boss: v.dd.boss[st.id] || null, stage: st, date: v.n.date, nowMin: v.n.min });

/** アシスタントに渡す話題(ホームの吹き出し・ui-buddy.homeState): { key, vars, urgent } | null */
export function stageTopic() {
  if (!stageOn()) return null;
  const v = view(), es = store.state.data.entries;
  const ends = log.entriesOf(es, v.n.date).filter((e) => e.end != null).map((e) => hm(e.end)).filter((m) => m != null && m <= v.n.min);
  return stage.topic({ anchors: v.anchors, stages: v.stages, nowMin: v.n.min, open: !!log.openEntry(es) || !!runNow(), lastEndMin: ends.length ? Math.max(...ends) : null });
}

/** 始めるときに見せる1行: 前回のセーブ(無ければタスクの最初の一歩)。無ければnull。skipId = いま記録中の記録 */
export function resumeHint({ taskId = null, categoryId }, skipId = null) {
  if (!FEATURES.STAGE) return null;
  const d = store.state.data;
  const r = stage.resumeOf(d.entries, { taskId, categoryId }, now().date, skipId);
  if (r) return `前回のセーブ: ${r.text}`;
  const t = taskId ? d.tasks[taskId] : null;
  return t && !t.deletedAt && t.starter ? `最初の一歩: ${t.starter}` : null;
}
/** 記録を終えるときの「次はここから(セーブ)」の欄。{ node, value() }。使わなければnull(描き直しても中身が消えないよう、呼ぶ側は1回だけ作る) */
export function saveField() {
  if (!FEATURES.STAGE) return null;
  const input = el('input.text', { type: 'text', maxlength: stage.SAVE_MAX, placeholder: '例: 図3の軸を直すところから', 'aria-label': '次はここから(セーブ)', enterkeyhint: 'done' });
  return { node: el('div.col.sg-save', [el('h3.help-h', '次はここから(セーブ)'), input, el('p.muted.small', '途中で終わるときは、続きを1行残しておくと、次に始めるときに出ます。書かなくてもかまいません。')]), value: () => stage.cleanSave(input.value) };
}

/** ステージの印(朝 = 日の出 / 昼 = 太陽 / 夜 = 月)。文字の代わりに見せる */
const STAGE_ICON = {
  am: () => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', class: 'sb-ico' }, [svg('path', { d: 'M3 18h18M6.5 18a5.5 5.5 0 0 1 11 0M12 5v3M4.6 9.6l2 2M19.4 9.6l-2 2' })]),
  pm: () => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', class: 'sb-ico' }, [svg('circle', { cx: 12, cy: 12, r: 4 }), svg('path', { d: 'M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8' })]),
  night: () => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', class: 'sb-ico' }, [svg('path', { d: 'M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z' })]),
};
/**
 * ホームのいちばん上の時間の帯(v0.107・F32-10。v0.106の「今日やること」の1行 = stageRowを置き換えた。実機FB「ぱっと目につかない・言葉でなく見た目で」):
 * 大きい数字(使える時間 / 出る時刻 / ステージの残り)+ 今日の帯(過ぎた分は薄く・予定は濃く・出る時刻〜予定は斜線・いまの位置に印)+ ステージの印(朝 / 昼 / 夜。ボスがあれば頭の1字)。
 * 出る時刻の10分前から青。押すとstageSheet。止めていればnull
 */
export function stageBar(rerender) {
  if (!stageOn()) return null;
  const v = view(), a = v.a, bar = stage.barOf({ stages: v.stages, anchors: v.anchors, nowMin: v.n.min });
  if (!bar) return null;
  const cur = stage.currentStage(v.stages);
  let big = '', sub = '', hot = false, sw = bar.hi ? 'free' : '';
  if (a && a.state === 'in') { big = '予定の時間'; sub = `〜${clock(a.anchor.end)}`; sw = 'busy'; }
  else if (a && (a.state === 'soon' || a.state === 'leave')) { big = `出る時刻${clock(a.leaveAt)}`; sub = `予定は${clock(a.anchor.start)}`; hot = true; }
  else if (a && a.freeMin <= stage.NEAR_MIN) { big = `使える${fmtMin(a.freeMin)}`; sub = `${clock(a.leaveAt)}に出る → ${clock(a.anchor.start)}`; }
  else if (cur) { big = cur.state === 'now' ? `あと${fmtMin(cur.leftMin)}` : `${clock(cur.from)}から`; sub = `${cur.name}のステージ`; }
  else return null;
  const pct = (x) => `${x}%`;
  const track = el('div.sb-track', { 'aria-hidden': 'true' }, [
    el('i.sb-free', { style: { left: pct(bar.now) } }),
    bar.hi ? el('i.sb-hi', { style: { left: pct(bar.hi.l), width: pct(bar.hi.w) } }) : null, // v0.115: 大きい数字が指す幅だけを濃く
    ...bar.blocks.map((b) => el('i', { class: `sb-blk ${b.kind}`, style: { left: pct(b.l), width: pct(b.w) } })),
    el('i.sb-past', { style: { width: pct(bar.now) } }),
    ...bar.marks.slice(1).map((m) => el('i.sb-sep', { style: { left: pct(m.l) } })),
    bar.now > 0 && bar.now < 100 ? el('i.sb-now', { style: { left: pct(bar.now) } }) : null,
  ].filter(Boolean));
  // v0.115: 帯の下に時刻の目盛り(両端とステージの境)。幅のせまいステージは印を出さず、となりと近すぎる目盛りはとばす
  const NARROW = 26, last = bar.ticks.length - 1;
  const ticks = bar.ticks.filter((t, i) => i === 0 || i === last || (t.l >= NARROW / 2 && t.l <= 100 - NARROW / 2)).map((t) => el('span', { class: `sb-tick${t.l === 0 ? ' l' : t.l === 100 ? ' r' : ''}`, style: t.l === 0 ? { left: '0' } : t.l === 100 ? { right: '0' } : { left: pct(t.l) } }, clock(t.min)));
  const marks = el('div.sb-marks', { 'aria-hidden': 'true' }, [...bar.marks.filter((m) => m.w >= NARROW).map((m) => {
    const st = v.stages.find((x) => x.id === m.id), b = v.dd.boss[m.id] || null, done = b && st ? bossDone(v, st).done : false;
    return el('span', { class: `sb-mark ${m.state} ${m.id}`, style: { left: pct(m.l), width: pct(m.w) } }, [STAGE_ICON[m.id](), b ? el('span', { class: `sb-boss${done ? ' done' : ''}` }, done ? '✓' : next.glyphOf(bossName(b))) : null].filter(Boolean));
  }), ...ticks]);
  return el('button.sb-card', { type: 'button', class: `sb-card${hot ? ' due' : ''}`, // v0.123: 出る時刻が近い / 過ぎたときも白い地のまま(札ぜんたいを青くするのをやめた。大きい文字の色だけ替える)
    'aria-label': `${big}。${sub}(今日のステージを開く)`, onclick: () => stageSheet(rerender) }, [
    el('span.sb-top', [el('b.sb-big', [sw && !hot ? el('i', { class: `sb-key ${sw}`, 'aria-hidden': 'true' }) : null, big].filter(Boolean)), el('span.sb-sub', sub)]), track, marks,
  ]);
}

/**
 * 予定の1行(v0.117・ユーザー要望「準備と移動の長さではなく、出る時刻をじかに決める」): 始まりの時刻と名前+出る時刻の欄。時刻を入れると、その予定の出る時刻になり預けた印が付く(使える時間はそこから数え直す)。
 * v = view()の結果・a = 予定・redraw = 入れたあとに描き直す関数
 */
function anchorRow(v, a, redraw) {
  const held = !!v.dd.held[a.key];
  const inp = el('input.text.sg-time', { type: 'time', value: clock(a.leaveAt), 'aria-label': `${a.name}のために出る時刻` });
  inp.addEventListener('change', () => {
    const m = stage.leaveFromClock(hm(inp.value), a.start);
    if (m == null) { toast('出る時刻は、予定の始まりより前にしてください'); inp.value = clock(a.leaveAt); return; }
    const dd = dayOf(v.n.date); dd.leave[a.key] = m; dd.held[a.key] = true; saveDay(dd);
    redraw();
  });
  return el('div.sg-arow', { class: `sg-arow${held ? ' held' : ''}` }, [
    el('span.sg-an', [el('b', clock(a.start)), a.name]),
    el('span.sg-al', held ? '✓ 出る' : '出る'), inp,
  ]);
}
/** ボスの欄(押すとえらぶシート) */
function bossButton(v, st, redraw) {
  const b = v.dd.boss[st.id] || null, bs = bossDone(v, st);
  const pick = () => bossPicker(st, b, (nb) => { const dd = dayOf(v.n.date); if (nb) dd.boss[st.id] = nb; else delete dd.boss[st.id]; saveDay(dd); redraw(); });
  return el('button.sg-boss', { type: 'button', class: `sg-boss${b ? ' set' : ''}${bs.done ? ' done' : ''}`, 'aria-label': b ? `${st.name}のボス: ${bossName(b)}${bs.done ? '(倒した)' : ''}。替える` : `${st.name}のボスを決める`, onclick: pick }, b ? `${bs.done ? '✓ ' : ''}${bossName(b)}` : 'ボスを決める ›');
}
/** いま大きく見せる時間: 次の予定が近ければ出る時刻まで、無ければいまのステージの残り。{ min, sub } */
function freeNow(v, cur) {
  const a = v.a;
  if (a && a.state !== 'in' && a.freeMin <= stage.NEAR_MIN) return { min: a.freeMin, sub: `${clock(a.leaveAt)}まで` };
  return cur.state === 'now' ? { min: cur.leftMin, sub: `${clock(cur.to)}まで` } : { min: cur.usableMin, sub: `${clock(cur.from)}から` };
}
/**
 * 日報(朝 / 昼 / 夜)に入れるステージのページ(v0.117・ユーザー要望「日報のときに出る時刻とボスを決める。1つの画面に収まるように」): いまのステージ・使える時間・このあとの予定(3つまで)の出る時刻・ボス。
 * 説明の文は置かない。出すものが無ければnull。redraw = 日報を描き直す関数
 */
export function stageBriefNodes(redraw) {
  if (!stageOn()) return null;
  const v = view(), cur = stage.currentStage(v.stages);
  if (!cur) return null;
  const ups = v.anchors.filter((a) => a.end > v.n.min && a.start > v.n.min).slice(0, 3), f = freeNow(v, cur);
  return [
    el('div.sgb-top', [el('span', { class: `sb-mark now ${cur.id} sgb-ico` }, STAGE_ICON[cur.id]()), el('b', `${cur.name}のステージ`), el('span.sgb-range', `${clock(cur.from)}–${clock(cur.to)}`)]),
    el('p.sgb-free', [el('i.sb-key.free', { 'aria-hidden': 'true' }), '使える', el('b', fmtMin(f.min)), el('span.sgb-sub', f.sub)]),
    el('h3.help-h', '予定と出る時刻'),
    ups.length ? el('div.sg-arows', ups.map((a) => anchorRow(v, a, redraw))) : el('p.muted.small.sgb-none', 'このあとの予定はありません。'),
    el('h3.help-h', `${cur.name}のボス`),
    bossButton(v, cur, redraw),
  ];
}

/**
 * ホームの「今日やること」のいちばん上に置く行(v0.121・ユーザー要望「時間帯によって今日の3ステージの該当のものをホームに出し、いまやることがぱっと分かるように」):
 * いまのステージ(朝 / 昼 / 夜)のボス。決めてあれば、名前と「▶ 15分」(押すとその作業を15分の区切りで始める)。倒したら ✓。まだなら「◯のボスを決める ›」。
 * ボスがタスクなら左は完了の ✓(completeTask = タスクを完了にする関数。呼ぶ側のui-todayが渡す。ここからはタスクを書きかえない)。ステージの外(作業時間帯の前後)ではnull。
 * 戻り値{ node, taskId(ボスにしたタスク。同じタスクを下の一覧に重ねて出さないため) } | null
 */
export function stageHomeRow(rerender, { completeTask = null } = {}) {
  if (!stageOn()) return null;
  const v = view(), cur = v.stages.find((s) => s.state === 'now') || null;
  if (!cur) return null;
  const b = v.dd.boss[cur.id] || null;
  const pick = () => bossPicker(cur, b, (nb) => { const dd = dayOf(v.n.date); if (nb) dd.boss[cur.id] = nb; else delete dd.boss[cur.id]; saveDay(dd); if (rerender) rerender(); });
  const ico = () => el('span', { class: `sb-mark now ${cur.id} sg-hico`, 'aria-hidden': 'true' }, STAGE_ICON[cur.id]());
  if (!b) return { taskId: null, node: el('button.sg-homeask', { type: 'button', 'aria-label': `${cur.name}のボスを決める`, onclick: pick }, [ico(), el('span.grow', `${cur.name}のボスを決める`), el('span.chev', { 'aria-hidden': 'true' }, '›')]) };
  const bs = bossDone(v, cur), name = bossName(b), t = b.taskId ? T()[b.taskId] : null, liveTask = t && !t.deletedAt && !t.doneAt ? t : null;
  const busy = !!log.openEntry(store.state.data.entries) || !!runNow();
  return { taskId: liveTask ? liveTask.id : null, node: el('div.fx-row.sg-home', { class: `fx-row sg-home${bs.done ? ' done' : ' today'}` }, [
    liveTask && completeTask ? el('button.check', { type: 'button', 'aria-label': `${name}を完了にする`, onclick: () => completeTask(liveTask) }, '') : el('span.sg-hleft', bs.done ? el('span.sg-hdone', { 'aria-hidden': 'true' }, '✓') : ico()),
    el('button.fx-t', { type: 'button', 'aria-label': `${cur.name}のボス: ${name}${bs.done ? '(倒した)' : ''}。替える`, onclick: pick }, [el('span.tname', name), el('span.tmeta', bs.done ? `${cur.name}のボス・倒した` : `${cur.name}のボス・あと${fmtMin(cur.leftMin)}`)]),
    bs.done || busy ? el('span.nx-tag', cur.name) : el('button.sg-go', { type: 'button', 'aria-label': `${name}を${stage.BITE_MIN}分だけ始める`, onclick: () => startCategory(b.categoryId, null, { taskId: b.taskId, plannedMin: stage.BITE_MIN }) }, `▶ ${stage.BITE_MIN}分`),
  ]) };
}

/** ひと呼吸(F32-6): 息を2回吸ってゆっくり吐くを3回(約30秒)。文字はtextContentだけを替える */
function breathBox() {
  const dot = el('i.sg-dot', { 'aria-hidden': 'true' }), word = el('span.sg-bw', { 'aria-live': 'polite' }, '');
  const box = el('div.sg-breath', { hidden: true }, [dot, word]);
  let run = 0;
  const steps = [['鼻から吸う', 2000, 'in'], ['もう一度吸う', 1200, 'in2'], ['口からゆっくり吐く', 6000, 'out']];
  const btn = el('button.btn.sm.ghost', { type: 'button', onclick: () => {
    const id = ++run; let i = 0;
    box.hidden = false; btn.textContent = 'もう一度';
    const tick = () => {
      if (id !== run || !box.isConnected) return;
      if (i >= steps.length * 3) { word.textContent = 'いまはこれ1つだけ。'; dot.className = 'sg-dot'; return; }
      const [w, ms, cls] = steps[i % steps.length];
      word.textContent = w; dot.className = `sg-dot ${cls}`; i++;
      setTimeout(tick, ms);
    };
    tick();
  } }, 'ひと呼吸(約30秒)');
  return el('div.col.sg-breathwrap', [el('div.row', [el('span.muted.small.grow', '焦るときは、息を2回吸ってゆっくり吐きます。'), btn]), box]);
}

/** ボスをえらぶシート: 期限の近いタスクや今日の予定(next.candidates)と作業のカテゴリ。えらぶとonPick({ taskId, categoryId } | null) */
function bossPicker(st, cur, onPick) {
  const n = now(), d = store.state.data;
  sheet((close) => {
    const list = next.candidates({ date: n.date, nowMin: n.min, entries: d.entries, tasks: d.tasks, settings: S(), planBlocks: d.planBlocks }).filter((c) => c.taskId).slice(0, 6);
    const dot = (id) => el('i.dot', { style: { background: catOf(id).color }, 'aria-hidden': 'true' });
    const go = (b) => { close(); onPick(b); };
    const work = next.workCategories(S()), others = stage.otherCategories(S(), work.map((c) => c.id));
    const catChips = (cs) => el('div.chips.small.nx-cats', cs.map((c) => el('button.chip.sm2', { type: 'button', onclick: () => go({ taskId: null, categoryId: c.id }) }, [dot(c.id), c.name])));
    return [
      el('h2', `${st.name}のステージのボス`),
      el('p.muted.small', 'この時間にいちばんやることを1つだけ決めます。15分取り組めば倒したことになります。'),
      list.length ? el('div.list.nx-list', list.map((c) => el('button.nx-row', { type: 'button', onclick: () => go({ taskId: c.taskId, categoryId: c.categoryId }) }, [
        el('span.nx-rmain', [el('span.nx-rt', [dot(c.categoryId), c.title]), el('span.nx-rr', c.reason)]), el('span.nx-tag', next.NEXT_LABEL[c.kind] || ''),
      ]))) : null,
      el('h3.help-h', list.length ? '作業のカテゴリから' : '作業'),
      catChips(work),
      others.length ? el('h3.help-h', 'ほかのカテゴリから') : null, // v0.116(ユーザー要望): 作業でないカテゴリ(生活・趣味・休憩など)もボスにできる
      others.length ? catChips(others) : null,
      el('div.row', [cur ? el('button.btn.ghost', { type: 'button', onclick: () => go(null) }, 'ボスを外す') : null, el('button.btn.grow', { type: 'button', onclick: () => close() }, '閉じる')].filter(Boolean)),
    ];
  });
}

/**
 * 今日のステージ(F32-2〜5)のシート: アシスタントのひとこと → 次の予定(出る時刻・使える時間・予定ごとの出る時刻の欄)→ 今日の3ステージ(使える時間とボス)→ いまのボスを15分だけ始める → ひと呼吸。
 * v0.120(実機FB「預けるが機能しているか分からない・ボタンが大きく3ステージが見えにくい」): 「出る時刻を預ける」のボタンとショートカットへの通知の頼みはやめた(出る時刻は欄に入れるだけ。10分前になるとホームの帯が青くなる)
 */
export function stageSheet(rerender) {
  let close = () => {};
  const body = el('div.pm-fin.sg-sheet'), breath = breathBox();
  const tile = (k, val) => el('div.pm-tile', [el('span.pm-tk', k), el('b.pm-tv', val)]);
  const draw = () => {
    const v = view(), a = v.a, p = pomo.normalizePomo(S().pomo);
    const o = log.openEntry(store.state.data.entries);
    const tp = stage.topic({ anchors: v.anchors, stages: v.stages, nowMin: v.n.min, open: false, lastEndMin: null });
    const parts = [el('h2', '今日のステージ'), tp ? bubble(tp.key, tp.vars, tp.urgent ? 'worry' : 'base') : null];
    if (a && a.state === 'in') parts.push(el('p.muted', `いまは予定の時間です(${clock(a.anchor.start)}〜${clock(a.anchor.end)} ${a.anchor.name})。`));
    else if (a) {
      const sets = pomoOn() ? stage.fits(a.freeMin, p.work, p.rest) : 0;
      parts.push(
        el('h3.help-h', '次の予定'),
        el('div.pm-tiles', [tile('出る時刻', clock(a.leaveAt)), tile('使える時間', fmtMin(a.freeMin)), sets ? tile('ポモドーロ', `${sets}セット`) : null].filter(Boolean)),
        el('div.sg-arows', v.anchors.filter((x) => x.start > v.n.min).slice(0, 3).map((x) => anchorRow(v, x, draw))),
        (a.state === 'soon' || a.state === 'leave') && o && store.entryRole(S(), o).work ? el('div.row', el('button.btn.grow', { type: 'button', onclick: () => { close(); stopSheet(o, rerender || (() => {})); } }, 'セーブして記録を終える')) : null,
      );
    }
    // 今日の3ステージ
    parts.push(el('h3.help-h', '今日の3ステージ'));
    const cur = v.stages.find((s) => s.state === 'now') || null;
    parts.push(el('div.list.sg-stages', v.stages.map((st) => {
      const b = v.dd.boss[st.id] || null;
      return el('div.sg-stage', { class: `sg-stage ${st.state}` }, [
        el('span.sg-sn', [el('b', st.name), el('span.sg-st', `${clock(st.from)}–${clock(st.to)}`)]),
        el('span.sg-su', st.state === 'past' ? '済' : st.state === 'now' ? `あと${fmtMin(st.leftMin)}` : `使える${fmtMin(st.usableMin)}`),
        st.state === 'past' && !b ? null : bossButton(v, st, draw),
      ].filter(Boolean));
    })));
    // いまのボスを一口サイズで始める(記録中・タイマー中は出さない)
    const cb = cur ? v.dd.boss[cur.id] : null;
    if (cb && !o && !runNow() && !bossDone(v, cur).done) {
      const hint = resumeHint(cb);
      parts.push(
        el('h3.help-h', `いまのボス: ${bossName(cb)}`),
        hint ? el('p.sg-hint', hint) : null,
        el('div.row', [
          el('button.btn.primary.grow', { type: 'button', onclick: () => { close(); startCategory(cb.categoryId, null, { taskId: cb.taskId, plannedMin: stage.BITE_MIN }); } }, `▶ ${stage.BITE_MIN}分だけ始める`),
          pomoOn() ? el('button.btn', { type: 'button', onclick: () => { close(); pomoStartSheet({ categoryId: cb.categoryId, taskId: cb.taskId, after: rerender }); } }, 'タイマーで') : null,
        ].filter(Boolean)),
      );
    }
    parts.push(breath, el('div.row', el('button.btn.ghost.grow', { type: 'button', onclick: () => close() }, '閉じる')));
    body.replaceChildren(...parts.filter(Boolean));
  };
  close = sheet((c) => { close = c; draw(); return [body]; }, () => { if (rerender) rerender(); });
}

export const stageSummary = () => { const c = C(); return c.enabled ? `使う・準備と移動${c.lead ? fmtMin(c.lead) : 'なし'}` : '使わない'; };
/** 設定 › ステージと出る時刻 */
export function sectionStage(rerender) {
  const c = C();
  const set = (patch) => { S().stage = stage.normalizeStage({ ...c, ...patch }); store.touchSettings(); autoSync(); rerender(); };
  return el('section.card', [
    el('h2', 'ステージと出る時刻'),
    el('p.muted.small', '予定が1つあるだけで、その前後の時間がつぶれてしまうのを防ぎます。ホームの「今日やること」に1行出て、次の予定のために出る時刻とそれまでに使える時間、朝・昼・夜のステージとボスが分かります。予定は、Googleカレンダーの予定の時間と、自分で置いた予定のうち作業でないもの・「決まった作業」(授業やバイト)です。'),
    el('label.row.field', [el('input', { type: 'checkbox', checked: c.enabled, onchange: (e) => set({ enabled: e.target.checked }) }), el('span', 'ホームの行とアシスタントの声かけを出す')]),
    el('div.field', [el('span.label', '準備と移動(いつもの)'), el('div.chips.small', { role: 'group', 'aria-label': '準備と移動の時間(いつもの)' }, stage.LEAD_CHOICES.map((m) => el('button.chip.sm2', { type: 'button', class: `chip sm2${m === c.lead ? ' on' : ''}`, 'aria-pressed': m === c.lead ? 'true' : 'false', onclick: () => set({ lead: m }) }, m ? fmtMin(m) : 'なし')))]),
    el('p.muted.small', `決めていない予定の出る時刻は、予定の始まりから準備と移動と余裕の${stage.BUFFER_MIN}分を引いた時刻です。予定ごとの出る時刻は、朝・昼・夜の日報か「今日のステージ」でじかに決められます(その日だけ・この端末だけ)。ボスと「預けた」印もこの端末だけが覚えます。`),
    el('p.muted.small', '記録を終えるときの「次はここから(セーブ)」と、タスクの「最初の一歩」は、この設定に関わらず使えます。'),
  ]);
}
