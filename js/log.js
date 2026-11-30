// merihari ─ log.js: 実績エントリ(開始・終了・事後入力・編集・重なり解消)。仕様書F1。
// すべて純関数: entries(id → entry)を受け取り、新しいentriesを返す(引数は変更しない)。
// entry = { id, date:'YYYY-MM-DD', start:'HH:MM', end:'HH:MM'|null, categoryId, taskId, note, plannedMin, updatedAt, deletedAt }
// ctx = { uid(), nowISO() }…idと更新時刻の生成を外から渡す(テストで固定するため)
import { hm, mm, addDays, subtractIntervals } from './time.js';

const clone = (o) => JSON.parse(JSON.stringify(o));
const alive = (e) => e && !e.deletedAt;

/** 記録中(endがnull)のエントリ。無ければnull */
export function openEntry(entries) {
  return Object.values(entries || {}).find((e) => alive(e) && e.end == null) || null;
}

/** その日の生きているエントリを開始順に */
export function entriesOf(entries, date) {
  return Object.values(entries || {}).filter((e) => alive(e) && e.date === date).sort((a, b) => hm(a.start) - hm(b.start));
}

/** 記録中エントリの「いまの終わり」= nowMin(同じ日)/ 1440(別の日) */
function effectiveEnd(e, date, nowMin) {
  if (e.end != null) return hm(e.end);
  return e.date === date ? nowMin : 1440;
}

/**
 * targetと同じ日の他エントリが重ならないように詰める(F1-7: 重なりは許さない)。
 * 前にはみ出す分はendを詰め、後ろにはみ出す分はstartを詰め、丸ごと覆われたら削除、
 * 両側に残るなら分割(後半を新しいエントリにする)。
 */
export function resolveOverlap(entries, targetId, nowMin, ctx) {
  const out = clone(entries);
  const t = out[targetId];
  if (!alive(t)) return out;
  const ts = hm(t.start), te = effectiveEnd(t, t.date, nowMin);
  for (const e of Object.values(out)) {
    if (e.id === targetId || !alive(e) || e.date !== t.date) continue;
    const es = hm(e.start), ee = effectiveEnd(e, t.date, nowMin);
    if (ee <= ts || es >= te) continue; // 重ならない
    if (es >= ts && ee <= te) { e.deletedAt = ctx.nowISO(); e.updatedAt = e.deletedAt; continue; } // 丸ごと覆われる
    if (es < ts && ee > te) { // 両側に残る → 分割
      const tail = { ...e, id: ctx.uid(), start: mm(te), updatedAt: ctx.nowISO() };
      out[tail.id] = tail;
      e.end = mm(ts); e.updatedAt = ctx.nowISO();
      continue;
    }
    if (es < ts) { e.end = mm(ts); e.updatedAt = ctx.nowISO(); continue; } // 前にはみ出す
    if (e.end == null) { e.deletedAt = ctx.nowISO(); e.updatedAt = e.deletedAt; continue; } // 記録中が後ろから覆われる: 残せない
    e.start = mm(te); e.updatedAt = ctx.nowISO(); // 後ろにはみ出す
    if (hm(e.start) >= hm(e.end)) { e.deletedAt = ctx.nowISO(); }
  }
  return out;
}

/**
 * 記録中エントリを閉じる。same dayならat(分)、別の日なら「その日の作業時間帯の終わり」か24:00の早いほう(ただしstartより後)。
 * windowEndOf(date) → 分 | null
 */
export function closeOpen(entries, { date, at, windowEndOf }, ctx) {
  const out = clone(entries);
  const o = openEntry(out);
  if (!o) return { entries: out, closed: null };
  const e = out[o.id];
  let end;
  if (e.date === date) end = at;
  else {
    const we = windowEndOf ? windowEndOf(e.date) : null;
    end = Math.min(1800, we != null && we > hm(e.start) ? we : 1440); // 作業時間帯が翌日の深夜までならそこまで(v0.13.4)
  }
  if (end <= hm(e.start)) { e.deletedAt = ctx.nowISO(); e.updatedAt = e.deletedAt; return { entries: out, closed: e, dropped: true }; }
  e.end = mm(end); e.updatedAt = ctx.nowISO();
  const resolved = resolveOverlap(out, e.id, at, ctx);
  return { entries: resolved, closed: resolved[e.id] };
}

