// merihari ─ ui-stage.js: 予定のある日に 時間を つぶさない(v0.106・F32・FEATURES.STAGE)の 画面。計算は stage.js(純関数)。
// 入口: stageBar(ホームの いちばん上の 時間の 帯・v0.107。v0.106 は「今日やること」の 1 行 stageRow)→ stageSheet(次の予定と 出る時刻・今日の 3 ステージと ボス・ひと呼吸)/ stageTopic(アシスタントの話題)/
//       resumeHint・saveField(記録を 終えるときの セーブと、始めるときの「前回のセーブ」)/ sectionStage・stageSummary(設定)。ホームに タイルは 足さない。
// 置き場所: 設定は settings.stage(同期)。その日の ボス・予定ごとの 準備と移動・預けた 印は local.stage(端末だけ・日付が 替わると 空に)。セーブの文は 記録(entry.save)に 付く。
import { el, sheet, toast, svg } from './ui.js';
import * as store from './store.js';
import * as stage from './stage.js';
import * as plan from './plan.js';
import * as log from './log.js';
import * as next from './next.js';
import * as pomo from './pomo.js';
import * as google from './google.js';
import { FEATURES } from './features.js';
import { dateKey, minuteOfDay, effectiveDay, windowFor, dayCut, addDays, parseDateKey, mm, hm, fmtMin } from './time.js';
import { bubble } from './ui-buddy.js';
import { catOf, startCategory, busyNoteOf, stopSheet } from './ui-today.js';
import { startSheet as pomoStartSheet, pomoOn, runNow } from './ui-pomo.js';
import { autoSync } from './sync.js';

const S = () => store.state.data.settings;
const C = () => stage.normalizeStage(S().stage);
const T = () => store.state.data.tasks;
/** ホームの 行と アシスタントの話題を 出すか(設定で 止められる)。セーブと 最初の一歩は FEATURES.STAGE だけを 見る */
export const stageOn = () => FEATURES.STAGE && !!store.state.data.meta.setupAt && C().enabled;
const now = () => effectiveDay(S(), dateKey(), minuteOfDay());
const dayOf = (date) => stage.normalizeDay(store.state.local.stage, date);
const saveDay = (d) => { store.state.local.stage = d; store.saveLocal(); };
const clock = (min) => mm(((min % 1440) + 1440) % 1440);
/** その日(1 日の切れ目を 考えた日)の カレンダーの 予定の時間: 切れ目より 前は 前の日の分・切れ目までの 深夜は 24:00 を 超える 分で */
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
  const anchors = stage.anchorsOf({ date: n.date, busy: busyOf(n.date), plans: plan.planBlocksOf(d.planBlocks, n.date), settings: S(), noteOf: (st) => busyNoteOf(n.date, st), leads: dd.lead });
  const stages = stage.stagesOf({ win: windowFor(S(), n.date), anchors, nowMin: n.min });
  return { n, dd, anchors, stages, a: stage.ahead(anchors, n.min) };
}
const bossName = (b) => { const t = b && b.taskId ? T()[b.taskId] : null; return t && !t.deletedAt ? t.name : catOf(b.categoryId).name; };
const bossDone = (v, st) => stage.bossState({ entries: store.state.data.entries, tasks: T(), boss: v.dd.boss[st.id] || null, stage: st, date: v.n.date, nowMin: v.n.min });

/** アシスタントに渡す 話題(ホームの吹き出し・ui-buddy.homeState): { key, vars, urgent } | null */
export function stageTopic() {
  if (!stageOn()) return null;
  const v = view(), es = store.state.data.entries;
  const ends = log.entriesOf(es, v.n.date).filter((e) => e.end != null).map((e) => hm(e.end)).filter((m) => m != null && m <= v.n.min);
  return stage.topic({ anchors: v.anchors, stages: v.stages, nowMin: v.n.min, open: !!log.openEntry(es) || !!runNow(), lastEndMin: ends.length ? Math.max(...ends) : null });
}

