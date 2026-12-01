// merihari ─ buddy.js: アシスタント(v0.59・F24)。すべて純関数・ルールベース(§2-7)。
// ユーザー要望「アシスタントを成長させる仕組み。実際の機能を育てる方針で。絵や小説の進みも組み込めると良い」。
// 見た目が育つのではなく、言えることが増える: 始めた日(EPOCH)からの作業の合計で段が上がり、ブリーフィングに出る「気づき」が1つずつ増える。
// 世話をしないと弱る・下がる、は作らない(責めない)。気づきの計算には過去の記録をぜんぶ使う(段だけがEPOCHから)。画面はui-buddy.js。
// 隔離: 既存の画面からはFEATURES.BUDDYとui-buddy.jsのbuddyBox(ブリーフィングの中の1節)だけを見る。
import { hm, addDays, weekday, fmtMin, fmtMD, DAY_JA } from './time.js';
import { entryRole } from './store.js';

/** 段を数え始める日 */
export const EPOCH = '2026-11-14';
/** 段: 作業の合計(時間)で開く力。keyはinsightsの種類 */
export const LEVELS = Object.freeze([
  { h: 0, key: 'progress', name: '進みを伝える' },
  { h: 5, key: 'band', name: '得意な時間帯' },
  { h: 15, key: 'week', name: '先週との違い' },
  { h: 30, key: 'weekday', name: '崩れやすい曜日' },
  { h: 60, key: 'run', name: '最長の集中' },
]);
export const LABEL = Object.freeze({ progress: '進み', band: '時間帯', week: '先週比', weekday: '曜日', run: '集中' });

/** 作業の合計(分)→ { level(1〜), unlocked:[key], next:{ name, needMin } | null } */
export function levelOf(workMin) {
  const m = Math.max(0, workMin || 0);
  const open = LEVELS.filter((l) => m >= l.h * 60);
  const next = LEVELS[open.length] || null;
  return { level: open.length, unlocked: open.map((l) => l.key), next: next ? { name: next.name, needMin: next.h * 60 - m } : null };
}

/** 記録を日ごとに: { date: [{ s, e, work, drift }] }(終わった記録だけ・開始順) */
function byDate(entries, settings) {
  const out = {};
  for (const en of Object.values(entries || {})) {
    if (!en || en.deletedAt || en.end == null || typeof en.date !== 'string') continue;
    const s = hm(en.start), e = hm(en.end);
    if (s == null || e == null || !(e > s)) continue;
    const r = entryRole(settings, en);
    (out[en.date] || (out[en.date] = [])).push({ s, e, work: !!r.work, drift: !!r.drift });
  }
  for (const k of Object.keys(out)) out[k].sort((a, b) => a.s - b.s);
  return out;
}
const sum = (segs, role) => (segs || []).reduce((a, x) => a + (x[role] ? x.e - x.s : 0), 0);
const daysBack = (today, from, to) => { const a = []; for (let i = from; i <= to; i++) a.push(addDays(today, -i)); return a; };

/** 時間帯(実効の日の分)。深夜は日付をまたいだ分も含む */
export const BANDS = Object.freeze([
  { from: 300, to: 540, name: '早朝(5〜9時)' },
  { from: 540, to: 720, name: '午前(9〜12時)' },
  { from: 720, to: 900, name: '昼すぎ(12〜15時)' },
  { from: 900, to: 1080, name: '夕方(15〜18時)' },
  { from: 1080, to: 1260, name: '夜(18〜21時)' },
  { from: 1260, to: 1800, name: '深夜(21時〜)' },
]);
/** 得意な時間帯: 直近14日(今日は除く)で作業がいちばん多い帯。合計2時間に満たなければnull。戻り値{ name, min, share } */
export function bestBand(entries, settings, today) {
  const D = byDate(entries, settings);
  const tot = BANDS.map(() => 0);
  for (const d of daysBack(today, 1, 14)) for (const x of D[d] || []) if (x.work) BANDS.forEach((b, i) => { tot[i] += Math.max(0, Math.min(x.e, b.to) - Math.max(x.s, b.from)); });
  const all = tot.reduce((a, b) => a + b, 0);
  if (all < 120) return null;
  const i = tot.indexOf(Math.max(...tot));
  return { name: BANDS[i].name, min: tot[i], share: tot[i] / all };
}

/** 先週との違い: 直近7日(今日は除く)とその前の7日の、作業の1日平均。どちらかに記録が無ければnull。戻り値{ avg, prev, diff } */
export function weekDelta(entries, settings, today) {
  const D = byDate(entries, settings);
  const avg = (days) => { const xs = days.filter((d) => D[d]); return xs.length >= 3 ? Math.round(xs.reduce((a, d) => a + sum(D[d], 'work'), 0) / xs.length) : null; };
  const a = avg(daysBack(today, 1, 7)), b = avg(daysBack(today, 8, 14));
  return a == null || b == null ? null : { avg: a, prev: b, diff: a - b };
}

/** 崩れやすい曜日: 直近28日(今日は除く)で、ダラダラの平均がいちばん長い曜日(記録のある日が2日以上・平均60分以上)。無ければnull。戻り値{ day(0=日), avg, today } */
export function driftWeekday(entries, settings, today) {
  const D = byDate(entries, settings);
  const acc = Array.from({ length: 7 }, () => ({ n: 0, m: 0 }));
  for (const d of daysBack(today, 1, 28)) if (D[d]) { const w = weekday(d); acc[w].n++; acc[w].m += sum(D[d], 'drift'); }
  let best = null;
  acc.forEach((x, day) => { if (x.n >= 2) { const avg = Math.round(x.m / x.n); if (avg >= 60 && (!best || avg > best.avg)) best = { day, avg }; } });
  return best ? { ...best, today: weekday(today) === best.day } : null;
}

/** いちばん長い作業の続き(5分以内の間はつなぐ)。直近30日(今日は除く)の最長と、今日の最長。30分に満たなければnull。戻り値{ best, date, today } */
export function longestRun(entries, settings, today) {
  const D = byDate(entries, settings);
  const longest = (segs) => { let best = 0, s = null, e = null; for (const x of segs || []) { if (!x.work) continue; if (e != null && x.s - e <= 5) e = Math.max(e, x.e); else { s = x.s; e = x.e; } best = Math.max(best, e - s); } return best; };
  let best = 0, date = null;
  for (const d of daysBack(today, 1, 30)) { const m = longest(D[d]); if (m > best) { best = m; date = d; } }
  return best >= 30 ? { best, date, today: longest(D[today]) } : null;
}

/**
 * ブリーフィングに出す気づき(開いた段のぶんだけ・言えるものだけ)。
 * progress = { quest: { need, unread, done } | null, art: { need, next: { label, pieces } | null, allDone } | null }(ui-buddyが解読と絵の進みを渡す・無ければ言わない)
 * 戻り値[{ key, label, text }]
 */
export function insights({ entries, settings, today, workMin, progress = null }) {
  const lv = levelOf(workMin);
  const out = [];
  const add = (key, text) => { if (text && lv.unlocked.includes(key)) out.push({ key, label: LABEL[key], text }); };
  if (progress) {
    const q = progress.quest, a = progress.art, parts = [];
    if (q && !q.done) parts.push(q.unread > 0 ? `小説の続きが${q.unread}件読めます` : `あと${q.need}分の作業で小説の続き`);
    if (a && !a.allDone) parts.push(a.next ? `あと${a.next.pieces}ピースで${a.name || '絵'}の「${a.next.label}」` : `あと${a.need}分で${a.name || '絵'}の次のピース`);
    add('progress', parts.join('・'));
  }
  const b = bestBand(entries, settings, today);
  if (b) add('band', `作業がいちばん進むのは${b.name}。この2週間の${Math.round(b.share * 100)}%(${fmtMin(b.min)})`);
  const w = weekDelta(entries, settings, today);
  if (w) add('week', `この7日の作業は1日${fmtMin(w.avg)}。その前の7日より${w.diff >= 0 ? '+' : '−'}${fmtMin(Math.abs(w.diff))}`);
  const d = driftWeekday(entries, settings, today);
  if (d) add('weekday', d.today ? `今日は${DAY_JA[d.day]}曜。ダラダラが長くなりやすい日(平均${fmtMin(d.avg)})なので、最初の一歩を小さく` : `ダラダラが長くなりやすいのは${DAY_JA[d.day]}曜(平均${fmtMin(d.avg)})`);
  const r = longestRun(entries, settings, today);
  if (r) add('run', `この30日の最長の集中は${fmtMin(r.best)}(${fmtMD(r.date)})${r.today >= 30 ? `。今日は${fmtMin(r.today)}` : ''}`);
  return out;
}

// ================= キャラクター(v0.62・F24-6〜) =================
// ユーザー要望「キャラクター性のあるアシスタント。名前や口調は変えられるように。巨大な図書館・美術館・魔法学校のようなファンタジーの方向で。
// 図録の土地を旅して完成した1枚を絵はがきとして届ける・口調は明るく軽め・旅した土地のスタンプが増える」。
// 設定: 大図書館の見習い司書。あなたの作業時間が書庫の灯りになる。灯りがあるあいだに、書庫から小説の続きを運び、「絵の扉」をくぐって絵や写真の土地へ行き、絵はがきを持ち帰る。
// 台詞は決まった文から状況で選ぶ(ルールベース・§2-7)。責める言い方は入れない。絵は端末に置いた画像(無ければ内蔵のSVG)。

export const DEFAULT_NAME = 'リブ';
export const TONES = Object.freeze(['bright', 'polite', 'cool']);
export const TONE_LABEL = Object.freeze({ bright: '明るく軽め', polite: 'ていねい', cool: 'ぶっきらぼう' });
export const MOODS = Object.freeze(['base', 'happy', 'work', 'worry', 'night']);
export const MOOD_LABEL = Object.freeze({ base: 'ふだん', happy: 'うれしい', work: '作業中', worry: '気にかけている', night: 'おやすみ' });

// ---- 自分で足す性格(v0.67・F24-16): 口調の4つ目以降。台詞はAIに書いてもらい(personaPrompt)、検査してcustom[].setに持つ。無い場面は土台(base)の内蔵の台詞 ----
// v0.77(実機FB「キャラクターの設定を書いていると文字数の上限で切られる」): 上限は端末のAIに渡す文(1,800字)に収めるための意図したものだったが、台詞はほかのAIに頼む形になったので広げた
export const MAX_CUSTOM = 8, CUSTOM_PER = 20, LABEL_MAX = 20, HINT_MAX = 800, PLINE_MIN = 2, PLINE_MAX = 80;
const isCustomId = (t) => typeof t === 'string' && /^c[0-9a-z]{1,10}$/.test(t);
/** 口調のid。sayなどのtoneには、内蔵の口調の文字列か、足した性格({ id, base, set, …}= voiceOfの戻り値)を渡せる */
export const toneId = (tone) => (tone && typeof tone === 'object' ? tone.id : tone);
const baseOf = (tone) => { const t = tone && typeof tone === 'object' ? tone.base : tone; return TONES.includes(t) ? t : 'bright'; };
const ownLines = (tone, key) => (tone && typeof tone === 'object' && tone.set && Array.isArray(tone.set[key]) ? tone.set[key].filter((x) => typeof x === 'string' && x) : []);

/** settings.buddyの正規化: { enabled(既定true), name(12字まで), tone(内蔵の3つか足した性格のid), idle(ホームで声をかける・既定true), lines(覚えた台詞・v0.63), custom(足した性格・v0.67) } */
/**
 * ホームのひとことが替わる間隔(秒・v0.75・ユーザー要望「台詞が切り替わるタイミングをもう少し早く。自分で決められるように」)。
 * 既定は30秒(v0.74までは言い回しが10分ごと)。settings.buddy.rotateは既定と違うときだけ持つ(同期の形を増やさない)
 */
export const ROTATE_CHOICES = Object.freeze([10, 20, 30, 60, 180, 600]);
export const ROTATE_DEFAULT = 30;
export const rotateOf = (b) => (b && ROTATE_CHOICES.includes(b.rotate) ? b.rotate : ROTATE_DEFAULT);
export const rotateLabel = (sec) => (sec < 60 ? `${sec}秒` : `${sec / 60}分`);
export function normalizeBuddy(raw) {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const custom = normalizeCustom(o.custom), ids = custom.map((c) => c.id);
  const toneOk = (t) => TONES.includes(t) || ids.includes(t);
  // v0.68・F24-17: キャラクター(名前・口調 / 性格)を複数。charsが無い古い形は、上のname / toneから1人目(main)を作る
  const chars = normalizeChars(o.chars, toneOk, { id: MAIN_ID, name: cleanName(o.name) || DEFAULT_NAME, tone: toneOk(o.tone) ? o.tone : 'bright' });
  const me = chars.find((c) => c.id === o.cur) || chars[0];
  return {
    enabled: o.enabled !== false, name: me.name, tone: me.tone, idle: o.idle !== false, // name / toneはいま選んでいるキャラクターのもの(読むだけ。直すときはpatchChar)
    lines: normalizeLines(o.lines).filter((x) => toneOk(x.t)), custom, chars, cur: me.id,
    ...(ROTATE_CHOICES.includes(o.rotate) && o.rotate !== ROTATE_DEFAULT ? { rotate: o.rotate } : {}),
  };
}
// ---- キャラクターを複数(v0.68・F24-17・ユーザー要望「キャラクターを複数登録・キャラクターごとに名前や画像、性格を」)----
export const MAX_CHARS = 8, MAIN_ID = 'main', NAME_MAX = 20;
export const SOURCE_MAX = 60, SAMPLE_MAX = 20, SAMPLE_LEN = 100;
/**
 * 似た台詞を見分ける鍵(v0.78・ユーザー要望「台詞をどんどんストックしたい。なるべく重複がないように」): 空白・句読点・記号・長音を外し、
 * 文末の終助詞(よ / ね / な / ぞ / ぜ / わ / さ)を2字まで外す(残りが4字に満たなければ外さない)。鍵が同じ台詞は同じものとして1つだけ持つ
 */
export function dupKey(raw) {
  const t = String(raw == null ? '' : raw).toLowerCase().replace(/[\s　。、．，,.!！?？〜~ー―─…‥・「」『』()（）♪☆★♡]/g, '');
  const u = t.replace(/[よねなぞぜわさ]{1,2}$/, '');
  return u.length >= 4 ? u : t;
}
/**
 * 台詞を囲むかぎかっこ・引用符を外す(v0.77.1・実機FB「習慣の台詞で{習慣}」まだ…のように頭の「だけが無い」)。
 * これまでは行の頭の「と行の末尾の」を別々に削っていたので、「{name}」がまだだよ。のように差し込みを囲む「が頭に来る台詞で「だけが消えていた。
 * 外すのは、行の頭のかっこが末尾のかっこと対になっているとき(= 行ぜんたいを囲んでいるとき)だけ
 */