/**
 * チップ: カテゴリの記録を開始(F1-1/F1-2)。
 * opts = { date, startMin(省略時nowMin), nowMin, categoryId, windowEndOf, taskId, plannedMin, note }
 * 同じカテゴリを記録中で同じ日なら何もしない(ignored: true)。
 */
export function start(entries, opts, ctx) {
  const { date, nowMin, categoryId } = opts;
  const startMin = Math.max(0, Math.min(1800, opts.startMin ?? nowMin)); // 24:00超は実効の日の深夜(v0.13.4)
  const o = openEntry(entries);
  if (o && o.date === date && o.categoryId === categoryId && opts.startMin == null) return { entries: clone(entries), ignored: true, entry: o };
  let { entries: out } = closeOpen(entries, { date, at: startMin, windowEndOf: opts.windowEndOf }, ctx);
  const e = {
    id: ctx.uid(), date, start: mm(startMin), end: null, categoryId,
    taskId: opts.taskId ?? null, note: typeof opts.note === 'string' ? opts.note.slice(0, 500) : '', plannedMin: opts.plannedMin ?? null, asKind: opts.asKind ?? null, updatedAt: ctx.nowISO(), deletedAt: null, // note: v0.23.1・asKind: v0.30(F1-20)
  };
  out[e.id] = e;
  out = resolveOverlap(out, e.id, nowMin, ctx);
  return { entries: out, entry: out[e.id] };
}

/** 日付をまたぐ入力の上限(分): 終了≦開始を「翌日の終了」と読むのは18時間までにする(14:00〜13:00のような打ち間違いを23時間の記録にしない)(v0.45) */
export const CROSS_MAX_MIN = 1080;
/**
 * 別の日などに閉じた記録を追加(開始〜終了)。隣は詰める。
 * 日付をまたぐ(v0.13.2/0.13.4・v0.45で一般化): 終了≦開始なら翌日の終了(+1440・18時間まで)。切れ目(dayEnd)までは同じ日の記録(end '24:10')。
 * 切れ目を越えるとき、開始が24:00以降(切れ目の前の深夜・例25:47〜翌9:00の睡眠)なら<b>翌日の記録</b>(01:47〜09:00・前の日のタイムラインの下にも映る)、
 * 開始が24:00より前なら従来どおり24:00で分けて翌日へ。
 */
export function addEntry(entries, { date, startMin, endMin, categoryId, taskId = null, note = '', asKind = null }, ctx, dayEnd = 1440) {
  if (startMin == null || endMin == null) throw new Error('終了は開始より後にしてください');
  if (endMin <= startMin) {
    const en2 = endMin + 1440;
    if (en2 - startMin > CROSS_MAX_MIN) throw new Error('終了は開始より後にしてください');
    return addEntry(entries, { date, startMin, endMin: en2, categoryId, taskId, note, asKind }, ctx, dayEnd);
  }
  if (endMin > dayEnd) { // 切れ目を越える
    if (startMin >= 1440) return addEntry(entries, { date: addDays(date, 1), startMin: startMin - 1440, endMin: endMin - 1440, categoryId, taskId, note, asKind }, ctx, dayEnd); // v0.45: 深夜に始まる記録は翌日のもの
    let out = addEntry(entries, { date, startMin, endMin: 1440, categoryId, taskId, note, asKind }, ctx, dayEnd);
    if (endMin > 1440) out = addEntry(out, { date: addDays(date, 1), startMin: 0, endMin: endMin - 1440, categoryId, taskId, note, asKind }, ctx, dayEnd);
    return out;
  }
  const out = clone(entries);
  const e = { id: ctx.uid(), date, start: mm(startMin), end: mm(endMin), categoryId, taskId, note, plannedMin: null, asKind: asKind || null, updatedAt: ctx.nowISO(), deletedAt: null };
  out[e.id] = e;
  return resolveOverlap(out, e.id, 1440, ctx);
}