/** 始めるときに 見せる 1 行: 前回の セーブ(無ければ タスクの 最初の一歩)。無ければ null。skipId = いま 記録中の 記録 */
export function resumeHint({ taskId = null, categoryId }, skipId = null) {
  if (!FEATURES.STAGE) return null;
  const d = store.state.data;
  const r = stage.resumeOf(d.entries, { taskId, categoryId }, now().date, skipId);
  if (r) return `前回のセーブ: ${r.text}`;
  const t = taskId ? d.tasks[taskId] : null;
  return t && !t.deletedAt && t.starter ? `最初の一歩: ${t.starter}` : null;
}
/** 記録を 終えるときの「次は ここから(セーブ)」の 欄。{ node, value() }。使わなければ null(描き直しても 中身が 消えないよう、呼ぶ側は 1 回だけ 作る) */
export function saveField() {
  if (!FEATURES.STAGE) return null;
  const input = el('input.text', { type: 'text', maxlength: stage.SAVE_MAX, placeholder: '例: 図 3 の軸を直すところから', 'aria-label': '次はここから(セーブ)', enterkeyhint: 'done' });
  return { node: el('div.col.sg-save', [el('h3.help-h', '次はここから(セーブ)'), input, el('p.muted.small', '途中で 終わるときは、続きを 1 行 残しておくと、次に 始めるときに 出ます。書かなくても かまいません。')]), value: () => stage.cleanSave(input.value) };
}

/** ステージの 印(朝 = 日の出 / 昼 = 太陽 / 夜 = 月)。文字の 代わりに 見せる */
const STAGE_ICON = {
  am: () => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', class: 'sb-ico' }, [svg('path', { d: 'M3 18h18M6.5 18a5.5 5.5 0 0 1 11 0M12 5v3M4.6 9.6l2 2M19.4 9.6l-2 2' })]),
  pm: () => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', class: 'sb-ico' }, [svg('circle', { cx: 12, cy: 12, r: 4 }), svg('path', { d: 'M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8' })]),
  night: () => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', class: 'sb-ico' }, [svg('path', { d: 'M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z' })]),
};
/**
 * ホームの いちばん上の 時間の 帯(v0.107・F32-10。v0.106 の「今日やること」の 1 行 = stageRow を 置き換えた。実機 FB「ぱっと 目に つかない・言葉でなく 見た目で」):
 * 大きい 数字(使える時間 / 出る時刻 / ステージの 残り)+ 今日の 帯(過ぎた分は 薄く・予定は 濃く・出る時刻〜予定は 斜線・いまの 位置に 印)+ ステージの 印(朝 / 昼 / 夜。ボスが あれば 頭の 1 字)。
 * 出る時刻の 10 分前から 青。押すと stageSheet。止めていれば null
 */
export function stageBar(rerender) {
  if (!stageOn()) return null;
  const v = view(), a = v.a, bar = stage.barOf({ stages: v.stages, anchors: v.anchors, nowMin: v.n.min });
  if (!bar) return null;
  const cur = stage.currentStage(v.stages);
  let big = '', sub = '', hot = false;
  if (a && a.state === 'in') { big = '予定の時間'; sub = `〜${clock(a.anchor.end)}`; }
  else if (a && (a.state === 'soon' || a.state === 'leave')) { big = `出る時刻 ${clock(a.leaveAt)}`; sub = `予定は ${clock(a.anchor.start)}`; hot = true; }
  else if (a && a.freeMin <= stage.NEAR_MIN) { big = `使える ${fmtMin(a.freeMin)}`; sub = `${clock(a.leaveAt)} に出る → ${clock(a.anchor.start)}`; }
  else if (cur) { big = cur.state === 'now' ? `あと ${fmtMin(cur.leftMin)}` : `${clock(cur.from)} から`; sub = `${cur.name}のステージ`; }
  else return null;
  const pct = (x) => `${x}%`;
  const track = el('div.sb-track', { 'aria-hidden': 'true' }, [
    el('i.sb-free', { style: { left: pct(bar.now) } }),
    ...bar.blocks.map((b) => el('i', { class: `sb-blk ${b.kind}`, style: { left: pct(b.l), width: pct(b.w) } })),
    el('i.sb-past', { style: { width: pct(bar.now) } }),
    ...bar.marks.slice(1).map((m) => el('i.sb-sep', { style: { left: pct(m.l) } })),
    bar.now > 0 && bar.now < 100 ? el('i.sb-now', { style: { left: pct(bar.now) } }) : null,
  ].filter(Boolean));
  const marks = el('div.sb-marks', { 'aria-hidden': 'true' }, bar.marks.map((m) => {
    const st = v.stages.find((x) => x.id === m.id), b = v.dd.boss[m.id] || null, done = b && st ? bossDone(v, st).done : false;
    return el('span', { class: `sb-mark ${m.state} ${m.id}`, style: { left: pct(m.l), width: pct(m.w) } }, [STAGE_ICON[m.id](), b ? el('span', { class: `sb-boss${done ? ' done' : ''}` }, done ? '✓' : next.glyphOf(bossName(b))) : null].filter(Boolean));
  }));
  return el('button.sb-card', { type: 'button', class: `sb-card${hot ? ' hot' : ''}`, 'aria-label': `${big}。${sub}(今日のステージを開く)`, onclick: () => stageSheet(rerender) }, [
    el('span.sb-top', [el('b.sb-big', big), el('span.sb-sub', sub)]), track, marks,
  ]);
}