const QUOTE_PAIRS = Object.freeze({ '「': '」', '『': '』', '"': '"', "'": "'", '`': '`', '“': '”' });
export function unquote(raw) {
  let t = String(raw == null ? '' : raw).trim();
  for (;;) {
    const o = t[0], c = QUOTE_PAIRS[o];
    if (!c || t.length < 2 || t[t.length - 1] !== c) break;
    const inner = t.slice(1, -1);
    if (o === c) { if (inner.includes(o)) break; } // " ' `は中に同じ印があれば囲みとは見ない
    else { let depth = 0, wraps = true; for (let i = 0; i < t.length; i++) { if (t[i] === o) depth++; else if (t[i] === c && --depth === 0 && i < t.length - 1) { wraps = false; break; } } if (!wraps || depth !== 0) break; } // 頭の「が末尾の」と対のときだけ(「A」は「B」は囲みではない)
    t = inner.trim();
  }
  return t;
}
/** v0.77.0までに覚えた壊れた台詞を直す: 頭が{差し込み}」で「が1つ足りなければ頭に足す・末尾が「{差し込み}で」が1つ足りなければ末尾に足す(『』も同じ) */
export function fixQuotes(raw) {
  let s = String(raw == null ? '' : raw);
  for (const [o, c] of [['「', '」'], ['『', '』']]) {
    const no = s.split(o).length - 1, nc = s.split(c).length - 1;
    if (nc === no + 1 && new RegExp(`^\\{\\w+\\}${c}`).test(s)) s = o + s;
    else if (no === nc + 1 && new RegExp(`${o}\\{\\w+\\}$`).test(s)) s += c;
  }
  return s;
}
/** 台詞の例を整える: 文字列(1行に1つ)か配列 → 空でない行をSAMPLE_MAX個まで・1つSAMPLE_LEN字まで・頭の記号とかぎかっこは外す・重複は1つ */
export function cleanSamples(raw) {
  const rows = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/\r?\n/) : [];
  const out = [];
  for (const r of rows) {
    if (typeof r !== 'string') continue;
    const s = unquote(r.replace(/\s+/g, ' ').trim().replace(/^[・\-*●◯○\d.)、]+\s*/, '')).slice(0, SAMPLE_LEN);
    if (s && !out.includes(s)) out.push(s);
    if (out.length >= SAMPLE_MAX) break;
  }
  return out;
}
export const DEFAULT_TITLE = '見習い司書', DEFAULT_WORLD = '大図書館。あなたの作業時間が書庫の灯りになる', TITLE_MAX = 40, WORLD_MAX = 400;
/** 選んでいるキャラクターの肩書きと世界: { title, world, custom(どちらかを自分で決めている) } */
export function roleOf(b) {
  const c = b && Array.isArray(b.chars) ? b.chars.find((x) => x.id === b.cur) : null;
  const source = (c && c.source) || '', samples = (c && Array.isArray(c.samples) ? c.samples : []);
  const title = (c && c.title) || (source ? '' : DEFAULT_TITLE), world = (c && c.world) || ''; // 作品のキャラクターは肩書きを決めなければ肩書きなし(見習い司書にしない)
  return { title, world, source, samples, custom: title !== DEFAULT_TITLE || !!world || !!source || samples.length > 0 };
}
const customRole = (role) => !!(role && typeof role === 'object' && (role.world || role.source || (Array.isArray(role.samples) && role.samples.length) || (role.title && role.title !== DEFAULT_TITLE)));
/** 頼む文に入れるキャラクターの行(作品の名前・肩書き・舞台)と、台詞の例の段 */
const whoLine = (role, name) => `${role.source ? `作品「${role.source}」の` : ''}${role.title ? `${role.title}` : ''}「${name}」`;
const sampleBlock = (role) => (role && Array.isArray(role.samples) && role.samples.length ? ['', 'このキャラクターの台詞の例(口調の手本):', ...role.samples.map((s) => `・${s}`)] : []);
const sampleRule = (role) => (role && Array.isArray(role.samples) && role.samples.length ? ['・上の「台詞の例」の一人称・語尾・口ぐせ・言葉の選び方をそのまま活かす。例の文を写すのではなく、場面に合わせて新しく書く。'] : []);
const sourceRule = (role) => (role && role.source ? [`・作品「${role.source}」の世界観と、その中でのこのキャラクターの性格・立場・ほかの人物との関係を踏まえる。作品に出てくる物や場所の言葉を自然に使ってよい。`] : []);
/**
 * v0.73(実機FB「世界観を変えても図書館の扉などが残る」): 世界を変えたキャラクターには大図書館の言葉を出さない。
 * - LIBRARY_RE: 内蔵の台詞から大図書館の言葉が入った文を見分ける(sayが世界を変えたキャラクターではその文を選ばない)
 * - libraryWords(role): 頼む文で「入れない」と伝える言葉(その世界や肩書きに自分で書いてある言葉は除く)
 * - offWorld(text, role): AIの返事の1行にその言葉が残っているか(覚える前に外す)
 */
export const LIBRARY_RE = /書庫|図書館|司書|灯り|棚|しおり|扉|頁|ページ|蔵書|書架|閲覧/;
const LIBRARY_WORDS = Object.freeze(['図書館', '書庫', '司書', '本棚', 'しおり', '灯り', '絵の扉']);
export function libraryWords(role) {
  const own = `${(role && role.title) || ''} ${(role && role.world) || ''} ${(role && role.source) || ''} ${(role && Array.isArray(role.samples) ? role.samples.join(' ') : '')}`;
  return LIBRARY_WORDS.filter((w) => !own.includes(w));
}
export function offWorld(text, role) {
  if (!customRole(role)) return false;
  const s = String(text || '');
  return libraryWords(role).filter((w) => w !== '灯り' && w !== 'しおり' && w !== '本棚').some((w) => s.includes(w));
}
const worldRule = (role) => `・舞台と肩書きに合う言葉を使う。この舞台は図書館ではないので、${libraryWords(role).map((w) => `「${w}」`).join('')}のような図書館にまつわる言葉はどの台詞にも入れない(小説の続き・絵はがき・図録・ピースはアプリの機能の名前なのでそのまま使う)。`;

// ---- 絵の切り抜き(v0.69・F24-19): どの部分を丸い顔にするか(位置・大きさ・角度)----
const clampN = (v, lo, hi, d) => (Number.isFinite(+v) ? Math.min(hi, Math.max(lo, +v)) : d);
export const CROP_ZOOM_MAX = 5;
/** 切り抜きの状態を整える: { zoom(1 = 短い辺がちょうど収まる〜5), rot(度・-180〜180), x, y(中心からのずれ。枠の一辺を1とした割合・-2〜2) } */
export function normalizeCrop(st) {
  const o = st && typeof st === 'object' ? st : {};
  return { zoom: clampN(o.zoom, 1, CROP_ZOOM_MAX, 1), rot: clampN(o.rot, -180, 180, 0), x: clampN(o.x, -2, 2, 0), y: clampN(o.y, -2, 2, 0) };
}
/** 画像(w × h)を一辺sizeの枠に置く変換: { k(拡大率), rad(回転), dx, dy(画像の中心を置く位置) }。同じ状態なら枠の大きさが違っても同じ絵になる */
export function cropTransform(w, h, size, st) {
  const c = normalizeCrop(st);
  return { k: (size / Math.max(1, Math.min(w, h))) * c.zoom, rad: (c.rot * Math.PI) / 180, dx: size / 2 + c.x * size, dy: size / 2 + c.y * size };
}
const isCharId = (t) => t === MAIN_ID || (typeof t === 'string' && /^k[0-9a-z]{1,10}$/.test(t));
const cleanName = (x) => (typeof x === 'string' ? x.trim().slice(0, NAME_MAX) : '');
/** キャラクターの一覧を整える: [{ id, name(12字まで), tone(内蔵の口調か足した性格のid) }](MAX_CHARS人まで・1人も無ければfallback) */
export function normalizeChars(raw, toneOk, fallback) {
  const out = [];
  for (const x of Array.isArray(raw) ? raw : []) {
    if (!x || typeof x !== 'object' || !isCharId(x.id) || out.some((c) => c.id === x.id)) continue;
    const c = { id: x.id, name: cleanName(x.name) || DEFAULT_NAME, tone: toneOk(x.tone) ? x.tone : 'bright' };
    // v0.69・F24-18: 肩書きと世界(決めたときだけ持つ。無ければ見習い司書・大図書館)
    const title = typeof x.title === 'string' ? x.title.replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX) : '';
    const world = typeof x.world === 'string' ? x.world.replace(/\s+/g, ' ').trim().slice(0, WORLD_MAX) : '';
    if (title && title !== DEFAULT_TITLE) c.title = title;
    if (world) c.world = world;
    // v0.75(ユーザー要望「既存のキャラクターを登録するとき、そのアニメやゲームの世界観と台詞の例をプロンプトに組み込みやすく」): 作品の名前と台詞の例(決めたときだけ持つ)
    const source = typeof x.source === 'string' ? x.source.replace(/\s+/g, ' ').trim().slice(0, SOURCE_MAX) : '';
    const samples = cleanSamples(x.samples);
    if (source) c.source = source;
    if (samples.length) c.samples = samples;
    out.push(c);
    if (out.length >= MAX_CHARS) break;
  }
  return out.length ? out : [fallback];
}
/** キャラクターを直す(patch = { name, tone }の一部) */
export function patchChar(b, id, patch = {}) {
  const cur = normalizeBuddy(b);
  return normalizeBuddy({ ...cur, chars: cur.chars.map((c) => (c.id !== id ? c : { ...c, ...patch, id })) });
}
/** キャラクターを足して、そのキャラクターに替える。MAX_CHARS人を超える・名前が空・idが不正ならnull */
export function addChar(b, id, name) {
  const cur = normalizeBuddy(b);
  if (cur.chars.length >= MAX_CHARS || !isCharId(id) || cur.chars.some((c) => c.id === id) || !cleanName(name)) return null;
  return normalizeBuddy({ ...cur, chars: [...cur.chars, { id, name, tone: 'bright' }], cur: id });
}
/** キャラクターを替える */
export function selectChar(b, id) { const cur = normalizeBuddy(b); return cur.chars.some((c) => c.id === id) ? normalizeBuddy({ ...cur, cur: id }) : cur; }
/** キャラクターを消す(最後の1人は消せない。選んでいたキャラクターなら先頭に替わる) */
export function removeChar(b, id) {
  const cur = normalizeBuddy(b);
  if (cur.chars.length <= 1) return cur;
  return normalizeBuddy({ ...cur, chars: cur.chars.filter((c) => c.id !== id) });
}
/**
 * 話すの控え(v0.80・実機FB「キャラクターを替えても会話が替わらず、2つの口調が混ざる」): キャラクターごとに持つ。
 * loc(local.buddy・端末ごと)をその場で直して、そのキャラクターの{ chat: いまの会話, old: しまった会話}を返す。
 * 前の版のloc.chat / loc.old(キャラクターを分けていない控え)は、最初に開いたキャラクターへ移す
 */
export function chatBox(loc, charId) {
  if (!loc.chats || typeof loc.chats !== 'object' || Array.isArray(loc.chats)) loc.chats = {};
  let box = loc.chats[charId];
  if (!box || typeof box !== 'object' || Array.isArray(box)) box = loc.chats[charId] = { chat: [], old: [] };
  if (!Array.isArray(box.chat)) box.chat = [];
  if (!Array.isArray(box.old)) box.old = [];
  if ('chat' in loc || 'old' in loc) {
    const c = Array.isArray(loc.chat) ? loc.chat : [], o = Array.isArray(loc.old) ? loc.old : [];
    if (c.length) { if (box.chat.length) box.old.unshift({ at: c[0].at, msgs: c }); else box.chat = c; }
    box.old.push(...o);
    delete loc.chat; delete loc.old;
  }
  return box;
}
/** いまの口調をsayに渡す形で: 内蔵なら文字列、足した性格ならその性格({ id, label, hint, base, set }) */
export function voiceOf(b) {
  const c = b && Array.isArray(b.custom) ? b.custom.find((x) => x.id === b.tone) : null;
  const t = c || (b && TONES.includes(b.tone) ? b.tone : 'bright');
  if (!roleOf(b).custom) return t;
  // v0.73: 肩書きか世界を決めたキャラクターはneutralの印つきで返す(sayが大図書館の言葉の入った内蔵の台詞を選ばない)。内蔵の口調は{ builtin }の形に包む
  return c ? { ...c, neutral: true } : { id: t, base: t, set: {}, builtin: true, neutral: true };
}
/** 口調の名前(チップ・一覧) */
export function toneLabel(b, id) { const c = b && Array.isArray(b.custom) ? b.custom.find((x) => x.id === id) : null; return c ? c.label : TONE_LABEL[id] || ''; }