/** 「終わる」(F1-3)。at省略時はnowMin */
export function stop(entries, { date, nowMin, at, windowEndOf }, ctx) {
  return closeOpen(entries, { date, at: at ?? nowMin, windowEndOf }, ctx);
}

/** 時刻の編集(F1-7)。endはnullのままにできる(記録中)。隣は詰める */
export function setTimes(entries, id, { start, end }, nowMin, ctx, dayEnd = 1440) {
  const out = clone(entries);
  const e = out[id];
  if (!alive(e)) return out;
  const s = hm(start);
  const en = end == null ? null : hm(end);
  if (s == null) throw new Error('終了は開始より後にしてください');
  if (en != null && en <= s) { // 日付をまたぐ(v0.13.2/0.13.4・v0.45でaddEntryと同じ規則に): 翌日の終了(18時間まで)。切れ目(dayEnd)までは同じ日の記録(23:40〜24:10)
    const en2 = en + 1440;
    if (en2 - s > CROSS_MAX_MIN) throw new Error('終了は開始より後にしてください');
    if (en2 <= dayEnd) { e.start = mm(s); e.end = mm(en2); e.updatedAt = ctx.nowISO(); return resolveOverlap(out, id, nowMin, ctx); }
    if (s >= 1440) { // v0.45: 深夜(切れ目の前)に始まり切れ目を越える → 翌日の記録に移す(例25:47〜翌9:00の睡眠 → 翌日01:47〜09:00)
      e.date = addDays(e.date, 1); e.start = mm(s - 1440); e.end = mm(en); e.updatedAt = ctx.nowISO();
      return resolveOverlap(out, id, nowMin, ctx);
    }
    e.start = mm(s); e.end = '24:00'; e.updatedAt = ctx.nowISO();
    let res = resolveOverlap(out, id, nowMin, ctx);
    if (en > 0) res = addEntry(res, { date: addDays(e.date, 1), startMin: 0, endMin: en, categoryId: e.categoryId, taskId: e.taskId, note: e.note, asKind: e.asKind || null }, ctx, dayEnd);
    return res;
  }
  e.start = mm(s); e.end = en == null ? null : mm(en); e.updatedAt = ctx.nowISO();
  return resolveOverlap(out, id, nowMin, ctx);
}

export function update(entries, id, patch, ctx) {
  const out = clone(entries);
  const e = out[id];
  if (!alive(e)) return out;
  Object.assign(e, patch, { updatedAt: ctx.nowISO() });
  return out;
}

export function remove(entries, id, ctx) {
  const out = clone(entries);
  const e = out[id];
  if (!alive(e)) return out;
  e.deletedAt = ctx.nowISO(); e.updatedAt = e.deletedAt;
  return out;
}

/** 「ここで分ける」: at(分)で2つにする */
export function split(entries, id, at, nowMin, ctx) {
  const out = clone(entries);
  const e = out[id];
  if (!alive(e)) return out;
  const s = hm(e.start), en = effectiveEnd(e, e.date, nowMin);
  if (!(at > s && at < en)) throw new Error('分ける時刻が範囲の外です');
  const tail = { ...e, id: ctx.uid(), start: mm(at), updatedAt: ctx.nowISO() };
  e.end = mm(at); e.updatedAt = ctx.nowISO();
  out[tail.id] = tail;
  return out;
}

/**
 * 「途中から別のことをしていた」(v0.11・F1-9): at(分)以降をcategoryIdに切り出す。
 * atが開始以前なら丸ごと変更。記録中の後半は記録中のまま(= 止め忘れたままSNSに移った、を後から直せる)。
 * 戻り値{ entries, tailId }(tailIdは切り出した後半のid。丸ごと変更なら元のid)
 */