/** ひと呼吸(F32-6): 息を 2 回 吸って ゆっくり 吐く を 3 回(約 30 秒)。文字は textContent だけを 替える */
function breathBox() {
  const dot = el('i.sg-dot', { 'aria-hidden': 'true' }), word = el('span.sg-bw', { 'aria-live': 'polite' }, '');
  const box = el('div.sg-breath', { hidden: true }, [dot, word]);
  let run = 0;
  const steps = [['鼻から 吸う', 2000, 'in'], ['もう一度 吸う', 1200, 'in2'], ['口から ゆっくり 吐く', 6000, 'out']];
  const btn = el('button.btn.sm.ghost', { type: 'button', onclick: () => {
    const id = ++run; let i = 0;
    box.hidden = false; btn.textContent = 'もう一度';
    const tick = () => {
      if (id !== run || !box.isConnected) return;
      if (i >= steps.length * 3) { word.textContent = 'いまは これ 1 つだけ。'; dot.className = 'sg-dot'; return; }
      const [w, ms, cls] = steps[i % steps.length];
      word.textContent = w; dot.className = `sg-dot ${cls}`; i++;
      setTimeout(tick, ms);
    };
    tick();
  } }, 'ひと呼吸(約 30 秒)');
  return el('div.col.sg-breathwrap', [el('div.row', [el('span.muted.small.grow', '焦るときは、息を 2 回 吸って ゆっくり 吐きます。'), btn]), box]);
}

/** ボスを えらぶ シート: 期限の近いタスクや 今日の予定(next.candidates)と 作業のカテゴリ。えらぶと onPick({ taskId, categoryId } | null) */
function bossPicker(st, cur, onPick) {
  const n = now(), d = store.state.data;
  sheet((close) => {
    const list = next.candidates({ date: n.date, nowMin: n.min, entries: d.entries, tasks: d.tasks, settings: S(), planBlocks: d.planBlocks }).filter((c) => c.taskId).slice(0, 6);
    const dot = (id) => el('i.dot', { style: { background: catOf(id).color }, 'aria-hidden': 'true' });
    const go = (b) => { close(); onPick(b); };
    return [
      el('h2', `${st.name}のステージのボス`),
      el('p.muted.small', 'この時間に いちばん やることを 1 つだけ 決めます。15 分 取り組めば 倒したことに なります。'),
      list.length ? el('div.list.nx-list', list.map((c) => el('button.nx-row', { type: 'button', onclick: () => go({ taskId: c.taskId, categoryId: c.categoryId }) }, [
        el('span.nx-rmain', [el('span.nx-rt', [dot(c.categoryId), c.title]), el('span.nx-rr', c.reason)]), el('span.nx-tag', next.NEXT_LABEL[c.kind] || ''),
      ]))) : null,
      el('h3.help-h', list.length ? '作業のカテゴリから' : '作業'),
      el('div.chips.small.nx-cats', next.workCategories(S()).map((c) => el('button.chip.sm2', { type: 'button', onclick: () => go({ taskId: null, categoryId: c.id }) }, [dot(c.id), c.name]))),
      el('div.row', [cur ? el('button.btn.ghost', { type: 'button', onclick: () => go(null) }, 'ボスを外す') : null, el('button.btn.grow', { type: 'button', onclick: () => close() }, '閉じる')].filter(Boolean)),
    ];
  });
}

/** ショートカットに 出る時刻の 通知を 頼む URL(ポモドーロの 通知を 使っているときだけ)。無ければ null */
function notifyUrl(date, a) {
  const p = pomo.normalizePomo(S().pomo);
  if (!FEATURES.POMO || !p.enabled || !p.notify) return null;
  const t = new Date(parseDateKey(date).getTime() + a.leaveAt * 60000), z = (x) => String(x).padStart(2, '0');
  if (t.getTime() <= Date.now()) return null;
  const line = stage.notifyLine(`${t.getFullYear()}/${z(t.getMonth() + 1)}/${z(t.getDate())}`, `${z(t.getHours())}:${z(t.getMinutes())}`, a.anchor);
  return `shortcuts://run-shortcut?name=${encodeURIComponent(p.shortcut)}&input=text&text=${encodeURIComponent(line)}`;
}