const LINES = Object.freeze({
  hello_morning: { bright: ['おはよう! 書庫の灯り、つけておいたよ。', 'おはよう! きのうの記録をまとめておいたよ。', 'おはよう。朝の書庫は紙のいい匂いがするよ。'], polite: ['おはようございます。昨日の記録をまとめておきました。', 'おはようございます。書庫の窓を開けておきました。'], cool: ['おはよう。昨日のぶんはまとめてある。', '朝だ。昨日の記録を置いておく。'] },
  hello_noon: { bright: ['おつかれさま! 午前のぶんを見てみよう。', 'お昼だね。午前の灯り、ちゃんと数えておいたよ。'], polite: ['お疲れさまです。午前の記録をまとめました。', 'お昼になりました。午前のぶんをお持ちします。'], cool: ['昼だ。午前のぶんを置いておく。', '午前の記録だ。見ておけ。'] },
  hello_bed: { bright: ['今日もおつかれさま! 寝る前に、今日1日をまとめたよ。', 'そろそろおやすみの時間だね。今日のぶん、まとめておいたよ。'], polite: ['今日もお疲れさまでした。お休みの前に、1日の記録をまとめました。', 'そろそろお休みの時間です。今日1日のぶんをお持ちします。'], cool: ['寝る前だ。今日1日のぶんをまとめた。', '今日のぶんだ。見たら寝ろ。'] },
  work_done: { bright: ['{min}分、おつかれさま! ひと息入れよう。', 'おつかれさま! {min}分もがんばったね。', '{min}分やりきったね。えらい!'], polite: ['{min}分の作業、お疲れさまでした。少し休みましょう。', 'お疲れさまでした。{min}分、よく続きましたね。'], cool: ['{min}分か。よくやった。少し休め。', '{min}分。上出来だ。'] },
  habit_left: { bright: ['「{name}」がまだみたい。ちょっとだけ、やっておく?', 'そういえば「{name}」、今日はまだだよ。少しでもやれば続くよ!'], polite: ['「{name}」がまだのようです。少しだけでも、いかがですか。', '「{name}」が今日はまだです。短い時間でも続きになります。'], cool: ['「{name}」がまだだ。少しでいい、やっておけ。', '「{name}」が残っている。短くていい。'] },
  vocab_quota: { bright: ['今日の英単語はあと{n}問。{min}分くらいで終わるよ!', '英単語の今日のぶんは、あと{n}問だよ。{min}分だけ、やっちゃおう。'], polite: ['今日の英単語はあと{n}問です。{min}分ほどで終わります。', '英単語の今日のぶんが、あと{n}問残っています。{min}分ほど、いかがですか。'], cool: ['今日の英単語はあと{n}問だ。{min}分で終わる。', '英単語があと{n}問。{min}分だ、片づけろ。'] },
  month_ask: { bright: ['新しい月だね。今月つづけることを、1つだけ決めてみない?', '今月の習慣を1つ決めよう! 5分でできるくらい小さいのがおすすめだよ。'], polite: ['新しい月です。今月つづけることを、1つだけ決めてみませんか。', '今月の習慣を1つ決めましょう。5分でできる小ささが続くこつです。'], cool: ['月が替わった。今月つづけることを1つ決めろ。', '今月の習慣を1つ。5分で済む小ささでいい。'] },
  month_last: { bright: ['先月は「{name}」を{n}日やったね。今月は何をつづける?', '「{name}」は先月{n}日だったよ。今月の1つも決めよう!'], polite: ['先月は「{name}」を{n}日なさいました。今月は何を続けますか。', '「{name}」は先月{n}日でした。今月の1つも決めましょう。'], cool: ['先月は「{name}」を{n}日だ。今月は何にする。', '「{name}」は先月{n}日。今月の1つを決めろ。'] },
  month_done: { bright: ['「{name}」、今月{n}日目だよ。今日もできたね!', '今日の「{name}」も済んだね。今月はこれで{n}日、いい調子!'], polite: ['「{name}」は今月{n}日目です。今日もお見事です。', '今日の「{name}」が済みました。今月はこれで{n}日です。'], cool: ['「{name}」、今月{n}日目だ。その調子だ。', '今日の「{name}」も済んだ。今月{n}日。上出来だ。'] },
  habit_back: { bright: ['「{name}」はきのうひと休みだったね。今日からまた1日目、いこう!', '「{name}」、今日からまた1日目だよ。ゆっくりでいいからね。'], polite: ['「{name}」は昨日お休みでしたね。今日からまた1日目です。'], cool: ['「{name}」は昨日休んだな。今日からまた1日目だ。'] },
  // v0.83・F26: 睡眠(昨夜が短い / 7日の平均が足りない / 寝る時刻が遅くなっている / 足りている / そろそろ寝る時刻)。{time}は今夜寝る時刻の目安
  sleep_short: { bright: ['昨夜は{last}だったね。今夜は{time}までに寝よう?', '{last}しか眠れてないよ。今日は早めに、{time}までにはおふとんへ!'], polite: ['昨夜は{last}でした。今夜は{time}までにお休みになりませんか。', '{last}の睡眠でした。今夜は{time}を目安にお休みください。'], cool: ['昨夜は{last}だ。今夜は{time}までに寝ろ。', '{last}では足りない。{time}には寝ろ。'] },
  sleep_debt: { bright: ['この7日の平均は{avg}。ちょっと足りてないみたい。今夜は{time}までに寝よう。', '眠りが平均{avg}で少なめだよ。今夜は{time}を目指そう!'], polite: ['この7日の平均は{avg}で、少し不足しています。今夜は{time}までにお休みください。', '睡眠の平均が{avg}です。今夜は{time}を目安にいかがでしょう。'], cool: ['7日の平均は{avg}。足りていない。今夜は{time}までに寝ろ。', '平均{avg}だ。{time}には寝ろ。'] },
  sleep_late: { bright: ['寝る時刻が少しずつ遅くなってるよ。今夜は{time}を目指してみよう。', 'このところ夜ふかし気味かも。今夜は{time}までに、ね。'], polite: ['お休みの時刻が少しずつ遅くなっています。今夜は{time}を目安にいかがでしょう。', 'このところ夜ふかし気味のようです。今夜は{time}までに。'], cool: ['寝る時刻が遅くなっている。今夜は{time}だ。', '夜ふかしが続いている。{time}には寝ろ。'] },
  sleep_good: { bright: ['この7日の平均は{avg}。よく眠れてるね! 今夜も{time}ごろに。', '眠りは平均{avg}。いい調子だよ。今夜も{time}ごろにおやすみしよう。'], polite: ['この7日の平均は{avg}です。よく眠れていますね。今夜も{time}ごろに。', '睡眠は平均{avg}。よい調子です。今夜も{time}ごろにお休みください。'], cool: ['7日の平均は{avg}。足りている。今夜も{time}ごろだ。', '平均{avg}。その調子だ。{time}ごろに寝ろ。'] },
  sleep_soon: { bright: ['そろそろ寝る時刻({time})だよ。きりのいい所でおしまいにしよう。', '{time}が近いよ。続きは明日の自分にまかせよう!'], polite: ['そろそろお休みの時刻({time})です。きりのよい所で終えましょう。', '{time}が近づいています。続きは明日にいたしましょう。'], cool: ['そろそろ{time}だ。切り上げろ。', '{time}が近い。続きは明日だ。'] },
  // v0.102・F30-12: ステータスのLvが上がった知らせ(上がった次の日のホームで)。{lv}は新しいLv・{dev}は残った発展アビリティの名前
  rpg_lvup: { bright: ['Lv {lv}に上がったよ! 発展アビリティ「{dev}」も手に入ったね。', 'おめでとう、今日からLv {lv}だよ! 積み重ねが形になったね。', 'ランクアップ! Lv {lv}だよ。「{dev}」がステータスに残ってるから、見てみて。'], polite: ['Lv {lv}に上がりました。発展アビリティ「{dev}」も加わっています。', 'おめでとうございます。今日からLv {lv}です。積み重ねの成果ですね。', 'ランクアップです。Lv {lv}になりました。「{dev}」がステータスに残っています。'], cool: ['Lv {lv}だ。「{dev}」も付いた。よくやった。', 'ランクアップだ。Lv {lv}。積み上げた分だけ上がる。', 'Lv {lv}に上がった。「{dev}」を確かめておけ。'] },
  // v0.85・F27: 英単語(復習がたまっている / 夕方になっても今日はまだ / 1回分が終わった)。{n}は語の数 / 問題の数、{ok}は正解の数
  vocab_due: { bright: ['英単語の復習が{n}語たまってるよ。いっしょにやろう?', '{n}語、そろそろ思い出すころだよ。少しだけ英単語、どう?', '復習の語が{n}語待ってるよ。いまならまだ思い出せるはず!', '英単語、{n}語が忘れかけのいいタイミング。さっと見ておこう?', '{n}語ぶんの復習、5分あれば進むよ。やってみる?', '棚に{n}語、復習の札が付いてるよ。のぞいてみない?'], polite: ['英単語の復習が{n}語あります。ご一緒にいかがですか。', '{n}語が復習の時期です。少しだけ英単語をいかがでしょう。', '復習の語が{n}語たまっています。いまが思い出しやすい頃合いです。', '{n}語ほど、忘れる手前の良い時期を迎えています。', '英単語の復習{n}語、数分で進められます。', '{n}語の復習をご用意しています。お手すきのときにどうぞ。'], cool: ['英単語の復習が{n}語ある。やるぞ。', '{n}語、思い出す時期だ。少しでいい。', '復習が{n}語たまっている。いまが効く。', '{n}語だ。忘れる前に片づけろ。', '英単語{n}語。数分で済む。', '{n}語待たせている。行くぞ。'] },
  vocab_yet: { bright: ['今日の英単語はまだだね。{n}問だけ、いっしょにやってみよう?', '英単語、今日はまだだよ。{n}問ならすぐ終わるよ!', '今日ぶんの英単語、{n}問だけどう? 寝る前でも間に合うよ。', '英単語{n}問、いまやっちゃえばあとが楽だよ。', 'ねえ、{n}問だけ英単語やらない? 続いてる日数、のばしたいな。', '今日はまだ英単語を開いてないね。{n}問、軽くいこう。'], polite: ['今日の英単語がまだのようです。{n}問だけ、ご一緒にいかがですか。', '英単語は今日はまだです。{n}問ならすぐに終わります。', '本日ぶんの英単語{n}問、いまからでも十分間に合います。', '{n}問だけ、英単語をいかがでしょう。続けた日数がのびます。', '英単語がまだのようです。{n}問、軽く済ませておきませんか。', '{n}問の英単語をご用意しています。数分で終わります。'], cool: ['今日の英単語がまだだ。{n}問だけやれ。', '英単語、{n}問だ。すぐ終わる。', '{n}問。今日のうちに済ませろ。', '英単語がまだだ。{n}問、いまやれば楽だ。', '{n}問だけだ。続きを切らすな。', '英単語{n}問。数分だ。'] },
  vocab_done: { bright: ['{n}問おつかれさま! {ok}問正解だったよ。', '{n}問やりきったね。{ok}問正解! まちがえた語は、またあとで出すね。', '{n}問おしまい! {ok}問正解。ちゃんと積み上がってるよ。', '{n}問のうち{ok}問正解! 今日の分、しっかり残ったね。', 'おつかれさま。{n}問解いて{ok}問正解。いい時間だったね。', '{n}問完走! 正解は{ok}問。続けてるのがいちばんえらいよ。', '{n}問終わり。{ok}問正解だよ。次に会うとき、また思い出そうね。'], polite: ['{n}問、お疲れさまでした。{ok}問正解です。', '{n}問を終えました。正解は{ok}問です。まちがえた語は、またあとでお出しします。', '{n}問のうち{ok}問正解でした。着実に進んでいます。', 'お疲れさまでした。{n}問解いて、{ok}問正解です。', '{n}問、最後までお見事でした。正解は{ok}問です。', '{n}問が済みました。{ok}問正解です。続けることが何よりの力になります。', '本日の{n}問、正解は{ok}問でした。また次の機会に確かめましょう。'], cool: ['{n}問終わりだ。{ok}問正解。', '{n}問中{ok}問正解だ。まちがえた語はまた出す。', '{n}問済んだ。正解{ok}問。悪くない。', '{n}問のうち{ok}問。積んだ分は残る。', '終わりだ。{n}問で{ok}問正解。', '{n}問完了。{ok}問正解だ。続けろ。', '{n}問、正解{ok}問。次でまた確かめる。'] },
  // v0.90(実機FB「英単語に取り組んでいる間、定期的に声かけがあるとうれしい」): 始めるとき / 続けて正解({n} = 続いた数)/ まちがえたとき / 半分まで来た({n} = 残り)/ 合間のひとこと
  vocab_start: { bright: ['{n}問、いっしょにやってみよう!', 'よし、英単語{n}問。肩の力を抜いていこう。', '{n}問だけだよ。わからなくても気にしないでね。', '英単語{n}問、はじめるよ。最初の1問だけ集中しよう。', '{n}問、さくっといこう! 迷ったら直感でね。', 'じゃあ{n}問。知らない語に会えたらラッキーだよ。', '{n}問、スタート! となりで見てるね。', '今回は{n}問。声に出しながらやると残りやすいよ。'], polite: ['{n}問、ご一緒します。', '英単語を{n}問。落ち着いてまいりましょう。', '{n}問です。迷ったら直感でかまいません。', '{n}問、始めましょう。まずは最初の1問から。', '英単語{n}問です。知らない語は、覚える好機です。', '{n}問、どうぞご自分のペースで。', 'それでは{n}問。そばで見守っております。', '{n}問です。声に出すと、より残ります。'], cool: ['{n}問だ。始めるぞ。', '英単語{n}問。気負うな。', '{n}問。迷ったら直感で選べ。', '{n}問だ。最初の1問に集中しろ。', '{n}問。知らない語は拾いものだ。', '{n}問、行くぞ。', '{n}問だ。自分のペースでいい。', '{n}問。声に出せ。'] },
  vocab_combo: { bright: ['{n}問つづけて正解! いい調子。', 'すごい、{n}連続だよ!', '{n}問連続で正解。のってきたね!', '{n}連続! 頭があったまってきたね。', 'わ、{n}問つづけて! この流れ、だいじにしよう。', '{n}連続だよ。ちゃんと身についてる証拠だね。', '{n}問ノーミス! 見てて気持ちいいな。', 'これで{n}連続。いますごく集中できてるよ。'], polite: ['{n}問続けて正解です。よい調子ですね。', '{n}問連続の正解です。お見事です。', 'これで{n}問続けて正解です。', '{n}問連続です。しっかり身についています。', '{n}問続けての正解、すばらしい集中です。', '{n}連続です。この流れを大切にまいりましょう。', '{n}問、ひとつも落とさずに来ています。', '{n}問連続。積み重ねが表れています。'], cool: ['{n}連続だ。悪くない。', '{n}問続けて正解。その調子だ。', '{n}連続。集中できているな。', '{n}連続。身についている。', '{n}問落としていない。いい流れだ。', '{n}連続だ。続けろ。', '{n}問続けて正解。見事だ。', '{n}連続。その集中を保て。'] },
  vocab_miss: { bright: ['おしい! いま覚えれば大丈夫。', 'まちがえた語ほど、あとでよく覚えてるんだよ。', 'だいじょうぶ。この語はまたあとで出すね。', 'ここで出会えてよかったね。次は思い出せるよ。', 'うん、これはまぎらわしいよね。意味をもう一度見ておこう。', 'いまのは覚えどき。声に出して1回読んでみて。', '気にしない気にしない。まちがいは伸びしろだよ。', 'この語、覚え方メモを書いておくと次は強いよ。', 'だいじょうぶ、わたしもこれは迷うな。', 'ひとつ弱い所が見つかったね。それが今日の収穫だよ。'], polite: ['惜しいです。いま確かめれば大丈夫です。', 'まちがえた語ほど、記憶に残ります。', 'ご心配なく。この語はまた後ほどお出しします。', 'ここで出会えたのは幸いです。次は思い出せます。', 'まぎらわしい語ですね。意味をもう一度ご覧ください。', 'いまが覚える好機です。一度声に出してみましょう。', 'お気になさらず。まちがいは伸びる所です。', '覚え方メモを残しておくと、次に役立ちます。', '弱い所がひとつ見つかりました。それが本日の収穫です。'], cool: ['気にするな。いま覚えればいい。', 'まちがえた語のほうが残る。', 'また出す。次で取れ。', 'ここで当たってよかった。', 'まぎらわしい語だ。意味を見直せ。', 'いまが覚えどきだ。声に出せ。', 'まちがいは伸びしろだ。', 'メモを残しておけ。次に効く。', '弱い所が分かった。収穫だ。'] },
  vocab_mid: { bright: ['半分まで来たよ! あと{n}問。', 'おりかえし! のこり{n}問、この調子で。', 'あと{n}問。ここまでいいペースだよ。', 'もう半分! のこり{n}問、あっというまだよ。', 'ここで折り返し。あと{n}問、いっしょにいこう。', 'のこり{n}問。ゴールが見えてきたね。', '半分おつかれさま。あと{n}問だけ!'], polite: ['半分まで来ました。あと{n}問です。', '折り返しです。残り{n}問、この調子でまいりましょう。', '残り{n}問です。ここまで良いペースです。', '半分を過ぎました。あと{n}問、ご一緒します。', 'あと{n}問で終わりです。終わりが見えてきました。', '折り返しました。残りは{n}問です。'], cool: ['半分だ。あと{n}問。', '折り返した。残り{n}問だ。', '残り{n}問。ペースはいい。', 'あと{n}問だ。終わりが見えた。', '半分過ぎた。{n}問残っている。', '残り{n}問。そのまま行け。'] },
  vocab_cheer: { bright: ['いいペースだね。その調子!', 'ひとつずつ、ちゃんと積み上がってるよ。', '声に出して読むと、もっと残るよ。', 'あせらなくていいよ。じっくりいこう。', 'いま覚えた語、きっとどこかで役に立つよ。', '迷った語は、あとで単語帳で見返せるからね。', 'うんうん、いい感じ。となりで見てるよ。', '知ってる語がふえると、読むのが楽しくなるね。', '肩、上がってない? 深呼吸して次へいこう。', 'この1問1問が、未来の自分への贈りものだよ。', '似てる語は、ちがいをひとことメモすると強いよ。', 'ここまで続けてるの、ほんとにえらいと思う。'], polite: ['よいペースです。その調子で。', 'ひとつずつ、着実に積み上がっています。', '声に出して読むと、より残ります。', '急がなくてかまいません。じっくりまいりましょう。', 'いま覚えた語は、きっとどこかで役に立ちます。', '迷った語は、後ほど単語帳で見返せます。', '良い調子です。そばで見守っております。', '知っている語が増えると、読むことが楽しくなります。', '肩の力を抜いて、ひと呼吸おいてから次へどうぞ。', '似た語は、ちがいをひとこと書き留めると効果的です。', 'ここまで続けていらっしゃること、立派です。'], cool: ['いいペースだ。続けろ。', '積み上がっている。そのままでいい。', '声に出せ。そのほうが残る。', '急ぐな。じっくりでいい。', 'いま覚えた語はどこかで効く。', '迷った語はあとで単語帳で見ろ。', '悪くない。見ているぞ。', '語が増えれば読むのが楽になる。', '肩の力を抜け。ひと呼吸おけ。', '似た語はちがいを書いておけ。', 'ここまで続けている。それで十分だ。'] },
  // v0.90(実機FB「飲み物のアシスタントの台詞が拡充されていない」): これまでui-drinks / drinks.ASKに口調ごと1つずつ直書きだった文を場面に(足した性格の口調でも話す・言い回しが替わる)。{when} = 今日 / 今夜・{kind} = 種類の名前・{name} = 味の軸の名前
  drink_rec: { bright: ['{when}の{kind}は、これなんてどう?', '{when}はこの{kind}が合いそうだよ。', '{kind}なら、{when}はこれをおすすめしたいな。', '好みから選んでみたよ。{when}の{kind}にどうかな。'], polite: ['{when}の{kind}は、こちらはいかがでしょう。', '{when}は、この{kind}がお好みに合いそうです。', 'お好みから選びました。{when}の{kind}にいかがですか。'], cool: ['{when}の{kind}はこれだ。', '{when}はこの{kind}にしておけ。', '好みから選んだ。{when}の{kind}だ。'] },
  drink_pref: { bright: ['{kind}は、どんな味が好き? わかる所だけでいいよ。', '{kind}の好み、教えてほしいな。ざっくりで大丈夫!', 'ふだんどんな{kind}を選んでる? わかる所だけ教えて。'], polite: ['{kind}は、どのような味がお好みですか。わかる所だけでかまいません。', '{kind}のお好みをお聞かせください。おおよそで結構です。'], cool: ['{kind}の好みを教えろ。わかる所だけでいい。', '{kind}はどんな味がいい。ざっくりでいい。'] },
  drink_what: { bright: ['なにを飲んだの? 名前を教えて!', '今日の一杯はなあに? 名前から聞かせて。', 'お、なにか飲んだんだね。なんていうの?'], polite: ['何をお飲みになりましたか。名前をお聞かせください。', '本日の一杯は何でしょう。名前からうかがいます。'], cool: ['何を飲んだ。名前を。', '一杯の名前を言え。'] },
  drink_look: { bright: ['味を見る前に、どんな飲み物かちょっと調べてみる?(とばしてもいいよ)', '先に産地や造りを調べておく? あとでも大丈夫だよ。'], polite: ['味を見る前に、どんな飲み物か調べておきますか。(とばしてもかまいません)', '先に産地や造りをお調べしますか。後ほどでも結構です。'], cool: ['先に素性を調べるか。とばしてもいい。', '産地と造りを先に見るか。あとでもいい。'] },
  drink_axis: { bright: ['{name}はどうだった?', '{name}はどのくらい感じた?', 'じゃあ、{name}は?'], polite: ['{name}はいかがでしたか。', '{name}はどの程度感じましたか。', '続いて、{name}はいかがでしょう。'], cool: ['{name}はどうだ。', '{name}はどの程度だ。', '次。{name}は。'] },
  drink_overall: { bright: ['ぜんぶひっくるめて、どうだった?', 'さいごに、ひとことで言うとどうだった?', 'また飲みたい? 全体の感じを教えて。'], polite: ['全体としてはいかがでしたか。', '最後に、全体の印象をお聞かせください。'], cool: ['全体ではどうだ。', '最後だ。全体の評価を。'] },
  // v0.90(実機FB「次はこれの青い文は無くし、このようなコメントはアシスタントに集約」): 次の作業についていま言えること(next.suggestのhint)を引いて伝える
  next_hint: { bright: ['次のことでひとつ。「{text}」', 'ちょっと耳より。「{text}」', 'メモを見つけたよ。「{text}」'], polite: ['ひとつお知らせです。「{text}」', '次の作業について。「{text}」'], cool: ['ひとつ言っておく。「{text}」', '覚えておけ。「{text}」'] },
  habit_done: { bright: ['今日の習慣、ぜんぶ済んでるよ。さすが!', '習慣はぜんぶおしまい。今日も続いたね!'], polite: ['今日の習慣はすべて済んでいます。お見事です。'], cool: ['習慣はぜんぶ済んだ。上出来だ。'] },
  hello_evening: { bright: ['こんばんは! 今日もあと少しだね。', 'こんばんは。午後の灯りも、ちゃんと届いてたよ。'], polite: ['こんばんは。午後の記録をまとめました。', 'お疲れさまでした。午後のぶんをお持ちします。'], cool: ['夜だ。午後のぶんをまとめた。', '午後の記録だ。'] },
  hello: {
    bright: ['やあ! 書庫で待ってたよ。', '今日はどの扉をくぐろうか。', 'おかえり! 灯りの準備はできてるよ。', '書庫は今日も静かだよ。いい日になりそう。', 'あ、来た来た。今日の本、棚から出しておくね。', '絵の扉、今日はどこにつながるかな。'],
    polite: ['こんにちは。書庫でお待ちしていました。', 'お帰りなさいませ。灯りの用意はできています。', '本日も書庫は開いております。', '今日の本を、棚からお出ししておきます。'],
    cool: ['来たか。書庫は開いている。', '灯りの用意はある。', '今日の本は出してある。', '扉は開けてある。好きにしろ。'],
  },
  postcard: { bright: ['{place}に行ってきたよ! 絵はがきを図録に入れておいたからね。', '{place}からただいま! おみやげの絵はがき、図録にあるよ。'], polite: ['{place}へ行ってまいりました。絵はがきを図録に収めてあります。', '{place}より戻りました。絵はがきは図録にございます。'], cool: ['{place}から戻った。絵はがきは図録に入れてある。', '{place}の絵はがきだ。図録を見ろ。'] },
  unread: { bright: ['書庫から続きを{n}回分持ってきたよ。読む?', '続きが{n}回分届いてるよ! いいところで切れてたよね。'], polite: ['書庫から続きを{n}回分お持ちしました。', '続きが{n}回分届いております。'], cool: ['続きが{n}回分届いている。', '{n}回分だ。読め。'] },
  switch: { bright: ['{min}分たったね。区切るなら、いまがちょうどいいかも!', 'もう{min}分だよ。ここで一度、しおりを挟まない?', '{min}分遊んだね。次は5分だけ、こっちに付き合って!'], polite: ['{min}分たちました。区切るなら、いまがよい頃合いです。', '{min}分になります。ここで一度、しおりを挟みませんか。'], cool: ['{min}分だ。区切るならいま。', '{min}分。しおりを挟め。'] },
  working: {
    bright: ['いい調子! あと{n}分で小説の続きを取ってこられるよ。', '灯りがついてる。あと{n}分で続きが届くよ!', '書庫が明るくなってきた。続きまであと{n}分!', 'その灯りなら奥の棚まで行けそう。あと{n}分だよ。', '集中してるね。わたしも静かに運ぶよ。あと{n}分。'],
    polite: ['順調です。あと{n}分で小説の続きをお持ちできます。', '灯りがともっています。続きまであと{n}分です。', '静かにお運びします。あと{n}分ほどです。'],
    cool: ['その調子。あと{n}分で続きが届く。', '灯りは足りている。あと{n}分。', '続けろ。あと{n}分だ。'],
  },
  working_art: { bright: ['あと{n}ピースで{kind}の「{label}」がわかるよ!', 'もうすぐだよ。あと{n}ピースで「{label}」が開く!'], polite: ['あと{n}ピースで{kind}の「{label}」が開きます。'], cool: ['あと{n}ピースで「{label}」が開く。'] },
  rest: { bright: ['ひと休み中だね。戻ったらまた灯りをつけよう。', '休むのも大事。お茶でもいれておくね。', 'ゆっくりしてて。書庫は逃げないよ。'], polite: ['休憩中ですね。戻られたらまた灯りをともしましょう。', 'どうぞごゆっくり。お茶をご用意しておきます。'], cool: ['休憩か。戻ったら続きだ。', '休め。書庫は逃げない。'] },
  idle: {
    bright: ['ちょっと静かだね。5分だけ、灯りをつけてみない?', 'いまなら5分で1ピース。やってみる?', '書庫がちょっと暗いかも。5分だけ、どう?', '最初の1ページだけ開いてみない? 続きはあとで決めればいいよ。', '扉の前で待ってるね。5分だけ付き合ってくれたら、1ピース持って帰るよ。'],
    polite: ['少し間があきました。5分だけ始めてみませんか。', '灯りが弱くなっています。5分だけ、いかがでしょう。', '最初の一歩だけ、ご一緒しませんか。'],
    cool: ['間があいた。5分だけ、どうだ。', '灯りが落ちている。5分でいい。', '1ピースぶんだけ、やってみろ。'],
  },
  due: { bright: ['今日が期限のものが{n}件残ってるよ。先に片づけちゃおう!', '期限が今日のものが{n}件。いまやれば、夜はゆっくり読めるよ。'], polite: ['今日が期限のものが{n}件残っています。', '期限が本日のものが{n}件ございます。'], cool: ['期限のものが{n}件残っている。', '{n}件、今日までだ。'] },
  night: { bright: ['今日もおつかれさま。灯りを消しておくね、おやすみ!', 'もう遅いよ。続きは明日の灯りで読もう。', '書庫を閉めるね。いい夢を!'], polite: ['今日もお疲れさまでした。おやすみなさい。', '夜も更けました。続きは明日にいたしましょう。'], cool: ['今日はここまで。休め。', '書庫を閉める。寝ろ。'] },
  weather: { bright: ['今日の空は{text}だよ。'], polite: ['今日の天気は{text}です。'], cool: ['今日は{text}。'] },
  umbrella: { bright: ['傘を忘れずにね!'], polite: ['傘をお持ちください。'], cool: ['傘を持て。'] },
  bgm: { bright: ['この時間に合いそうな1曲、選んでおいたよ。', '書庫で流すなら、この1曲かな。'], polite: ['この時間に合う1曲を選びました。'], cool: ['この時間向けの1曲だ。'] },
  article: { bright: ['書庫に新しい記事が届いてたよ。気になるの、ある?', '新しい記事を棚に並べておいたよ。'], polite: ['新しい記事が届いています。'], cool: ['新しい記事が届いている。'] },
  tasks_none: { bright: ['今日が期限のものは無いよ。好きな扉からどうぞ!'], polite: ['今日が期限のものはありません。'], cool: ['期限のものは無い。'] },
  tasks_some: { bright: ['今日までのものが{n}件。ここで済ませられるよ。'], polite: ['今日までのものが{n}件あります。ここで済ませられます。'], cool: ['今日までが{n}件。ここで済ませろ。'] },
  quest_wait: { bright: ['あと{n}分ぶんの灯りで、小説の続きを取ってこられるよ。', '小説の続きまで、あと{n}分。棚の場所はもう見つけてあるよ。'], polite: ['あと{n}分の灯りで、小説の続きをお持ちできます。'], cool: ['あと{n}分で小説の続きだ。'] },
  art_wait: { bright: ['あと{n}ピースで{kind}の「{label}」がわかるよ。', '{kind}の「{label}」まで、あと{n}ピース。扉の向こうが少し見えてきた。'], polite: ['あと{n}ピースで{kind}の「{label}」が開きます。'], cool: ['あと{n}ピースで「{label}」だ。'] },
  review_head: { bright: ['記録を読んだよ。今日は「{text}」だね。', '今日の記録、棚に並べたよ。「{text}」だって。'], polite: ['記録を拝見しました。「{text}」でした。'], cool: ['記録は読んだ。「{text}」だ。'] },
  review_mid: { bright: ['今日の記録、ここまでをまとめておいたよ。', 'ここまでの灯り、数えておいたよ。'], polite: ['ここまでの記録をまとめました。'], cool: ['ここまでのぶんだ。'] },
  review_none: { bright: ['まだ記録が無いみたい。ひとつ付けたら、すぐ棚に並べるね。'], polite: ['まだ記録がありません。ひとつ付けていただければ、すぐに並べます。'], cool: ['記録が無い。ひとつ付けろ。'] },
  review_past: { bright: ['この日の記録、書庫から出してきたよ。'], polite: ['この日の記録を、書庫からお出ししました。'], cool: ['この日の記録だ。'] },
  diary_ask: { bright: ['今日の気持ち、書庫に残しておかない? ひとことでいいよ。', 'よかったこと、ひとつだけ教えて。わたしが綴じておくから。'], polite: ['今日のお気持ちを、書庫に残しませんか。ひとことで結構です。'], cool: ['気持ちを残しておけ。ひとことでいい。'] },
  diary_past: { bright: ['この日のこと、覚えてる? 書き足してもいいよ。'], polite: ['この日のことを、書き足すこともできます。'], cool: ['書き足すなら、いまだ。'] },
  near: { bright: ['この先7日の期限、棚に並べておいたよ。'], polite: ['この先7日の期限を並べておきました。'], cool: ['この先7日の期限だ。'] },
  report_open: { bright: ['数字で見ると、こんな一日だったよ。', 'この日の灯りを、ぜんぶ並べてみたよ。'], polite: ['数字でご覧になると、このような一日でした。'], cool: ['数字だ。見ておけ。'] },
  report_period: { bright: ['この期間をまとめて見てみよう。'], polite: ['この期間をまとめてご覧ください。'], cool: ['まとめて見ろ。'] },
  ins_band: { bright: ['作業がいちばん進むのは{name}みたい。この2週間の{pct}%が、そこだったよ。', '{name}の灯りがいちばん明るいよ。2週間の{pct}%。'], polite: ['作業がもっとも進むのは{name}です。この2週間の{pct}%を占めています。'], cool: ['いちばん進むのは{name}だ。2週間の{pct}%。'] },
  ins_week_up: { bright: ['この7日は1日{avg}。その前の7日より{diff}多いよ!', '先週より1日{diff}ぶん、灯りが増えてる。いまは1日{avg}だよ。'], polite: ['この7日は1日{avg}です。その前の7日より{diff}多くなっています。'], cool: ['この7日は1日{avg}。前より{diff}多い。'] },
  ins_week_down: { bright: ['この7日は1日{avg}。その前より{diff}少なめだけど、波はあるものだよ。'], polite: ['この7日は1日{avg}です。その前より{diff}少なめですが、波はあるものです。'], cool: ['この7日は1日{avg}。前より{diff}少ない。波はある。'] },
  ins_weekday: { bright: ['{day}曜はダラダラが長くなりやすいみたい(平均{avg})。覚えておくね。'], polite: ['{day}曜はダラダラが長くなりやすいようです(平均{avg})。'], cool: ['{day}曜はダラダラが長い(平均{avg})。'] },
  ins_weekday_today: { bright: ['今日は{day}曜。ダラダラが長くなりやすい日だから、最初の一歩を小さくしよう。'], polite: ['今日は{day}曜です。ダラダラが長くなりやすい日ですので、最初の一歩を小さくしましょう。'], cool: ['今日は{day}曜。崩れやすい日だ。最初の一歩を小さくしろ。'] },
  ins_run: { bright: ['この30日でいちばん長く集中できたのは{best}({date})。すごいよね。', '{date}の{best}が、この30日の最長記録だよ。'], polite: ['この30日でもっとも長い集中は{best}({date})でした。'], cool: ['この30日の最長は{best}({date})だ。'] },
  tell: { bright: ['{text}'], polite: ['{text}'], cool: ['{text}'] },
  // v0.81(実機FB「ふり返りタブの報告の文がアシスタントの口調になっていない」): レポートの文(よかったこと / 気づき / 良くするには / 次の一歩)は、そのまま言わずにアシスタントの言葉で引いて伝える
  // v0.82(実機FB「言い方の種類が少なく、「」の外がまったく同じ文が2つ続く」): 言い回しを増やし、同じ場面が続くときはui-buddy.dayGuideが順に別の言い回しを選ぶ
  tell_good: {
    bright: ['いいところ、見つけたよ。「{text}」', 'これはうれしい知らせだよ。「{text}」だって!', 'それからね、「{text}」。ちゃんと見てたよ。', 'ここ、胸を張っていいと思う。「{text}」', '記録がこう言ってるよ。「{text}」。やったね!', 'もうひとつ、いい話。「{text}」'],
    polite: ['よかった点をお伝えします。「{text}」とのことです。', 'うれしいご報告です。「{text}」', 'もう一点、よい知らせがございます。「{text}」', '記録にはこうあります。「{text}」。お見事です。', 'こちらも誇ってよい点かと存じます。「{text}」'],
    cool: ['いい点だ。「{text}」。', '悪くない。「{text}」。', 'もうひとつある。「{text}」。', '記録はこう言っている。「{text}」。', '認めていい。「{text}」。'],
  },
  tell_back: {
    bright: ['ひとつ気づいたことがあるよ。「{text}」', '責めるわけじゃないよ。メモしておくね。「{text}」', 'ここは覚えておくと役に立つかも。「{text}」', 'ちょっとだけ気になったこと。「{text}」', '次のための手がかりだよ。「{text}」', 'こんな流れもあったみたい。「{text}」'],
    polite: ['ひとつ気づいた点がございます。「{text}」', '責めるつもりはございません。控えておきますね。「{text}」', '次にいかせそうな点です。「{text}」', '少しだけ気になった点を。「{text}」', 'このような流れもございました。「{text}」'],
    cool: ['気づいた点だ。「{text}」。', '責めはしない。覚えておけ。「{text}」。', '手がかりだ。「{text}」。', 'ひとつ気になった。「{text}」。', 'こういう流れもあった。「{text}」。'],
  },
  tell_better: {
    bright: ['もっと良くするなら、これかな。「{text}」', 'ためしてみてほしいひと工夫。「{text}」', '小さなコツをひとつ。「{text}」', 'できそうなら、でいいからね。「{text}」'],
    polite: ['さらに良くするなら、こちらです。「{text}」', 'ひと工夫をご提案します。「{text}」', '小さなコツをひとつ。「{text}」', 'ご無理のない範囲で。「{text}」'],
    cool: ['良くするならこれだ。「{text}」。', '工夫をひとつ。「{text}」。', 'やれる範囲でいい。「{text}」。', '試す価値はある。「{text}」。'],
  },
  tell_next: {
    bright: ['次の一歩はこれだよ。「{text}」', 'この先のこと、ひとつだけ。「{text}」', '明日の自分への伝言だよ。「{text}」', '次に開いたとき、ここから。「{text}」'],
    polite: ['次の一歩をお伝えします。「{text}」', 'この先のことをひとつだけ。「{text}」', '明日への申し送りです。「{text}」', '次はこちらからまいりましょう。「{text}」'],
    cool: ['次はこれだ。「{text}」。', '先のことをひとつ。「{text}」。', '明日への申し送りだ。「{text}」。', '次はここからだ。「{text}」。'],
  },
  diary_done: { bright: ['この日の気持ちは、もう綴じてあるよ。', 'この日のページ、ちゃんと棚にあるよ。'], polite: ['この日の記録は、綴じてあります。'], cool: ['この日は綴じてある。'] },
  wz_scales: { bright: ['いまの気分と元気、色で教えて。'], polite: ['いまの気分と元気を、色でお知らせください。'], cool: ['気分と元気を選べ。'] },
  wz_hard: { bright: ['ひっかかったことは、あった? なければ、とばしていいよ。'], polite: ['気になったことはありましたか。なければ、そのままで結構です。'], cool: ['ひっかかったことがあれば書け。なければ、とばせ。'] },
  wz_tomorrow: { bright: ['明日の最初の一歩を、ひとつだけ決めておこう。'], polite: ['明日の最初の一歩を、ひとつだけ決めておきましょう。'], cool: ['明日の一歩を、ひとつ決めろ。'] },
  wz_done: { bright: ['綴じておいたよ。おつかれさま!'], polite: ['綴じておきました。お疲れさまでした。'], cool: ['綴じた。おつかれ。'] },
  // v0.106・F32: 予定のある日(stage.topic)。{time}=出る時刻・{free}=それまでに使える時間・{stage}=朝 / 昼 / 夜。「時間がない」とは言わない(使える時間を数字で言う)
  ahead_free: {
    bright: ['出るのは{time}だよ。それまで{free}、まるごと使えるからね。予定のことは忘れて大丈夫!', '次の予定はこっちで覚えておくよ。{time}まで{free}、目の前の1つに集中しよう。', '{time}に出れば間に合うよ。あと{free}もあるんだから、重いやつを始めちゃおう。'],
    polite: ['出る時刻は{time}です。それまで{free}、まるごとお使いいただけます。予定のことは忘れて大丈夫です。', '次の予定はこちらで覚えておきます。{time}まで{free}、目の前のひとつにどうぞ。', '{time}に出れば間に合います。{free}ありますから、腰をすえる作業も始められます。'],
    cool: ['出るのは{time}だ。それまで{free}ある。予定のことは忘れていい。', '予定はこっちで覚えておく。{time}まで{free}、目の前の1つをやれ。', '{time}に出れば間に合う。{free}あれば重いやつも進む。'],
  },
  ahead_short: {
    bright: ['出るまで{free}。短くても平気、いまは1つだけやろう。まず息を2回吸って、ゆっくり吐いて。', 'あと{free}あるよ。一口サイズでいいから、ひとつだけ進めよう。', '{free}でも1つは進むよ。最初の一歩だけ、やってみない?'],
    polite: ['出るまで{free}です。短くても大丈夫です。いまはひとつだけにしましょう。息を2回吸って、ゆっくり吐いて。', 'あと{free}あります。一口サイズでかまいません。ひとつだけ進めましょう。', '{free}でもひとつは進みます。最初の一歩だけ、いかがでしょう。'],
    cool: ['出るまで{free}だ。短くていい。いまは1つだけやれ。息を2回吸って、ゆっくり吐け。', 'あと{free}ある。一口ぶんでいい。1つだけ進めろ。', '{free}でも1つは進む。最初の一歩だけやれ。'],
  },
  ahead_leave: {
    bright: ['そろそろ出る時刻({time})だよ。続きはひとことセーブして、気持ちよく出よう。', '{time}、出る時刻だよ。「次はここから」を1行残したら、いってらっしゃい!', '出る時刻の{time}になるよ。途中でも大丈夫、セーブしておけば続きから始められるからね。'],
    polite: ['そろそろ出る時刻({time})です。続きをひとことセーブして、お出かけください。', '{time}、出る時刻です。「次はここから」を1行残して、いってらっしゃいませ。', '出る時刻の{time}になります。途中でも大丈夫です。セーブしておけば続きから始められます。'],
    cool: ['そろそろ出る時刻({time})だ。続きをひとことセーブして出ろ。', '{time}、出る時刻だ。「次はここから」を1行残して行け。', '出る時刻の{time}になる。途中でもいい。セーブしておけば続きからやれる。'],
  },
  stage_fresh: {
    bright: ['ここからが{stage}のステージのはじまりだよ。新しい区切りだから、まず15分だけやってみよう。', '{stage}のステージ、スタート! 今日はまだ終わってないよ。ボスを1つ決めよう。', 'いまがちょうど区切りだよ。{stage}のステージは、ここから始めれば間に合うからね。'],
    polite: ['ここからが{stage}のステージのはじまりです。新しい区切りですから、まず15分だけいかがでしょう。', '{stage}のステージが始まります。今日はまだ終わっていません。ボスをひとつ決めましょう。', 'いまがちょうど区切りです。{stage}のステージは、ここから始めれば間に合います。'],
    cool: ['ここからが{stage}のステージだ。新しい区切りだ。まず15分だけやれ。', '{stage}のステージが始まる。今日はまだ終わっていない。ボスを1つ決めろ。', 'いまが区切りだ。{stage}のステージは、ここから始めれば間に合う。'],
  },
  bye: { bright: ['じゃあ、いってらっしゃい!','灯りを持って、いってらっしゃい!'], polite: ['それでは、いってらっしゃいませ。'], cool: ['行ってこい。'] },
  // v0.75(ユーザー要望「切り替えを早めて台詞が足りなくなるなら、日常的な台詞の枠を」): 日常のひとこと(場面を選ばない・差し込みなし)。ホームのひとことの持ち回りに入る
  chat: {
    bright: ['今日はどんな日になるかな。', '水分、ちゃんと取ってる?', 'いい姿勢でいこうね。', 'なんだか今日はいい予感がするよ。', '肩、こってない? ぐるっと回してみて。', '小さく始めるのがいちばん強いんだよ。', '今日の自分に、ひとつごほうびを決めておこう。', '窓の外、見た? ちょっと目を休めよう。', 'ゆっくりでも、進んでればえらいよ。', '書庫の窓から、いい風が入ってきたよ。'],
    polite: ['今日もご一緒できてうれしいです。', 'お飲み物は足りていますか。', '少し背すじを伸ばしてみましょう。', '急がなくて大丈夫です。ひとつずつまいりましょう。', '目が疲れたら、遠くを少しご覧ください。', '小さな一歩も、立派な一歩です。', 'ご無理のない範囲で、まいりましょう。', '今日は落ち着いたよい日ですね。', '深呼吸をひとつ、いかがですか。', '書庫は今日も静かでよい具合です。'],
    cool: ['水は飲んだか。', '姿勢を直せ。楽になる。', '急ぐな。ひとつずつでいい。', '目を休めろ。遠くを見ろ。', '悪くない日だ。', '小さく始めろ。それで足りる。', '無理はするな。続けるほうが大事だ。', '深く息を吸え。', '肩の力を抜け。', '書庫は静かだ。集中にはいい。'],
  },
  // v0.73・F25: ポモドーロを終えたときのねぎらい(確認のシートの頭)。{n}=終えたセットの数・{min}=作業した分
  pomo_done: {
    bright: ['おつかれさま! {n}セット、やりきったね。', '{min}分、よく集中してたね。えらい!', 'タイマー終了! いい時間だったね。ひと息つこう。'],
    polite: ['おつかれさまでした。{n}セット、しっかり進みましたね。', '{min}分の作業、おつかれさまでした。少し休みましょう。', 'タイマーが終わりました。よい集中でした。'],
    cool: ['{n}セット、終わったな。よくやった。', '{min}分か。上出来だ。休め。', '終わりだ。いい集中だった。'],
  },
});
export const LINE_KEYS = Object.freeze(Object.keys(LINES));
/** 世界を問わない文(v0.73): その場面・その口調の内蔵の台詞がぜんぶ大図書館の言葉のとき、世界を変えたキャラクターが言う文 */
const NEUTRAL = Object.freeze({
  hello: { bright: ['やあ! 待ってたよ。', 'おかえり! 今日は何からやろうか。', '今日もいっしょにやろう。'], polite: ['こんにちは。お待ちしておりました。', 'お帰りなさいませ。今日もご一緒します。'] },
  night: { bright: ['今日もおつかれさま。ゆっくり休んでね、おやすみ!', 'もう遅いよ。続きは明日にしよう。'] },
  article: { bright: ['新しい記事が届いてるよ。気になるの、ある?', '新しい記事を並べておいたよ。'] },
  tasks_none: { bright: ['今日が期限のものは無いよ。好きなことからどうぞ!'] },
  quest_wait: { bright: ['あと{n}分の作業で、小説の続きを持ってくるよ。', '小説の続きまで、あと{n}分。'], polite: ['あと{n}分の作業で、小説の続きをお持ちできます。'] },
  review_none: { bright: ['まだ記録が無いみたい。ひとつ付けたら、ここに並べるね。'] },
  review_past: { bright: ['この日の記録、出してきたよ。'], polite: ['この日の記録を、お出ししました。'] },
  diary_ask: { polite: ['今日のお気持ちを、書き残しませんか。ひとことで結構です。'] },
  near: { bright: ['この先7日の期限、並べておいたよ。'] },
});