export function switchFrom(entries, id, at, categoryId, nowMin, ctx, asKind = null) {
  const out = clone(entries);
  const e = out[id];
  if (!alive(e)) return { entries: out, tailId: null };
  const s = hm(e.start), en = effectiveEnd(e, e.date, nowMin);
  if (at >= en) throw new Error('終わりより前の時刻にしてください');
  if (at <= s) { Object.assign(e, { categoryId, taskId: null, plannedMin: null, asKind: asKind || null, updatedAt: ctx.nowISO() }); return { entries: out, tailId: e.id }; } // asKind: 切り出した先の種別(v0.31・無ければ種別どおり)
  const tail = { ...e, id: ctx.uid(), start: mm(at), categoryId, taskId: null, plannedMin: null, asKind: asKind || null, note: '', updatedAt: ctx.nowISO() };
  e.end = mm(at); e.updatedAt = ctx.nowISO();
  out[tail.id] = tail;
  return { entries: out, tailId: tail.id };
}

/**
 * 小さなすき間を閉じる(v0.12・F1-11): 同じ日の隣り合う記録の間が0 < gap ≤ maxGap分なら、後の記録の開始を前の終わりに合わせる
 * (水を飲む・トイレ・ちょっとスマホ、の数分は次の作業の一部として数える。時計で直したときの数分のずれも消える)。
 */
export function closeSmallGaps(entries, date, maxGap, ctx) {
  const out = clone(entries);
  if (!(maxGap > 0)) return out;
  const list = entriesOf(out, date);
  for (let i = 1; i < list.length; i++) {
    const prev = list[i - 1], cur = list[i];
    if (prev.end == null) continue;
    const gap = hm(cur.start) - hm(prev.end);
    if (gap > 0 && gap <= maxGap) { cur.start = prev.end; cur.updatedAt = ctx.nowISO(); }
  }
  return out;
}

/**
 * 取り消し(v0.15.8・F1-17): いまのentriesをsnapshotの状態に戻す。ただの差し替えだと同期(idごとのupdatedAtのLWW)で元に戻されてしまうので、
 * 変わる記録には新しいupdatedAtを押し、snapshotに無い記録(あとから足したもの)はtombstoneにする。純関数
 */
export function revertTo(current, snapshot, ctx) {
  const out = clone(snapshot || {});
  const now = ctx.nowISO();
  const ids = new Set([...Object.keys(current || {}), ...Object.keys(out)]);
  for (const id of ids) {
    const cur = current?.[id], snap = out[id];
    if (!snap) { out[id] = { ...clone(cur), deletedAt: now, updatedAt: now }; continue; }
    if (!cur || JSON.stringify(cur) !== JSON.stringify(snap)) snap.updatedAt = now;
  }
  return out;
}

/**
 * 同期のあとの整え(v0.15.12・F7-7): 端末ごとに別々に足した記録が時間で重なっていれば、同じ端末での操作と同じ規則(重なりは許さず隣を詰める)で整える。
 * 新しく変えた方(updatedAtが後)を優先し、古い方を詰める。記録中(end=null)が複数あれば、いちばん新しく始めたものだけを記録中のまま残し、他はその開始で閉じる。
 * 何も変わらなければ入力と同じ内容を返す。純関数
 */
export function normalizeAfterMerge(entries, ctx) {
  let out = clone(entries || {});
  const live = () => Object.values(out).filter(alive);
  // 1. 記録中は1件だけ
  const opens = live().filter((e) => e.end == null).sort((a, b) => (a.date + a.start < b.date + b.start ? -1 : 1));
  for (let i = 0; i < opens.length - 1; i++) {
    const e = out[opens[i].id], next = opens[i + 1];
    const endMin = e.date === next.date ? hm(next.start) : 1440;
    if (endMin > hm(e.start)) { e.end = mm(endMin); e.updatedAt = ctx.nowISO(); } else { e.deletedAt = ctx.nowISO(); e.updatedAt = e.deletedAt; }
  }
  // 2. 日ごとに、更新が新しい順に「確定」していき、あとから見る(古い)記録は確定済みと重なる分を削る(同じ日の中だけ)
  const byDate = {};
  for (const e of live()) (byDate[e.date] = byDate[e.date] || []).push(e);
  for (const list of Object.values(byDate)) {
    const sorted = list.sort((a, b) => ((a.updatedAt || '') > (b.updatedAt || '') ? -1 : (a.updatedAt || '') < (b.updatedAt || '') ? 1 : a.id < b.id ? -1 : 1));
    const fixed = [];
    for (const e0 of sorted) {
      const e = out[e0.id];
      const s0 = hm(e.start), en0 = e.end == null ? 1800 : hm(e.end);
      let segs = [{ start: s0, end: en0 }];
      for (const f of fixed) segs = segs.flatMap((g) => (f.end <= g.start || f.start >= g.end ? [g] : [g.start < f.start ? { start: g.start, end: f.start } : null, f.end < g.end ? { start: f.end, end: g.end } : null].filter(Boolean)));
      segs = segs.filter((g) => g.end > g.start);
      if (!segs.length) { e.deletedAt = ctx.nowISO(); e.updatedAt = e.deletedAt; continue; } // 丸ごと覆われた
      const best = segs.sort((a, b) => (b.end - b.start) - (a.end - a.start))[0]; // 分割されたら長い方を残す
      if (best.start !== s0 || best.end !== en0) { e.start = mm(best.start); if (e.end != null) e.end = mm(best.end); e.updatedAt = ctx.nowISO(); }
      fixed.push({ start: best.start, end: e.end == null ? 1800 : best.end });
    }
  }
  return out;
}

