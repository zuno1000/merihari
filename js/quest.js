// merihari ─ quest.js: 連載小説(v0.56・F22。v0.57: 青空文庫の作品に。v0.61: 名前を「解読」から「連載小説」に・ファイル名と設定のキーquestはそのまま)。すべて純関数。
// ユーザー要望「YouTubeやSNSは自然とやりたくなるが、作業(研究・勉強)はすき間時間に自発的にやりたいと思えない。それを解消したい」。
// 報酬(集める)ではなく「続きが気になる」を作る: 作業の記録時間が、伏せられた小説の断片の解読に変わる。
// 開くとすぐ次の断片が20% 進んだ状態で出る(目標勾配)。作業しない日に減るものは無い(責めない)。
// 進みは保存しない: 「始めた日からの作業時間」から毎回計算する(同期で壊れない・記録を直せば進みも直る)。
// 本はdata/books/<id>.json(tools/aozora_fetch.pyが青空文庫の著作権の切れた作品から作る・「。」で切った断片)。本棚の一覧はdata/books.json。画面はui-quest.js。
// 隔離: 既存の画面からはFEATURES.QUESTとui-quest.jsの入口(questStrip / sectionQuest / questSummary)だけを見る。
import { hm } from './time.js';
import { entryRole } from './store.js';

/** 既定の始まりの日(settings.quest.sinceが無いとき)。この版を入れる前の作業は数えない */
export const EPOCH = '2026-11-14';
/** 次の断片が最初から進んでいる割合 */
export const ENDOW = 0.2;
/** 伏せ字の先読みで見せる文字の割合の上限(解読率100% の直前でも読み切れない) */
export const MAX_REVEAL = 0.55;
/** 先読みに出す文字数 */
export const PREVIEW_CHARS = 110;
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
/** 既定の本(本棚data/books.jsonのid) */
export const DEFAULT_BOOK = 'haeotoko';
const isBook = (s) => typeof s === 'string' && /^[a-z0-9_-]{1,40}$/.test(s);

/** settings.questの正規化: { enabled(既定true), since('YYYY-MM-DD' | null), book(本のid) } */
export function normalizeQuest(raw) {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  return { enabled: o.enabled !== false, since: isDate(o.since) ? o.since : null, book: isBook(o.book) ? o.book : DEFAULT_BOOK };
}
export function sinceOf(q) { return q && isDate(q.since) ? q.since : EPOCH; }

/**
 * data/books/<id>.json → { id, title, author, card, credit, total, fragments:[{ n(0始まり), chTitle(直前の見出し), text, cost(分) }] }。
 * 形が違えばnull。最初の1件は作業なしで開く(cost 0)。ほかは本のcost(1〜240分・既定10)。
 */
export function parseStory(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.fragments)) return null;
  const cost = Number.isFinite(+raw.cost) && +raw.cost >= 1 ? Math.min(240, Math.round(+raw.cost)) : 10;
  const fragments = [];
  for (const f of raw.fragments) {
    if (!f || typeof f.t !== 'string' || !f.t.trim()) continue;
    fragments.push({ n: fragments.length, chTitle: typeof f.h === 'string' ? f.h.trim().slice(0, 60) : '', text: f.t, cost: fragments.length ? cost : 0 });
  }
  if (!fragments.length) return null;
  const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
  return { id: isBook(raw.id) ? raw.id : 'book', title: str(raw.title, 60), author: str(raw.author, 40), card: /^https:\/\/www\.aozora\.gr\.jp\//.test(raw.card || '') ? raw.card : '', credit: str(raw.credit, 2000), total: fragments.length, fragments };
}

/**
 * 始めた日(since)からの作業の記録(分)を日ごとに。作業=種別が「作業として数える」もの(記録のasKindを反映・entryRole)。
 * 記録中の作業は今日の分だけnowMinまで。戻り値[{ date, min }](日付順・0分の日は無い)
 */
export function workByDay(entries, settings, since, today, nowMin) {
  const by = {};
  for (const e of Object.values(entries || {})) {
    if (!e || e.deletedAt || !isDate(e.date) || e.date < since) continue;
    const s = hm(e.start);
    if (s == null) continue;
    const en = e.end == null ? (e.date === today ? nowMin : s) : hm(e.end);
    const d = en - s;
    if (!(d > 0) || !entryRole(settings, e).work) continue;
    by[e.date] = (by[e.date] || 0) + d;
  }
  return Object.keys(by).sort().map((date) => ({ date, min: by[date] }));
}

/**
 * 解読の進み。days = workByDayの戻り値。
 * 戻り値{ opened(開いた断片の数), total, done, next(次の断片 | null), acc(次の断片に入れた分), need(あと何分), pct(0〜1・ENDOWから始まる), workMin(数えた作業の合計) }
 * cost 0の断片は作業なしで開く(最初の1件)。
 */
export function progress(days, story) {
  const fr = story ? story.fragments : [];
  let i = 0, acc = 0, workMin = 0;
  const free = () => { while (i < fr.length && fr[i].cost - acc <= 0) { i++; acc = 0; } };
  free();
  for (const day of days || []) {
    let m = day.min;
    workMin += m;
    while (m > 0 && i < fr.length) {
      const need = fr[i].cost - acc;
      if (m >= need) { m -= need; i++; acc = 0; free(); } else { acc += m; m = 0; }
    }
  }
  const next = fr[i] || null;
  return { opened: i, total: fr.length, done: !next, next, acc, need: next ? next.cost - acc : 0, pct: next ? ENDOW + (1 - ENDOW) * (acc / next.cost) : 1, workMin };
}
/** 表示用の解読率(20〜99の整数。開くまで100にはしない) */
export function pctLabel(p) { return p.done ? 100 : Math.min(99, Math.floor(p.pct * 100)); }

const rnd = (seed, i) => { let x = (Math.imul(seed + 1, 0x9E3779B1) ^ Math.imul(i + 1, 0x85EBCA6B)) >>> 0; x ^= x >>> 15; x = Math.imul(x, 0x2C1B3C6D); x ^= x >>> 12; x = Math.imul(x, 0x297A2D39); x ^= x >>> 15; return (x >>> 0) / 4294967296; };
const KEEP = /[\s、。「」『』・:―—\-()()/]/;
/**
 * 伏せ字の先読み: textの先頭limit文字を、解読率pct(0〜1)に応じて一部だけ読める形にする。どの文字が読めるかはseed(断片の番号)で決まり、進むと増えるだけ(減らない)。
 * 戻り値[{ t, hidden }](hiddenのtは文字数ぶんの長さだけを持ち、中身は入れない=画面にも本文は出ない)
 */
export function mask(text, pct, seed, limit = PREVIEW_CHARS) {
  const chars = Array.from(String(text || '')).slice(0, limit);
  const frac = Math.max(0, Math.min(1, pct)) * MAX_REVEAL;
  const out = [];
  chars.forEach((ch, i) => {
    const hidden = !KEEP.test(ch) && rnd(seed, i) >= frac;
    const last = out[out.length - 1];
    const t = hidden ? '　' : ch;
    if (last && last.hidden === hidden) last.t += t; else out.push({ t, hidden });
  });
  return out;
}

/** ホームの1行の文。unread = まだ読んでいない開いた断片の数 */
export function stripText(p, unread) {
  if (unread > 0) return { label: `続き${unread}件`, sub: '読む ›', hot: true };
  if (p.done) return { label: '小説読了', sub: '本を選ぶ ›', hot: false };
  return { label: `小説${pctLabel(p)}%`, sub: `あと${p.need}分`, hot: false };
}