/** 言い回しを増やす部品(v0.63): 文の前に置く呼びかけと、後ろに添えるひとこと。文法が崩れない場面(作業中・声かけ)だけに使う */
const OPENERS = Object.freeze({
  working: { bright: ['ふふ、', 'お、'], polite: ['失礼します。'], cool: ['ふん。'] },
  idle: { bright: ['ねえねえ、', 'あのね、'], polite: ['ひとつだけ。'], cool: ['おい。'] },
});
const CLOSERS = Object.freeze({
  working: { bright: ['応援してるよ。', '無理はしないでね。'], polite: ['応援しております。'], cool: ['無理はするな。'] },
  idle: { bright: ['あとででも、いいからね。'], polite: ['後ほどでもかまいません。'], cool: ['気が向いたらでいい。'] },
});

/**
 * 台詞: keyと口調から1つ選び、{n}などを埋める。seedで言い回しを選ぶ(同じseedなら同じ文・seed 0は内蔵の1つ目そのまま)。
 * extra = 覚えた台詞(その場面・その口調の文字列の配列・F24-12)。内蔵の文には、場面によって呼びかけとひとことを組み合わせる。知らないkeyは''
 */
export function say(key, tone = 'bright', vars = {}, seed = 0, extra = []) {
  const set = LINES[key];
  if (!set) return '';
  const tn = baseOf(tone), own = ownLines(tone, key); // 足した性格にその場面の台詞があればそれを、無ければ土台の内蔵の台詞を
  let base = own.length ? own : set[tn];
  if (!own.length && tone && typeof tone === 'object' && tone.neutral) { // v0.73: 世界を変えたキャラクター → 大図書館の言葉が入った文は選ばない(ぜんぶ入っている場面は世界を問わない文)
    const plain = base.filter((x) => !LIBRARY_RE.test(x));
    base = plain.length ? plain : ((NEUTRAL[key] && NEUTRAL[key][tn]) || base);
  }
  const more = Array.isArray(extra) ? extra.filter((x) => typeof x === 'string' && x) : [];
  const all = base.concat(more);
  let s = Math.abs(Math.floor(seed));
  const i = s % all.length; s = Math.floor(s / all.length);
  let t = all[i];
  if (i < base.length && !own.length) {
    const op = (OPENERS[key] && OPENERS[key][tn]) || [], cl = (CLOSERS[key] && CLOSERS[key][tn]) || [];
    const a = s % (op.length + 1); s = Math.floor(s / (op.length + 1));
    const b = s % (cl.length + 1);
    t = (a ? op[a - 1] : '') + t + (b ? cl[b - 1] : '');
  }
  return tidy(t.replace(/\{(\w+)\}/g, (_, k) => (vars[k] != null ? String(vars[k]) : '')));
}
/**
 * 台詞を整える(v0.64・ユーザー要望「台詞に謎のスペースが挟まらないように」): 空白(半角・全角)を詰める。英単語どうしの間の空白だけは1つ残す。
 * 日本語のあとの ! と ? は全角にする(詰めても窮屈に見えないように)。
 */