/**
 * 翌日の睡眠を記入したら、前日の未記入の尾を睡眠で埋める(v0.45・F1-21・ユーザー要望「翌日の睡眠が記入されたタイミングで、前日の未記入枠は睡眠で自動で埋める」)。
 * out[id]がdateの記録で、開始が切れ目ds(前の日のdayCut)からslack分以内なら、「最後の記録の終わり」まで開始を早める。
 * 最後の記録 = 前の日の閉じた記録(24:xxも・dateの分に直すと負)と、dateのdsより前に終わる閉じた記録のうち最も遅い終わり。
 * 空きが0 < gap ≦ maxGapのときだけ。前の日にもdateの早朝にも記録が無ければ何もしない(どこから寝ていたか分からない)。
 * 最後の記録が前の日の24:00より前に終わるなら、24:00で分ける(前の日23:30〜24:00の新しい記録+date 00:00〜)。
 * 戻り値{ entries, filledMin, from }(fromはdateの分・負なら前の日)。純関数
 */
export function fillSleepBack(entries, id, ds, ctx, { maxGap = 360, slack = 10 } = {}) {
  const out = clone(entries);
  const e = out[id];
  const none = { entries: out, filledMin: 0, from: null };
  if (!alive(e)) return none;
  const s = hm(e.start);
  if (s == null || s > ds + slack) return none;
  const prev = addDays(e.date, -1);
  let last = null;
  for (const x of entriesOf(out, prev)) if (x.end != null) last = Math.max(last ?? -Infinity, hm(x.end) - 1440);
  for (const x of entriesOf(out, e.date)) if (x.id !== id && x.end != null && hm(x.end) <= s) last = Math.max(last ?? -Infinity, hm(x.end));
  if (last == null) return none;
  const gap = s - last;
  if (gap <= 0 || gap > maxGap) return none;
  const now = ctx.nowISO();
  if (last >= 0) { e.start = mm(last); e.updatedAt = now; }
  else {
    e.start = '00:00'; e.updatedAt = now;
    const head = { id: ctx.uid(), date: prev, start: mm(last + 1440), end: '24:00', categoryId: e.categoryId, taskId: null, note: '', plannedMin: null, asKind: e.asKind || null, updatedAt: now, deletedAt: null };
    out[head.id] = head;
  }
  return { entries: resolveOverlap(out, id, 1440, ctx), filledMin: gap, from: last };
}

/**
 * 1日の切れ目にそろえる(v0.82・F1-22・実機FB「前日の未記入を睡眠で埋めると、その分が今日の時間に数えられて今日が24時間を超える」)。
 * 切れ目が2:00なら、その日の記録は02:00〜26:00。dateの00:00〜02:00に置かれた閉じた記録(fillSleepBack・24:00で分けた続き・v0.45の「深夜に始まる記録は翌日」)は
 * 画面では前の日の下に映るのに合計はdateに入っていた → 切れ目より前の分を<b>前の日の24:xxの記録</b>に移す(またぐ記録は切れ目で分ける。前の日の記録と重なる所は作らない)。
 * cutOf(date) → その日の切れ目(分・0なら何もしない)。移した頭のidは「元のid + ~c + 番号」(両方の端末が同じ直しをしても同じidになる)。
 * 何も変わらなければ入力そのもの(同じ参照)を返す。純関数
 */