/**
 * 今日のステージ(F32-2〜5)のシート: アシスタントの ひとこと → 次の予定(出る時刻・使える時間・準備と移動・出る時刻を 預ける)→ 今日の 3 ステージ(使える時間と ボス)→ いまの ボスを 15 分だけ 始める → ひと呼吸。
 * nav(テスト用)= 通知の URL を 受け取る関数
 */
export function stageSheet(rerender, { nav = null } = {}) {
  let close = () => {};
  const body = el('div.pm-fin.sg-sheet'), breath = breathBox();
  const tile = (k, val) => el('div.pm-tile', [el('span.pm-tk', k), el('b.pm-tv', val)]);
  const draw = () => {
    const v = view(), a = v.a, p = pomo.normalizePomo(S().pomo);
    const o = log.openEntry(store.state.data.entries);
    const tp = stage.topic({ anchors: v.anchors, stages: v.stages, nowMin: v.n.min, open: false, lastEndMin: null });
    const parts = [el('h2', '今日のステージ'), tp ? bubble(tp.key, tp.vars, tp.urgent ? 'worry' : 'base') : null];
    if (a && a.state === 'in') parts.push(el('p.muted', `いまは 予定の時間です(${clock(a.anchor.start)}〜${clock(a.anchor.end)} ${a.anchor.name})。`));
    else if (a) {
      const key = a.anchor.key, held = !!v.dd.held[key], sets = pomoOn() ? stage.fits(a.freeMin, p.work, p.rest) : 0;
      const setLead = (m) => { const dd = dayOf(v.n.date); dd.lead[key] = m; saveDay(dd); draw(); };
      const hold = (on) => {
        const dd = dayOf(v.n.date);
        if (on) dd.held[key] = true; else delete dd.held[key];
        saveDay(dd);
        const url = on ? notifyUrl(v.n.date, a) : null;
        toast(on ? '出る時刻を 預けました' : '預けるのを やめました');
        draw();
        if (url) { if (nav) nav(url); else location.href = url; }
      };
      parts.push(
        el('h3.help-h', '次の予定'),
        el('p.sg-anchor', `${clock(a.anchor.start)}〜${clock(a.anchor.end)} ${a.anchor.name}`),
        el('div.pm-tiles', [tile('出る時刻', clock(a.leaveAt)), tile('使える時間', fmtMin(a.freeMin)), sets ? tile('ポモドーロ', `${sets} セット`) : null].filter(Boolean)),
        el('div.field', [el('span.label', '準備と移動'), el('div.chips.small', { role: 'group', 'aria-label': '準備と移動の時間' }, stage.LEAD_CHOICES.map((m) => el('button.chip.sm2', { type: 'button', class: `chip sm2${m === a.anchor.lead ? ' on' : ''}`, 'aria-pressed': m === a.anchor.lead ? 'true' : 'false', onclick: () => setLead(m) }, m ? `${m} 分` : 'なし')))]),
        el('p.muted.small', `出る時刻 = 予定の 始まり − 準備と移動 − 余裕の ${stage.BUFFER_MIN} 分。出る時刻までは、予定のことを 覚えておかなくて 済むように ここで 預かります。`),
        held
          ? el('div.row', [el('span.grow.sg-held', `✓ 預けてあります(${clock(a.leaveAt)} に ホームで 知らせます)`), el('button.btn.sm.ghost', { type: 'button', onclick: () => hold(false) }, 'やめる')])
          : el('div.row', el('button.btn.primary.grow', { type: 'button', onclick: () => hold(true) }, `出る時刻(${clock(a.leaveAt)})を 預ける`)),
        !held && notifyUrl(v.n.date, a) ? el('p.muted.small', '預けると、ショートカット(設定 › ポモドーロ の 通知)に 出る時刻の 通知を 頼みます。') : null,
        (a.state === 'soon' || a.state === 'leave') && o && store.entryRole(S(), o).work ? el('div.row', el('button.btn.grow', { type: 'button', onclick: () => { close(); stopSheet(o, rerender || (() => {})); } }, 'セーブして 記録を終える')) : null,
      );
    }
    // 今日の 3 ステージ
    parts.push(el('h3.help-h', '今日の 3 ステージ'), el('p.muted.small', '1 日を 朝・昼・夜に 分けて、ステージごとに ボス(いちばん やること)を 1 つ 決めます。予定の ために 出る時刻から 予定の 終わりまでは、使える時間から 引いてあります。'));
    const cur = v.stages.find((s) => s.state === 'now') || null;
    parts.push(el('div.list.sg-stages', v.stages.map((st) => {
      const b = v.dd.boss[st.id] || null, bs = bossDone(v, st);
      const pick = () => bossPicker(st, b, (nb) => { const dd = dayOf(v.n.date); if (nb) dd.boss[st.id] = nb; else delete dd.boss[st.id]; saveDay(dd); draw(); });
      return el('div.sg-stage', { class: `sg-stage ${st.state}` }, [
        el('span.sg-sn', [el('b', st.name), el('span.sg-st', `${clock(st.from)}–${clock(st.to)}`)]),
        el('span.sg-su', st.state === 'past' ? '済' : st.state === 'now' ? `あと ${fmtMin(st.leftMin)}` : `使える ${fmtMin(st.usableMin)}`),
        st.state === 'past' && !b ? null : el('button.sg-boss', { type: 'button', class: `sg-boss${b ? ' set' : ''}${bs.done ? ' done' : ''}`, 'aria-label': b ? `${st.name}のボス: ${bossName(b)}${bs.done ? '(倒した)' : ''}。替える` : `${st.name}のボスを決める`, onclick: pick }, b ? `${bs.done ? '✓ ' : ''}${bossName(b)}` : 'ボスを決める ›'),
      ].filter(Boolean));
    })));
    // いまの ボスを 一口サイズで 始める(記録中・タイマー中は 出さない)
    const cb = cur ? v.dd.boss[cur.id] : null;
    if (cb && !o && !runNow() && !bossDone(v, cur).done) {
      const hint = resumeHint(cb);
      parts.push(
        el('h3.help-h', `いまのボス: ${bossName(cb)}`),
        hint ? el('p.sg-hint', hint) : null,
        el('div.row', [
          el('button.btn.primary.grow', { type: 'button', onclick: () => { close(); startCategory(cb.categoryId, null, { taskId: cb.taskId, plannedMin: stage.BITE_MIN }); } }, `▶ ${stage.BITE_MIN} 分だけ 始める`),
          pomoOn() ? el('button.btn', { type: 'button', onclick: () => { close(); pomoStartSheet({ categoryId: cb.categoryId, taskId: cb.taskId, after: rerender }); } }, 'タイマーで') : null,
        ].filter(Boolean)),
      );
    }
    parts.push(breath, el('div.row', el('button.btn.ghost.grow', { type: 'button', onclick: () => close() }, '閉じる')));
    body.replaceChildren(...parts.filter(Boolean));
  };
  close = sheet((c) => { close = c; draw(); return [body]; }, () => { if (rerender) rerender(); });
}