export function tidy(s) {
  return String(s == null ? '' : s)
    .replace(/[ 　]+/g, (m, off, str) => (/[A-Za-z]/.test(str[off - 1] || '') && /[A-Za-z]/.test(str[off + m.length] || '') ? ' ' : ''))
    .replace(/([^\x00-\x7f])!/g, '$1！').replace(/([^\x00-\x7f])\?/g, '$1？');
}
/** その場面・その口調で言える文の数(内蔵 × 呼びかけ × ひとこと + 覚えた分) */
export function variety(key, tone = 'bright', extra = []) {
  const set = LINES[key];
  if (!set) return 0;
  const tn = baseOf(tone), own = ownLines(tone, key), n = Array.isArray(extra) ? extra.length : 0;
  if (own.length) return own.length + n;
  const op = (OPENERS[key] && OPENERS[key][tn]) || [], cl = (CLOSERS[key] && CLOSERS[key][tn]) || [];
  return set[tn].length * (op.length + 1) * (cl.length + 1) + n;
}

// ---- 台詞を覚える(v0.63・F24-12): 場面を決めてAI(F11のショートカット)に「使い回せる台詞」を書いてもらい、検査してから覚える ----
/** 覚えられる場面: 説明(AIに渡す)と、使ってよい差し込み */
export const TEACH = Object.freeze({
  hello: { label: 'あいさつ', when: '相手がアプリを開いたときの、短いあいさつ', vars: [] },
  working: { label: '作業中', when: '相手が作業を記録している最中の、短い応援', vars: ['n'], hint: '{n}は「小説の続きが届くまでの分」。入れなくてもよい' },
  idle: { label: '声かけ', when: '45分ほど何も記録していない相手を、やさしく「5分だけ始めてみないか」と軽く誘う', vars: [] },
  switch: { label: '区切り', when: '相手の息抜きが{min}分続いたとき、やさしく区切りを提案する', vars: ['min'], hint: '{min}は「息抜きが続いた分」。入れなくてもよい' },
  rest: { label: '休憩', when: '相手が休憩を記録しているときの、ねぎらい', vars: [] },
  night: { label: '夜', when: '夜遅く、今日をねぎらっておやすみを言う', vars: [] },
  chat: { label: '日常', when: '作業の合間にかける、日常の何気ないひとこと(雑談・ひとりごと・相手を気づかう言葉)。時間帯や状況を選ばずいつでも言える内容', vars: [] }, // v0.75
});
export const TEACH_KEYS = Object.freeze(Object.keys(TEACH));
export const MAX_LINES = 1000, LINE_MIN = 6, LINE_MAX = 60; // v0.78: 300 → 1000(台詞をためていけるように)

/** AIに渡す文: その場面の台詞をn個、1行に1つ */
export function teachPrompt(key, name, tone, n = 8, role = null, avoid = []) {
  const t = TEACH[key];
  if (!t) return '';
  const had = (Array.isArray(avoid) ? avoid : []).filter((x) => typeof x === 'string' && x).slice(-AVOID_MAX);
  return [
    writerHead(name, tone, role),
    '',
    `次の場面でこのキャラクターが言う台詞を${n}個、書いてください。`,
    `場面: ${t.when}`,
    '',
    '決まり:',
    '・1行に1つ。番号・記号・かぎかっこ・説明は付けない。',
    `・1つは${LINE_MAX}字まで。言い回しは1つずつ変える。`,
    '・あとで何度も使い回すので、今日の日付・時刻・タスクの名前・具体的な数字などの「その場だけの事実」は入れない(5分だけ、のような誘いの数字はよい)。',
    customRole(role) ? worldRule(role) : '・書庫の灯り、棚、しおり、絵の扉など、大図書館の世界の言葉をときどき使う。',
    ...sourceRule(role), ...sampleRule(role),
    '・やさしく前向きな言い方にする。命令や否定の言い方は使わない。',
    t.hint ? `・差し込み: ${t.hint}。` : '・{ }の差し込みは使わない。',
    ...(had.length ? ['', AVOID_HEAD, ...had.map((s) => `・${s}`)] : []),
  ].join('\n');
}