export function alignToCut(entries, cutOf, ctx) {
  let out = null;
  for (const e0 of Object.values(entries || {})) {
    if (!alive(e0) || e0.end == null) continue;
    const s = hm(e0.start), en = hm(e0.end);
    if (s == null || en == null || en <= s) continue;
    const prev = addDays(e0.date, -1);
    const c = cutOf(prev);
    if (!(c > 0) || s >= c) continue;
    out = out || clone(entries);
    const e = out[e0.id], now = ctx.nowISO();
    const taken = entriesOf(out, prev).map((x) => ({ start: hm(x.start), end: x.end == null ? 1800 : hm(x.end) }));
    subtractIntervals([{ start: s + 1440, end: Math.min(en, c) + 1440 }], taken).forEach((f, i) => {
      const id = `${e.id}~c${i}`;
      out[id] = { ...e, id, date: prev, start: mm(f.start), end: mm(f.end), plannedMin: null, updatedAt: now, deletedAt: null };
    });
    if (en <= c) e.deletedAt = now; else e.start = mm(c);
    e.updatedAt = now;
  }
  return out || entries;
}

/** 記録中エントリの経過分(別の日の記録中は24:00までで数える) */
export function elapsedMin(e, date, nowMin) {
  if (!e) return 0;
  return Math.max(0, effectiveEnd(e, date, nowMin) - hm(e.start));
}

/** 止め忘れ(F1-4): 記録中がstaleMin分以上続いていればtrue */
export function isStale(e, date, nowMin, staleMin = 180) {
  return !!e && e.end == null && elapsedMin(e, date, nowMin) >= staleMin;
}

/** その日のカテゴリ別合計(分)。記録中はnowMinまで */
export function totalsByCategory(entries, date, nowMin) {
  const t = {};
  for (const e of entriesOf(entries, date)) {
    const d = effectiveEnd(e, date, nowMin) - hm(e.start);
    if (d > 0) t[e.categoryId] = (t[e.categoryId] || 0) + d;
  }
  return t;
}

/**
 * その日の作業 / ダラダラ / 休憩の合計(分)(v0.30・F1-20): roleOf(entry) → { work, drift, rest }を記録ごとに引く(記録の「数え方」asKindを反映できる)。記録中はnowMinまで。
 * 戻り値{ work, drift, rest, byKind:{kindId: 分}(roleOfがkindを返せば) }。純関数
 */
export function totalsByRole(entries, date, nowMin, roleOf) {
  const t = { work: 0, drift: 0, rest: 0, byKind: {} };
  for (const e of entriesOf(entries, date)) {
    const d = effectiveEnd(e, date, nowMin) - hm(e.start);
    if (d <= 0) continue;
    const r = roleOf(e) || {};
    if (r.work) t.work += d;
    if (r.drift) t.drift += d;
    if (r.rest) t.rest += d;
    if (typeof r.kind === 'string') t.byKind[r.kind] = (t.byKind[r.kind] || 0) + d;
  }
  return t;
}

/** 事後入力(F1-2)の開始候補: 直前の記録の終わり / 15分前 / 30分前 / 1時間前(分)。重複と未来は除く */
export function backfillCandidates(entries, date, nowMin) {
  const out = [];
  const prev = entriesOf(entries, date).filter((e) => e.end != null && hm(e.end) < nowMin).pop();
  if (prev) out.push({ label: `${prev.end}直前の記録の終わりから`, min: hm(prev.end) });
  for (const [label, d] of [['15分前から', 15], ['30分前から', 30], ['1時間前から', 60]]) {
    const m = nowMin - d;
    if (m >= 0 && !out.some((x) => x.min === m)) out.push({ label: `${mm(m)} ${label}`, min: m });
  }
  return out;
}