export const stageSummary = () => { const c = C(); return c.enabled ? `使う・準備と移動 ${c.lead ? `${c.lead} 分` : 'なし'}` : '使わない'; };
/** 設定 › ステージと出る時刻 */
export function sectionStage(rerender) {
  const c = C();
  const set = (patch) => { S().stage = stage.normalizeStage({ ...c, ...patch }); store.touchSettings(); autoSync(); rerender(); };
  return el('section.card', [
    el('h2', 'ステージと出る時刻'),
    el('p.muted.small', '予定が 1 つ あるだけで、その前後の 時間が つぶれてしまうのを 防ぎます。ホームの「今日やること」に 1 行 出て、次の予定のために 出る時刻と それまでに 使える時間、朝・昼・夜の ステージと ボスが 分かります。予定は、Google カレンダーの 予定の時間と、自分で 置いた予定のうち 作業でないもの・「決まった作業」(授業や バイト)です。'),
    el('label.row.field', [el('input', { type: 'checkbox', checked: c.enabled, onchange: (e) => set({ enabled: e.target.checked }) }), el('span', 'ホームの 行と アシスタントの 声かけを 出す')]),
    el('div.field', [el('span.label', '準備と移動(いつもの)'), el('div.chips.small', { role: 'group', 'aria-label': '準備と移動の時間(いつもの)' }, stage.LEAD_CHOICES.map((m) => el('button.chip.sm2', { type: 'button', class: `chip sm2${m === c.lead ? ' on' : ''}`, 'aria-pressed': m === c.lead ? 'true' : 'false', onclick: () => set({ lead: m }) }, m ? `${m} 分` : 'なし')))]),
    el('p.muted.small', `出る時刻は、予定の 始まりから 準備と移動と 余裕の ${stage.BUFFER_MIN} 分を 引いた 時刻です。予定ごとの 長さは「今日のステージ」の シートで 変えられます(その日だけ・この端末だけ)。ボスと「預けた」印も この端末だけが 覚えます。`),
    el('p.muted.small', '記録を 終えるときの「次はここから(セーブ)」と、タスクの「最初の一歩」は、この設定に 関わらず 使えます。'),
  ]);
}