/** 頼む文に添える「すでにある台詞」(v0.78): AIは前に書いた台詞を知らないので、いま持っている台詞を見せて別の言い回しを頼む。場面ごとに新しいAVOID_PER個(日常と手帳はAVOID_MAX個)まで */
export const AVOID_PER = 6, AVOID_MAX = 30;
const AVOID_HEAD = 'すでにある台詞(これらとは別の言い回しで書く。同じ文や、句読点・語尾だけを変えたよく似た文は書かない):';
/** 1行を台詞として整える。使えなければnull(長さ・改行・URL・その場面で使えない差し込み) */
export function cleanLine(raw, key) {
  const t = TEACH[key];
  if (!t || typeof raw !== 'string') return null;
  let s = raw.trim().replace(/^[\s\-*・●◦▪■□◆◇>]+/, '').replace(/^[((]?\d{1,2}[)).、.:]\s*/, '').trim();
  s = fixQuotes(unquote(s)); // v0.77.1: かぎかっこは行ぜんたいを囲んでいるときだけ外す
  s = tidy(s); // v0.64: 台詞の中の空白を詰める
  if (s.length < LINE_MIN || s.length > LINE_MAX || /https?:|[<>]|[\r\n]/.test(s)) return null;
  const used = [...s.matchAll(/\{(\w*)\}/g)].map((m) => m[1]);
  if (used.some((v) => !t.vars.includes(v)) || /[{}]/.test(s.replace(/\{\w+\}/g, ''))) return null;
  return s;
}
/** AIの返事 → 台詞の配列(行ごとに検査・重複は1つ・12個まで) */
export function parseLines(text, key) {
  const out = [];
  for (const row of String(text || '').split(/\r?\n/)) {
    const s = cleanLine(row, key);
    if (s && !out.includes(s)) out.push(s);
    if (out.length >= 12) break;
  }
  return out;
}
/** 覚えた台詞の一覧を整える: [{ k(場面), t(口調), s }](場面・口調・文が正しいものだけ・重複なし・新しいMAX_LINES件) */
export function normalizeLines(raw) {
  const out = [], seen = new Set();
  for (const x of Array.isArray(raw) ? raw : []) {
    if (!x || !TEACH[x.k] || !(TONES.includes(x.t) || isCustomId(x.t))) continue; // 足した性格のidも通す(その性格が無くなっていればnormalizeBuddyが落とす)
    const s = cleanLine(x.s, x.k), id = `${x.k}|${x.t}|${dupKey(s)}`; // v0.78: 句読点や文末だけが違う台詞は1つ
    if (!s || seen.has(id)) continue;
    seen.add(id); out.push({ k: x.k, t: x.t, s });
  }
  return out.slice(-MAX_LINES);
}
/** 覚えた台詞を足す。戻り値{ lines, added } */
export function addLines(lines, key, tone, texts) {
  const before = normalizeLines(lines);
  const after = normalizeLines([...before, ...(texts || []).map((s) => ({ k: key, t: tone, s }))]);
  return { lines: after, added: Math.max(0, after.length - before.length) };
}
/** その場面・その口調で覚えた台詞(文字列の配列) */
export function learned(lines, key, tone) { const id = toneId(tone); return (Array.isArray(lines) ? lines : []).filter((x) => x && x.k === key && x.t === id).map((x) => x.s); }

// ---- 性格を足す(v0.67・F24-16・ユーザー要望「性格を自分で追加・その口調のフレーズも自動で」)----
/** 台詞の束: AIに1回で頼む単位(3回に分ける・1回の返事を20行ほどに)。per = 1つの場面に頼む数 */
export const GROUPS = Object.freeze({ home: { label: 'ホーム', per: 2 }, brief: { label: '日報', per: 1 }, review: { label: 'ふり返り', per: 1 }, daily: { label: '日常', per: 15 }, side: { label: '英単語と飲み物', per: 2 } }); // side(v0.90): 英単語の合間の声かけと飲み物の聞き方・すすめ方 // daily(v0.75): 日常のひとことをまとめて15個
/** 場面ごとの台詞の上限(無ければCUSTOM_PER)。日常のひとことは数が欲しいので多め */
export const SCENE_CAP = Object.freeze({ chat: 100 }); // v0.78: 30 → 100
export const capOf = (k) => SCENE_CAP[k] || CUSTOM_PER;
export const GROUP_KEYS = Object.freeze(Object.keys(GROUPS));
const V_ART = Object.freeze({ n: '残りのピースの数', label: '開く情報の名前(作者・題名など)', kind: '「絵」か「写真」' });
const V_WEEK = Object.freeze({ avg: 'この7日の1日あたりの作業時間(例: 3時間20分)', diff: '前の7日との差の時間(例: 40分)' });
/** 場面の表: g(束)・when(AIに渡す説明)・v(使ってよい差し込みとその意味)・need(必ず入れる差し込み)。tell(記録の文をそのまま伝える)は入れない */
export const SCENES = Object.freeze({
  hello: { g: 'home', when: 'アプリを開いた相手への、短いあいさつ(時間帯を問わない)' },
  postcard: { g: 'home', when: '絵の扉の向こうの土地から戻り、絵はがきを図録に入れたと知らせる', wn: '遠くの土地から戻り、絵はがきを図録に入れたと知らせる', v: { place: '行ってきた土地の名前' }, need: ['place'] },
  unread: { g: 'home', when: '小説の続きを書庫から持ってきたと知らせる', wn: '小説の続きを持ってきたと知らせる', v: { n: '届いた回数(「{n}回分」のように使う)' }, need: ['n'] },
  switch: { g: 'home', when: '相手の息抜きが長く続いたとき、やさしく区切りを提案する', v: { min: '息抜きが続いた分(「{min}分」のように使う)' } },
  working: { g: 'home', when: '作業中の相手への、短い応援', v: { n: '小説の続きが届くまでの残りの分(「あと{n}分」のように使う)' } },
  working_art: { g: 'home', when: '作業中の相手に、絵の次の情報がもうすぐ開くと知らせる', v: V_ART, need: ['n', 'label'] },
  rest: { g: 'home', when: '休憩中の相手への、ねぎらい' },
  idle: { g: 'home', when: 'しばらく何も記録していない相手を、やさしく「5分だけ始めてみないか」と軽く誘う' },
  due: { g: 'home', when: '今日が期限のタスクが残っていると、やさしく知らせる', v: { n: '件数' }, need: ['n'] },
  night: { g: 'home', when: '夜遅く、今日をねぎらっておやすみを言う' },
  chat: { g: 'daily', when: '作業の合間にかける、日常の何気ないひとこと(雑談・ひとりごと・相手の体や気分を気づかう言葉・キャラクターらしいつぶやき)。時間帯や状況を選ばずいつでも言える内容にする' },
  pomo_done: { g: 'home', when: 'タイマーで決めた作業を終えた相手を、ねぎらう', v: { n: '終えたセットの数(「{n}セット」のように使う)', min: '作業した分(「{min}分」のように使う)' } },
  work_done: { g: 'home', when: '時間を決めずに始めた作業を終えた相手を、ねぎらう', v: { min: '作業した分(「{min}分」のように使う)' } },
  habit_left: { g: 'home', when: '夜になってもまだ済んでいない習慣があると、やさしく知らせて少しだけでもと誘う', v: { name: '習慣の名前(「{name}」のようにかぎかっこで囲む)' }, need: ['name'] },
  habit_back: { g: 'home', when: '昨日は休んだ習慣が、今日からまた1日目だと明るく伝える', v: { name: '習慣の名前(「{name}」のようにかぎかっこで囲む)' }, need: ['name'] },
  habit_done: { g: 'home', when: '今日の習慣がぜんぶ済んだと伝えて、ほめる' },
  month_ask: { g: 'home', when: '月の初めに、今月つづける習慣を1つだけ決めようと誘う(5分でできるくらい小さくてよいと添える)' },
  month_last: { g: 'home', when: '月の初めに、先月つづけた習慣の日数を伝えて、今月の1つも決めようと誘う(日数が少なくても責めない)', v: { name: '先月の習慣の名前(「{name}」のようにかぎかっこで囲む)', n: '先月に済んだ日数(例: 18)' }, need: ['name', 'n'] },
  month_done: { g: 'home', when: '今月の習慣の今日の分が済んだと伝えて、今月の日数といっしょにほめる', v: { name: '今月の習慣の名前(「{name}」のようにかぎかっこで囲む)', n: '今月に済んだ日数(例: 12)' }, need: ['name', 'n'] },
  sleep_short: { g: 'home', when: '昨夜の睡眠が短かったと伝えて、今夜は早く寝ようと誘う', v: { last: '昨夜の睡眠の長さ(例: 5時間20分)', time: '今夜寝る時刻の目安(例: 23:30)' }, need: ['time'] },
  sleep_debt: { g: 'home', when: 'この7日の睡眠の平均が足りないと伝えて、今夜は早く寝ようと誘う', v: { avg: '7日の平均(例: 6時間5分)', time: '今夜寝る時刻の目安(例: 23:30)' }, need: ['time'] },
  sleep_late: { g: 'home', when: '寝る時刻が少しずつ遅くなっていると、責めずに知らせる', v: { time: '今夜寝る時刻の目安(例: 23:30)' }, need: ['time'] },
  sleep_good: { g: 'home', when: 'よく眠れているとほめて、今夜も同じころに寝ようと言う', v: { avg: '7日の平均(例: 7時間10分)', time: '今夜寝る時刻の目安(例: 23:30)' }, need: ['time'] },
  sleep_soon: { g: 'home', when: '寝る時刻が近いと知らせて、きりのいい所で終えようと誘う', v: { time: '今夜寝る時刻の目安(例: 23:30)' }, need: ['time'] },
  rpg_lvup: { g: 'home', when: 'ステータスのLvが上がったと知らせて、いっしょに喜ぶ', v: { lv: '新しいLv(例: 3)', dev: '手に入った発展アビリティの名前(例: 探究)' }, need: ['lv'] },
  ahead_free: { g: 'home', when: '次の予定のために出る時刻を伝え、それまでの時間はまるごと使える・予定のことは忘れてよいと安心させる(「時間がない」とは言わない)', v: { time: '出る時刻(例: 12:20)', free: 'それまでに使える時間(例: 2時間10分)' }, need: ['time', 'free'] },
  ahead_short: { g: 'home', when: '出るまでの時間が短いとき、短くてもひとつだけ進めようと落ち着かせる(息を2回吸ってゆっくり吐く、と添えてもよい。「時間がない」とは言わない)', v: { free: '出るまでに使える時間(例: 20分)' }, need: ['free'] },
  ahead_leave: { g: 'home', when: '次の予定のために出る時刻になったと知らせ、作業の続きをひとこと書き残して(セーブして)出ようと言う', v: { time: '出る時刻(例: 12:20)' }, need: ['time'] },
  stage_fresh: { g: 'home', when: '予定が終わったあとや、朝・昼・夜の区切りの始まりに、ここからが新しい区切りだと伝えて、まず15分だけ始めようと誘う', v: { stage: 'ステージの名前(朝 / 昼 / 夜。「{stage}のステージ」のように使う)' }, need: ['stage'] },
  vocab_due: { g: 'home', when: '英単語の復習がたまっていると知らせて、いっしょにやろうと誘う', v: { n: '復習する語の数' }, need: ['n'] },
  vocab_quota: { g: 'home', when: '今日の英単語のめやすまで、あと何問・何分くらいかを伝えて、短い時間でやろうと誘う', v: { n: '今日のめやすまでの残りの問題の数(例: 12)', min: 'かかる分の見積もり(例: 3)' }, need: ['n', 'min'] },
  vocab_yet: { g: 'home', when: '夕方になっても今日の英単語がまだのとき、少しだけやろうと誘う', v: { n: '1回の問題の数(例: 20)' }, need: ['n'] },
  vocab_done: { g: 'home', when: '英単語の1回分が終わったとき、ねぎらって正解の数を伝える', v: { n: '解いた問題の数', ok: '正解の数' }, need: ['n', 'ok'] },
  next_hint: { g: 'home', when: '次にやる作業について、いま言えるひとこと(記録から分かったこと)を、引いて伝える', v: { text: 'そのひとことの文(例: 次の予定まで1時間あります。「{text}」のようにかぎかっこで囲む)' }, need: ['text'] },
  vocab_start: { g: 'side', when: '英単語の1回分をいっしょに始めるときの、気軽なひとこと', v: { n: '問題の数(例: 20)' }, need: ['n'] },
  vocab_combo: { g: 'side', when: '英単語で続けて正解したとき、ほめる', v: { n: '続けて正解した数' }, need: ['n'] },
  vocab_miss: { g: 'side', when: '英単語でまちがえたとき、責めずにはげます(その語はまたあとで出る)' },
  vocab_mid: { g: 'side', when: '英単語の1回分が半分まで来たと知らせて、はげます', v: { n: '残りの問題の数' }, need: ['n'] },
  vocab_cheer: { g: 'side', when: '英単語を解いている合間の、短いはげまし(数字は入れない)' },
  drink_rec: { g: 'side', when: '相手の好みから選んだ飲み物を1つすすめる(このあとに銘柄の名前が出る。名前は入れない)', v: { when: '「今日」か「今夜」', kind: '飲み物の種類(コーヒー・日本酒・ワインなど)' }, need: ['kind'] },
  drink_pref: { g: 'side', when: 'その飲み物はどんな味が好みかを尋ねる。わかる所だけでよいと添える', v: { kind: '飲み物の種類(コーヒー・日本酒・ワインなど)' }, need: ['kind'] },
  drink_what: { g: 'side', when: '相手が飲んだものの名前を尋ねる' },
  drink_look: { g: 'side', when: '味を記録する前に、どんな飲み物かを調べておくかを尋ねる。とばしてもよいと添える' },
  drink_axis: { g: 'side', when: '飲んだものの味の1つ(酸味・甘みなど)がどうだったかを尋ねる', v: { name: '味の名前(酸味・甘み・コクなど)' }, need: ['name'] },
  drink_overall: { g: 'side', when: '飲んだものの全体の評価を尋ねる' },
  quest_wait: { g: 'home', when: 'あと何分の作業で小説の続きが届くかを知らせる', v: { n: '残りの分' }, need: ['n'] },
  art_wait: { g: 'home', when: 'あと何ピースで絵の次の情報が開くかを知らせる', v: V_ART, need: ['n', 'label'] },
  hello_morning: { g: 'brief', when: '朝の日報の冒頭。あいさつして、昨日の記録をまとめたと伝える' },
  hello_noon: { g: 'brief', when: '昼の日報の冒頭。午前の記録をまとめたと伝える' },
  hello_evening: { g: 'brief', when: '夜の日報の冒頭。午後の記録をまとめたと伝える' },
  hello_bed: { g: 'brief', when: '寝る前の日報の冒頭。今日をねぎらい、1日の記録をまとめたと伝える' },
  tasks_none: { g: 'brief', when: '今日が期限のタスクは無いと伝える' },
  tasks_some: { g: 'brief', when: '今日までのタスクが残っていて、この画面で済ませられると伝える', v: { n: '件数' }, need: ['n'] },
  weather: { g: 'brief', when: '今日の天気を伝える', v: { text: '天気の言葉(例: 晴れのちくもり)' }, need: ['text'] },
  umbrella: { g: 'brief', when: '傘を持っていくようにひとこと' },
  bgm: { g: 'brief', when: '作業用の音楽を1曲選んでおいたと伝える' },
  article: { g: 'brief', when: '新しい記事が届いていると伝える' },
  ins_band: { g: 'brief', when: '作業がいちばん進む時間帯を伝える', v: { name: '時間帯の名前(例: 午前)', pct: 'この2週間の作業に占める割合の数字(「{pct}%」のように使う)' }, need: ['name', 'pct'] },
  ins_week_up: { g: 'brief', when: 'この7日の作業が、その前の7日より増えたと伝える', v: V_WEEK, need: ['avg', 'diff'] },
  ins_week_down: { g: 'brief', when: 'この7日の作業が、その前の7日より少なめだと、やさしく伝える', v: V_WEEK, need: ['avg', 'diff'] },
  ins_weekday: { g: 'brief', when: 'ある曜日は息抜きが長くなりやすいと伝える', v: { day: '曜日の1文字(「{day}曜」のように使う)', avg: 'その曜日の平均の時間' }, need: ['day', 'avg'] },
  ins_weekday_today: { g: 'brief', when: '今日は息抜きが長くなりやすい曜日なので、最初の一歩を小さくしようと伝える', v: { day: '曜日の1文字(「{day}曜」のように使う)' }, need: ['day'] },
  ins_run: { g: 'brief', when: 'この30日でいちばん長く集中できた記録を伝える', v: { best: 'その長さ(例: 2時間10分)', date: 'その日付(例: 11/3)' }, need: ['best', 'date'] },
  bye: { g: 'brief', when: '日報の締めの、送り出すひとこと' },
  review_head: { g: 'review', when: '今日の記録を読んで、その判定の見出しを伝える', v: { text: '判定の見出し(例: よい一日。「{text}」のようにかぎかっこで囲む)' }, need: ['text'] },
  review_mid: { g: 'review', when: '今日のここまでの記録をまとめたと伝える' },
  review_none: { g: 'review', when: '今日はまだ記録が無いので、ひとつ付けてみないかと誘う' },
  review_past: { g: 'review', when: '過去の日の記録を、書庫から出してきたと伝える', wn: '過去の日の記録を、出してきたと伝える' },
  diary_ask: { g: 'review', when: '今日の気持ちをひとことでも書き残さないかと誘う' },
  diary_past: { g: 'review', when: '過去の日のことを、書き足してもよいと伝える' },
  diary_done: { g: 'review', when: 'その日のふり返りは、もう書いて綴じてあると伝える' },
  near: { g: 'review', when: 'この先7日の期限を並べておいたと伝える' },
  report_open: { g: 'review', when: '1日のレポート(数字)を見せるときのひとこと' },
  report_period: { g: 'review', when: '7日や30日の期間のレポートを見せるときのひとこと' },
  wz_scales: { g: 'review', when: 'いまの気分と元気を、色で選んでもらう' },
  wz_hard: { g: 'review', when: 'ひっかかったことがあったかを尋ねる。無ければとばしてよいと添える' },
  wz_tomorrow: { g: 'review', when: '明日の最初の一歩を、ひとつだけ決めようと促す' },
  wz_done: { g: 'review', when: 'ふり返りを綴じ終えたと伝えて、ねぎらう' },
  tell_good: { g: 'review', when: 'その日の記録から見つけたよかった点を、うれしそうに伝える', v: { text: 'よかった点の文(例: 作業は合計3時間でした。「{text}」のようにかぎかっこで囲む)' }, need: ['text'] },
  tell_back: { g: 'review', when: 'その日の記録から気づいた点を、責めずに伝える', v: { text: '気づいた点の文(例: 午後に息抜きが1時間続きました。「{text}」のようにかぎかっこで囲む)' }, need: ['text'] },
  tell_better: { g: 'review', when: 'もっと良くするためのひと工夫をすすめる', v: { text: '工夫の文(例: 最初の5分だけ先に始める。「{text}」のようにかぎかっこで囲む)' }, need: ['text'] },
  tell_next: { g: 'review', when: '次の一歩(明日やることなど)を伝える', v: { text: '次の一歩の文(例: 明日は英語を30分。「{text}」のようにかぎかっこで囲む)' }, need: ['text'] },
});
export const SCENE_KEYS = Object.freeze(Object.keys(SCENES));
export const groupKeys = (g) => SCENE_KEYS.filter((k) => SCENES[k].g === g);

/** 足した性格の1行を整える。使えなければnull(長さ・URL・その場面に無い差し込み・必ず入れる差し込みが無い) */
export function cleanPersonaLine(raw, key) {
  const sc = SCENES[key];
  if (!sc || typeof raw !== 'string') return null;
  const s = tidy(fixQuotes(unquote(raw))); // v0.77.1: かぎかっこは行ぜんたいを囲んでいるときだけ外す・前の版で欠けた「」は直す
  if (s.length < PLINE_MIN || s.length > PLINE_MAX || /https?:|[<>]|[\r\n]/.test(s)) return null;
  const allowed = Object.keys(sc.v || {}), used = [...s.matchAll(/\{(\w*)\}/g)].map((m) => m[1]);
  if (used.some((v) => !allowed.includes(v)) || /[{}]/.test(s.replace(/\{\w+\}/g, ''))) return null;
  if ((sc.need || []).some((v) => !used.includes(v))) return null;
  return s;
}
const cleanSet = (raw) => {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}, out = {};
  for (const k of SCENE_KEYS) {
    const list = [];
    const seen = new Set();
    for (const x of Array.isArray(o[k]) ? o[k] : []) { const s = cleanPersonaLine(x, k), d = s && dupKey(s); if (s && !seen.has(d) && list.length < capOf(k)) { seen.add(d); list.push(s); } }
    if (list.length) out[k] = list;
  }
  return out;
};
/** 足した性格の一覧を整える: [{ id, label(12字まで・必須), hint(性格と口調の説明・200字まで), base(土台の内蔵の口調), set: {場面: [台詞] } }](MAX_CUSTOM件まで) */
export function normalizeCustom(raw) {
  const out = [];
  for (const x of Array.isArray(raw) ? raw : []) {
    if (!x || typeof x !== 'object' || !isCustomId(x.id) || out.some((c) => c.id === x.id)) continue;
    const label = typeof x.label === 'string' ? x.label.trim().slice(0, LABEL_MAX) : '';
    if (!label) continue;
    out.push({ id: x.id, label, hint: typeof x.hint === 'string' ? x.hint.replace(/\s+/g, ' ').trim().slice(0, HINT_MAX) : '', base: TONES.includes(x.base) ? x.base : 'bright', set: cleanSet(x.set) });
    if (out.length >= MAX_CUSTOM) break;
  }
  return out;
}
/** 束ごとに、台詞のある場面の数: { home: { have, total }, brief: …, review: …} */
export function coverage(c) {
  const out = {};
  for (const g of GROUP_KEYS) { const keys = groupKeys(g); out[g] = { have: keys.filter((k) => c && c.set && Array.isArray(c.set[k]) && c.set[k].length).length, total: keys.length }; }
  return out;
}
/**
 * AIに渡す文: その束の場面ぜんぶの台詞を「場面の名前: 台詞」で1行ずつ。voice = 足した性格(voiceOfの形)。
 * v0.77: groupにALL_GROUPを渡すとぜんぶの束を1つの文で頼む(場面ごとの個数は行の末尾の【】)。作品のキャラクター(role.source)は
 * 「やさしく前向きに・命令や否定は使わない」の決まりを外し、そのキャラクターらしさを優先してもらう(再現度のため)
 */
export const ALL_GROUP = 'all';
export function personaPrompt(group, name, voice, role = null, opts = {}) {
  const all = group === ALL_GROUP, g = GROUPS[group];
  if (!g && !all) return '';
  const keys = all ? GROUP_KEYS.flatMap((x) => groupKeys(x)) : groupKeys(group);
  const per = (k) => GROUPS[SCENES[k].g].per;
  const total = keys.reduce((a, k) => a + per(k), 0);
  // v0.78: opts.avoid = その性格がもう持っている台詞を「これとは別の言い回しで」と添える(場面ごとに新しい数個)
  const had = opts && opts.avoid ? keys.flatMap((k) => ownLines(voice, k).slice(-(capOf(k) > CUSTOM_PER ? AVOID_MAX : AVOID_PER)).map((s) => `${k}: ${s}`)) : [];
  return [
    writerHead(name, voice, role),
    '',
    all ? `次の${keys.length}の場面でこのキャラクターが言う台詞を書いてください。個数は場面ごとに違い、場面の行の末尾の【】に書いてあります(ぜんぶで${total}行)。途中で止めず、最後の場面まで書いてください。`
      : `次の${keys.length}の場面でこのキャラクターが言う台詞を、場面ごとに${g.per}個ずつ書いてください(ぜんぶで${total}行)。`,
    '',
    '書き方:',
    '・1行に1つ。「場面の名前: 台詞」の形で書く(例: hello: やあ、待ってたよ。)。場面の名前は下の英字をそのまま使う。',
    '・番号・かぎかっこ・説明・前置き・あとがきは付けない。',
    `・1つは60字まで。${all || g.per > 1 ? '同じ場面の台詞は言い回しを変える。' : ''}`,
    '・{n}のような{ }の差し込みは、その場面に書いてあるものだけを、そのままの形で使う。「必ず」とあるものは必ず入れる。',
    '・あとで何度も使い回すので、日付・時刻・タスクの名前などの「その場だけの事実」は入れない。',
    role && role.source ? '・このキャラクターらしさをいちばん大事にする。ぶっきらぼう・皮肉・命令口調・そっけなさも、そのキャラクターらしければそのまま書く(相手を本気で傷つける言い方だけは避ける)。' : '・やさしく前向きな言い方にする。命令や否定の言い方は使わない。',
    customRole(role) ? worldRule(role) : '・書庫の灯り、棚、しおり、絵の扉など大図書館の言葉は、性格に合えば使う。',
    ...sourceRule(role), ...sampleRule(role),
    '',
    '場面:',
    ...keys.map((k) => {
      const sc = SCENES[k], vs = Object.keys(sc.v || {});
      return `${k} = ${(customRole(role) && sc.wn) || sc.when}${vs.length ? `。差し込み: ${vs.map((v) => `{${v}}=${sc.v[v]}${(sc.need || []).includes(v) ? '・必ず' : ''}`).join(' / ')}` : ''}${all ? `【${per(k)}個】` : ''}`;
    }),
    ...(had.length ? ['', AVOID_HEAD, ...had] : []),
  ].join('\n');
}
/** AIの返事 → {場面: [台詞] }(行ごとに検査・場面ごとにCUSTOM_PER個まで・重複は1つ)。groupを渡せばその束の場面だけ */
export function parsePersona(text, group = null) {
  const out = {};
  for (const row of String(text || '').split(/\r?\n/)) {
    const m = /^[\s\-*・●>`#\d.)、]*([a-z][a-z_]*)`?\s*[:：=|｜]\s*(.+)$/.exec(row);
    if (!m || !SCENES[m[1]] || (group && SCENES[m[1]].g !== group)) continue;
    const s = cleanPersonaLine(m[2], m[1]), list = out[m[1]] || [];
    if (s && !list.some((x) => dupKey(x) === dupKey(s)) && list.length < capOf(m[1])) { list.push(s); out[m[1]] = list; }
  }
  return out;
}
// ---- キャラクターをAIに調べてもらう(v0.77・F24-24・実機FB「既存のゲームなどのキャラクターを設定しても再現度が低い。事前の情報収集もAIに任せたい」)----
// researchPrompt(調査を頼む文)→ 好きなAI(検索のできるGeminiなど)→ 返事をparseProfile → applyProfileでキャラクター(作品・肩書き・世界・台詞の例)と性格(名前・説明・土台)を1回で作る
export const PROFILE_FIELDS = Object.freeze(['名前', '作品', '肩書き', '世界', '性格の名前', '性格と口調', '土台', '台詞の例']);
/** 調査を頼む文。name(必須)とsource(作品の名前・分かれば) */
export function researchPrompt(name, source = '') {
  const nm = cleanName(name), src = typeof source === 'string' ? source.replace(/\s+/g, ' ').trim().slice(0, SOURCE_MAX) : '';
  if (!nm) return '';
  return [
    'ゲーム・アニメ・小説などのキャラクターを、時間管理アプリの案内役(利用者に話しかけるアシスタント)として再現するための資料を作ってください。',
    '',
    `調べるキャラクター: 「${nm}」${src ? `(作品「${src}」)` : ''}`,
    '・検索が使えるなら使い、公式の情報(公式サイト・作中の台詞・公式の紹介文)を優先して調べてください。',
    '・分からないことは推測で埋めず、その項目を短くしてください。同じ名前のキャラクターがいくつもあるときは、いちばん有名なものを選び、「作品」にその名前を書いてください。',
    '',
    '下の8項目だけを、この順で答えてください。前置き・あとがき・出典の一覧・見出しや太字などの飾りは付けません。各項目は「項目名: 内容」の形で、行の頭から書きます。',
    '',
    `名前: アプリでの呼び名(${NAME_MAX}字まで。ふつうはキャラクターの名前)`,
    `作品: 作品の正式な名前(${SOURCE_MAX}字まで)`,
    `肩書き: 作品の中での立場や役割(${TITLE_MAX}字まで。例: 騎士団の副団長)`,
    `世界: 作品の舞台と、その中でこのキャラクターがどんな所で何をしているか(${WORLD_MAX}字まで・改行なしの1段落)`,
    `性格の名前: 性格をひとことで(${LABEL_MAX}字まで。例: 皮肉屋の天才)`,
    `性格と口調: 次のことを${HINT_MAX}字までで、改行なしの1段落で。一人称 / 相手(利用者)の呼び方 / 語尾と口ぐせ / 敬語かくだけた口調か / 性格と価値観 / 相手との距離感(励まし方・たしなめ方)/ 好きなもの・こだわり / このキャラクターが言わなそうなこと`,
    '土台: bright(明るく軽め)/ polite(ていねい)/ cool(ぶっきらぼう)のうち、いちばん近いもの1つ(英字で)',
    '台詞の例:',
    `- (このキャラクターらしい台詞を${SAMPLE_MAX}個。1行に1つ・1つ${SAMPLE_LEN}字まで。作中の台詞か、それに近い言い回しで。あいさつ・励まし・ねぎらい・たしなめる・雑談・別れ際など、場面をばらけさせる)`,
  ].join('\n');
}
/**
 * 調査の返事 → { name, source, title, world, label, hint, base, samples[] }(見つかった項目だけ・上限で切る)。
 * 「項目名: 内容」の行で項目が始まり、次の項目名の行までその項目の続き(世界 / 性格と口調は1段落につなぐ・台詞の例は1行に1つ)。
 * 見出しや太字(## ・ ** ・ - )が付いていても拾う。名前・性格と口調・台詞の例のどれも無ければnull
 */
export function parseProfile(text) {
  const KEY = {名前: 'name', 作品: 'source', 肩書き: 'title', 世界: 'world', 性格の名前: 'label', 性格と口調: 'hint', 土台: 'base', 台詞の例: 'samples' };
  const re = new RegExp(`^[\\s\\-*#・>●\\d.)]*[*_\`【\\[]*(${PROFILE_FIELDS.join('|')})[*_\`】\\]]*\\s*(?:[:：][*_]*\\s*(.*))?$`);
  const raw = {};
  let cur = null;
  for (const row of String(text || '').split(/\r?\n/)) {
    const m = re.exec(row);
    if (m) { cur = KEY[m[1]]; raw[cur] = raw[cur] || []; if (m[2] && m[2].trim()) raw[cur].push(m[2].trim()); continue; } // 項目名のすぐあとが「:」か行の終わりのときだけ項目の始まり
    if (cur && row.trim() && !/^[\s\-*_=]+$/.test(row)) raw[cur].push(row.trim());
  }
  const one = (k, max) => (raw[k] || []).join(' ').replace(/[*_`]+/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
  const out = {};
  const put = (k, v) => { if (v && v.length) out[k] = v; };
  put('name', one('name', 60).replace(/^[「『"]+|[」』"]+$/g, '').replace(/[(（].*$/, '').trim().slice(0, NAME_MAX));
  put('source', one('source', 200).replace(/^[「『"]+|[」』"]+$/g, '').slice(0, SOURCE_MAX));
  put('title', one('title', TITLE_MAX));
  put('world', one('world', WORLD_MAX));
  put('label', one('label', 60).replace(/^[「『"]+|[」』"]+$/g, '').slice(0, LABEL_MAX));
  put('hint', one('hint', HINT_MAX));
  const b = one('base', 60);
  if (b) out.base = /polite|ていねい|丁寧/i.test(b) ? 'polite' : /cool|ぶっきらぼう|クール/i.test(b) ? 'cool' : 'bright';
  const sm = (raw.samples || []).map((x) => x.replace(/[*_`]+/g, '')), marked = sm.filter((x) => /^[-・●\d「『"]/.test(x)); // 印の付いた行があればその行だけ(あとがきの文を例にしない)
  put('samples', cleanSamples(marked.length ? marked : sm));
  return out.name || out.hint || out.samples ? out : null;
}
/**
 * 調査の結果を取り込む。newIdを渡せば新しいキャラクター(その名前で足して替える)、無ければいま選んでいるキャラクターに上書き(返事に無い項目はそのまま)。
 * 性格(label / hintがあるとき): 新しいキャラクターかいまが内蔵の口調ならcustomIdで足す・いまが足した性格ならそれを直す(台詞は残る)。
 * 戻り値{ buddy, persona: 'new' | 'updated' | 'full'(性格がいっぱい)| 'none' } / 足せなければnull
 */
export function applyProfile(b, p, { newId = null, customId = null } = {}) {
  if (!p || typeof p !== 'object') return null;
  let next = normalizeBuddy(b);
  if (newId) { next = addChar(next, newId, p.name || ''); if (!next) return null; }
  const id = next.cur;
  const patch = {};
  for (const k of ['name', 'source', 'title', 'world', 'samples']) if (p[k] && p[k].length) patch[k] = p[k];
  next = patchChar(next, id, patch);
  let persona = 'none';
  const label = p.label || (p.hint ? (p.name || next.name) : '');
  if (label) {
    const mine = !newId ? next.custom.find((c) => c.id === next.tone) : null;
    if (mine) { next = patchCustom(next, mine.id, { label, ...(p.hint ? { hint: p.hint } : {}), ...(p.base ? { base: p.base } : {}) }); persona = 'updated'; }
    else { const added = addCustom(next, customId, { label, hint: p.hint || '', base: p.base || 'bright' }); if (added) { next = added; persona = 'new'; } else persona = 'full'; }
  }
  return { buddy: next, persona };
}

/**
 * 返事の台詞をいまの台詞に足す(v0.78・これまでは場面ごとに入れ替えていた): 似た台詞(dupKeyが同じ)は入れない・場面ごとの上限を超えたら古いものから外す。
 * 戻り値{ set(足した場面だけ・patchCustomにそのまま渡せる), added(入った数), dup(似ていて入れなかった数) }
 */
export function mergeSet(oldSet, newSet) {
  const o = oldSet && typeof oldSet === 'object' ? oldSet : {}, n = newSet && typeof newSet === 'object' ? newSet : {};
  const set = {};
  let added = 0, dup = 0;
  for (const k of SCENE_KEYS) {
    const inc = Array.isArray(n[k]) ? n[k] : [];
    if (!inc.length) continue;
    const list = Array.isArray(o[k]) ? o[k].slice() : [], seen = new Set(list.map(dupKey));
    for (const s of inc) { const d = dupKey(s); if (seen.has(d)) { dup++; continue; } seen.add(d); list.push(s); added++; }
    set[k] = list.slice(-capOf(k));
  }
  return { set, added, dup };
}
/** 性格を足す。戻り値は新しいbuddy(口調をその性格に)。MAX_CUSTOM件を超えるか名前が空ならnull */
export function addCustom(b, id, { label, hint, base } = {}) {
  const cur = normalizeBuddy(b);
  if (cur.custom.length >= MAX_CUSTOM || cur.custom.some((c) => c.id === id)) return null;
  const custom = normalizeCustom([...cur.custom, { id, label, hint, base, set: {} }]);
  return custom.length > cur.custom.length ? normalizeBuddy({ ...cur, custom, chars: cur.chars.map((c) => (c.id === cur.cur ? { ...c, tone: id } : c)) }) : null; // 選んでいるキャラクターをその性格に
}
/** 足した性格を直す(patch = { label, hint, base, set }の一部)。setの中は場面ごとに置き換え([]でその場面を消す) */
export function patchCustom(b, id, patch = {}) {
  const cur = normalizeBuddy(b);
  return normalizeBuddy({ ...cur, custom: cur.custom.map((c) => (c.id !== id ? c : { ...c, ...patch, id, set: { ...c.set, ...(patch.set || {}) } })) });
}
/**
 * 台詞を一新する(v0.73・ユーザー要望「世界観を変えたときに台詞を一括で消せるように」): その口調(内蔵のidか足した性格のid)の覚えた台詞をぜんぶ消す。
 * 足した性格なら作ってもらった台詞(set)も空にする(性格そのもの・名前・説明は残る → 束のボタンで頼み直せる)
 */
export function resetLines(b, id) {
  const cur = normalizeBuddy(b);
  return normalizeBuddy({ ...cur, custom: cur.custom.map((c) => (c.id === id ? { ...c, set: {} } : c)), lines: cur.lines.filter((x) => x.t !== id) });
}
/** その口調の台詞の数{ made(作ってもらった分), learned(手帳で覚えた分) } */
export function lineCount(b, id) {
  const c = b && Array.isArray(b.custom) ? b.custom.find((x) => x.id === id) : null;
  return { made: c ? Object.values(c.set || {}).reduce((a, v) => a + (Array.isArray(v) ? v.length : 0), 0) : 0, learned: (b && Array.isArray(b.lines) ? b.lines : []).filter((x) => x.t === id).length };
}
/** 足した性格を消す(その性格で覚えた台詞も消え、その性格だったキャラクターの口調は土台に戻る) */
export function removeCustom(b, id) {
  const cur = normalizeBuddy(b), c = cur.custom.find((x) => x.id === id);
  return normalizeBuddy({ ...cur, custom: cur.custom.filter((x) => x.id !== id), chars: cur.chars.map((x) => (x.tone === id && c ? { ...x, tone: c.base } : x)) });
}

/**
 * ホームでのひとこと(状況から1つ・上にあるものほど優先)。
 * st = { min(実効の分), slot, open: { role: 'work' | 'drift' | 'rest' | 'other', min } | null, idleMin(作業時間帯の中で何も記録していない分 | null), due(今日までのタスクの数), habit(plan.habitNudgeInfo | null・v0.76),
 *        quest: { need, unread, done } | null, art: { need, next, name, allDone } | null, postcard: { place } | null, idleOn(声かけの設定), hint: { text }(次はこれのひとこと・v0.90) | null }
 * 戻り値{ key, text, mood }
 */
export function homeLine(st, tone = 'bright', seed = 0, lines = []) {
  const s = st || {};
  const sd = (key) => (typeof seed === 'function' ? seed(key) : seed); // v0.91: 場面ごとに言い回しの番号を進められるように(seedは数か(場面) => 数)
  const mk = (key, mood, vars = {}) => ({ key, mood, text: say(key, tone, vars, sd(key), learned(lines, key, tone)) });
  if (s.stage && s.stage.urgent && s.stage.key) return mk(s.stage.key, 'worry', s.stage.vars || {}); // v0.106・F32: 出る時刻が近い / 過ぎた(いちばん先に言う)
  if (s.postcard) return mk('postcard', 'happy', { place: s.postcard.place });
  if (s.quest && s.quest.unread > 0) return mk('unread', 'happy', { n: s.quest.unread });
  const o = s.open;
  if (o && o.role === 'drift' && o.min >= 20 && s.idleOn !== false) return mk('switch', 'worry', { min: o.min });
  if (o && o.role === 'work') {
    if (s.art && !s.art.allDone && s.art.next && s.art.next.pieces <= 3) return mk('working_art', 'work', { n: s.art.next.pieces, label: s.art.next.label, kind: s.art.name || '絵' });
    if (s.quest && !s.quest.done) return mk('working', 'work', { n: s.quest.need });
    return mk('hello', 'work');
  }
  if (o && o.role === 'rest') return mk('rest', 'base');
  const m = s.min || 0;
  if (m >= 1350 || m < 300) return mk('night', 'night');
  if (!o && s.idleOn !== false && s.idleMin != null && s.idleMin >= 45) return mk('idle', 'worry');
  if (!o && s.due > 0 && m >= 1020) return mk('due', 'worry', { n: s.due });
  return mk('hello', 'base');
}

/**
 * ホームで言えるコメントの一覧(v0.64・ユーザー要望「吹き出しをタップするとほかのコメントが出るように」): 先頭はhomeLine(いまいちばん言いたいこと)。
 * そのあとに、言える話題を足す(小説の続きまであと何分 / 絵の次の情報まであと何ピース / 今日までの期限 / あいさつ)。同じ場面は1つだけ。
 * 画面はタップのたびに次の話題へ進み、seedも進めるので、一巡したあとは言い回しが変わる。戻り値[{ key, text, mood }](1つ以上)
 */
export function homeLines(st, tone = 'bright', seed = 0, lines = []) {
  const s = st || {};
  const first = homeLine(s, tone, seed, lines);
  const out = [first];
  const sd = (key) => (typeof seed === 'function' ? seed(key) : seed);
  const add = (key, mood, vars = {}) => { if (!out.some((x) => x.key === key)) out.push({ key, mood, text: say(key, tone, vars, sd(key), learned(lines, key, tone)) }); };
  if (first.key === 'night') return out; // 夜はおやすみだけ
  // v0.76(ユーザー要望「◯◯はまだです。5分だけでも。のようなシステムの文はアシスタントに集約」): 習慣の声かけは2番目の話題に
  if (s.stage && s.stage.key) add(s.stage.key, 'base', s.stage.vars || {}); // v0.106・F32: 予定の手前の使える時間・新しい区切り(いまだけの話題なので2番目に)
  if (s.rpg && s.rpg.key) add(s.rpg.key, 'happy', s.rpg.vars || {}); // v0.102・F30-12: ステータスのLvが上がった次の日(うれしい知らせなので2番目に)
  if (s.month && s.month.key) add(s.month.key, s.month.key === 'month_done' ? 'happy' : 'base', s.month.vars || {}); // v0.115・F35: 今月の習慣(今日の分が済んだ / 月の初めにまだ決めていない)
  if (s.habit && s.habit.name) add(s.habit.kind === 'back' ? 'habit_back' : s.habit.kind === 'done' ? 'habit_done' : 'habit_left', s.habit.kind === 'done' ? 'happy' : s.habit.kind === 'left' ? 'worry' : 'base', { name: s.habit.name });
  if (s.sleep && s.sleep.key) add(s.sleep.key, s.sleep.key === 'sleep_good' ? 'happy' : 'worry', s.sleep.vars || {}); // v0.83・F26: 睡眠の声かけ(夜か、昨夜が短かった日)
  if (s.vocab && s.vocab.key) add(s.vocab.key, 'base', s.vocab.vars || {}); // v0.85・F27: 英単語の声かけ(復習がたまった日・夕方になってもまだの日)
  if (s.hint && s.hint.text && !s.open) add('next_hint', 'base', { text: s.hint.text }); // v0.90: 「次はこれ」についていま言えること(カードの青い文をやめてここへ)
  if (s.quest && !s.quest.done && !(s.quest.unread > 0) && first.key !== 'working') add('quest_wait', 'base', { n: s.quest.need });
  if (s.art && !s.art.allDone && s.art.next && first.key !== 'working_art') add('art_wait', 'base', { n: s.art.next.pieces, label: s.art.next.label, kind: s.art.name || '絵' });
  if (s.due > 0) add('due', 'worry', { n: s.due });
  add('hello', 'base');
  add('chat', 'base'); // v0.75: 日常のひとこと(数が多いので、持ち回りのたびに違う文になる)
  return out;
}

/**
 * 気づきをアシスタントの台詞にする材料(v0.65・ユーザー要望「今日の気づきは文字だけなので、キャラクターのコメントに統廃合」): insightsと同じ中身を、
 * 台詞の場面(key)と差し込み(vars)で返す。開いた段のぶんだけ・言えるものだけ。戻り値[{ key, vars, mood }]
 */
export function facts({ entries, settings, today, workMin, progress = null }) {
  const lv = levelOf(workMin);
  const can = (k) => lv.unlocked.includes(k);
  const out = [];
  if (progress && can('progress')) {
    const q = progress.quest, a = progress.art;
    if (q && !q.done) out.push(q.unread > 0 ? { key: 'unread', vars: { n: q.unread }, mood: 'happy' } : { key: 'quest_wait', vars: { n: q.need }, mood: 'base' });
    if (a && !a.allDone && a.next) out.push({ key: 'art_wait', vars: { n: a.next.pieces, label: a.next.label, kind: a.name || '絵' }, mood: 'base' });
  }
  const b = can('band') ? bestBand(entries, settings, today) : null;
  if (b) out.push({ key: 'ins_band', vars: { name: b.name, pct: Math.round(b.share * 100) }, mood: 'happy' });
  const w = can('week') ? weekDelta(entries, settings, today) : null;
  if (w) out.push({ key: w.diff >= 0 ? 'ins_week_up' : 'ins_week_down', vars: { avg: fmtMin(w.avg), diff: fmtMin(Math.abs(w.diff)) }, mood: w.diff >= 0 ? 'happy' : 'base' });
  const d = can('weekday') ? driftWeekday(entries, settings, today) : null;
  if (d) out.push({ key: d.today ? 'ins_weekday_today' : 'ins_weekday', vars: { day: DAY_JA[d.day], avg: fmtMin(d.avg) }, mood: 'worry' });
  const r = can('run') ? longestRun(entries, settings, today) : null;
  if (r) out.push({ key: 'ins_run', vars: { best: fmtMin(r.best), date: fmtMD(r.date) }, mood: 'happy' });
  return out;
}

/** 旅した土地のスタンプ: 完成した絵と写真を国ごとに。戻り値[{ country, n, last(最後に完成した題名 / 場所) }](多い順・同数なら先に行った順) */
export function stamps(doneWorks) {
  const by = new Map();
  for (const w of doneWorks || []) {
    const c = String((w && w.country) || '').replace(/[((].*$/, '').trim();
    if (!c) continue;
    const x = by.get(c) || { country: c, n: 0, last: '', order: by.size };
    x.n++; x.last = w.title || x.last;
    by.set(c, x);
  }
  return [...by.values()].sort((a, b) => b.n - a.n || a.order - b.order).map(({ country, n, last }) => ({ country, n, last }));
}

const TONE_HINT = Object.freeze({ bright: '明るく軽い、親しい友だちのような口調', polite: 'ていねいで物静かな口調', cool: '口数が少なくぶっきらぼうだが面倒見のよい口調' });
/**
 * 台詞を書いてもらう文の頭(v0.67.1・実機FB「モデルでこのリクエストに対する応答を提供できません」): 「あなたは◯◯です」となりきりを頼む形をやめ、
 * アプリの画面に出す台詞を書く仕事として頼む(端末のAIはなりきりの依頼や強い否定の言葉を断ることがある)。台詞を増やす / 性格を足すの両方で使う
 */
export function writerHead(name, tone, role = null) {
  const b = normalizeBuddy({ name });
  const how = tone && typeof tone === 'object' && !tone.builtin ? `「${tone.label}」${tone.hint ? `(${tone.hint})` : ''}` : TONE_HINT[baseOf(tone)];
  return [
    '時間管理アプリの画面に出す、案内役のキャラクターの短い台詞を書く仕事です。',
    customRole(role) ? `キャラクター: ${whoLine(role, b.name)}。${role.world ? `舞台: ${role.world}` : ''}` // v0.69: 肩書きと世界を決めたキャラクター(v0.75: 作品の名前も)
      : `キャラクター: 大図書館の見習い司書「${b.name}」。利用者の作業時間が書庫の灯りになる、という設定です。`,
    `話し方: ${how}`,
    ...sampleBlock(role),
  ].join('\n');
}
/** AI(F11・ショートカット)に渡す人格の一文。返事をキャラクターの声にする */
export function persona(name, tone, role = null) {
  const b = normalizeBuddy({ name });
  const head = customRole(role) ? `あなたは${whoLine(role, b.name)}です。${role.world ? `舞台は「${role.world.slice(0, 160)}」です。` : ''}図書館や書庫の話はこの舞台には出てきません。${role.samples && role.samples.length ? `口調の手本は次の台詞です: ${role.samples.slice(0, 5).map((s) => `「${s}」`).join('')}。` : ''}` // v0.69: 肩書きと世界を決めたキャラクター
    : `あなたは大図書館の見習い司書「${b.name}」です。相手の作業時間が書庫の灯りになります。`;
  if (tone && typeof tone === 'object' && !tone.builtin) return `${head}あなたの性格と口調は「${tone.label}」${tone.hint ? `(${tone.hint.slice(0, 300)})` : ''}です。この性格と口調で答えてください。`; // v0.77: 説明が長くなったので、会話に渡す分は300字まで(台詞を頼む文にはぜんぶ入る) // v0.67: 足した性格
  return `${head}${TONE_HINT[baseOf(tone)]}で答えてください。`;
}
