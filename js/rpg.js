// merihari ─ rpg.js: ステータス(v0.98・F30・試作・任意・FEATURES.RPG で隔離。v0.99 で 成長を アビリティの形に)。すべて純関数。何も import しない。
// ユーザー要望(2026-11-24・試作): 「RPG のように、今日の行動や タスクの進みから 自分の能力(スキル)を レベルアップ。研究や バイトを がんばると
// HP(体の体力)や MP(心の耐える力)が 減り、睡眠で HP と MP、ゲームで MP が 回復。自分のアバターを 育てる形でも、今週の習慣を 象徴するキャラを 自動で 作る形でも。
// ただし 既存の設計や UI は 崩さず、サブ機能の 1 つとして」。
// 方針: **何も 保存しない**(レベルも HP / MP も 称号も、記録・タスクから そのつど 計算する)。だから 同期の形は 変わらず、式を 直せば 過去の分も そろって 変わる。
//   記録を 足す操作は 増やさない(いつもの記録が そのまま 伸びに なる)。数字と 名前だけを 出し、はげましや 注意の文は 書かない。
// 成長(v0.99・ユーザー要望「スキルを カテゴリそのままに するのではなく、RPG の アビリティ風に。Habitica や Life RPG を 参考に」+ 示された ゲームの設定):
//   基本アビリティ 5 つ(力・耐久・器用・敏捷・魔力)が 行動で 伸び、値は 0〜999 を I〜S の 10 段(100 ごと)で 書く(1000〜 は SS・1100〜 は SSS)。
//   Lv は「どれかが D(500)以上」+「その日に 偉業(作業 6 時間 か タスク 5 件)」で 1 つ 上がり、アビリティは 0 に 戻る(その Lv で いちばん 伸びたものが 発展アビリティに 残る)。
//   上がるのは 次の日の 更新(日が 変わったとき)。スキルは 記録の 積み重ねで 身につき、そのあとも I〜S と 育つ(SKILLS・v0.100)。今週の試練(TRIALS から 週替わりで 3 つ・v0.100)を 果たした日も 偉業。どれも 保存せず、記録を 日付の順に たどって 出す。
// HP / MP(0〜100): 直近 7 日の記録を 時間の順に たどって 出す。1 時間あたりの 増減は RATES(記録の 種類ごと)。
export const ABILITIES = Object.freeze([{ key: 'str', name: '力' }, { key: 'end', name: '耐久' }, { key: 'dex', name: '器用' }, { key: 'agi', name: '敏捷' }, { key: 'mag', name: '魔力' }]);
/** 何で 伸びるか(シートの 行の下に 出す) */
export const ABILITY_HINT = Object.freeze({ str: '体の作業・運動', end: '睡眠・習慣', dex: 'タスクの完了・趣味', agi: '期限までの完了・午前の作業', mag: '頭の作業' });
export const RANKS = 'IHGFEDCBAS';
export const RANK_UP = 500;                    // D: ここに 届くと Lv が 上がる 資格
export const FEAT_WORK = 360, FEAT_TASKS = 5;   // 偉業: 1 日に 作業 6 時間 か タスク 5 件(v0.100: 今週の試練を 果たした日も 偉業)
/** 伸び方: 記録 30 分で 1(運動は 15 分で 1)・睡眠 1 時間で 1(1 日 8 時間まで)・習慣の印 2・タスクの完了 4(器用)・期限までの完了 4(敏捷) */
export const GAIN = Object.freeze({ min: 30, sportMin: 15, sleepMin: 60, sleepCap: 480, habit: 2, task: 4, onTime: 4 });
/** 発展アビリティ(その Lv で いちばん 伸びた 基本アビリティから) */
export const DEV = Object.freeze({ str: '剛体', end: '不屈', dex: '多芸', agi: '先手', mag: '探究' });
/**
 * スキル(記録の 積み重ねで 身につく): have が need に 届くと 発現(ランク I)。
 * v0.100(ユーザー判断「次第に すべて 満たして 新鮮さが なくなりそう → ランクを 付ける」): そのあとも need × SKILL_MULT ごとに H・G … S と 育つ(基本アビリティと 同じ 文字)
 */
export const SKILL_MULT = Object.freeze([1, 2, 3, 5, 7, 10, 14, 20, 30, 50]);
export const SKILLS = Object.freeze([
  { id: 'dawn', name: '夜明けの一番手', desc: '朝 9 時より前に 作業を 始めた日', need: 10, unit: '日' },
  { id: 'moon', name: '月下の集中', desc: '22 時からの 作業', need: 20, unit: '時間' },
  { id: 'chain', name: '連日踏破', desc: '続けて 作業を 記録した日数(最長)', need: 7, unit: '日' },
  { id: 'long', name: '長詠唱', desc: '1 回 2 時間以上の 作業の記録', need: 10, unit: '回' },
  { id: 'promise', name: '先約履行', desc: '期限までに 済ませた タスク', need: 30, unit: '件' },
  { id: 'sleep', name: '安眠の加護', desc: '7 時間以上 寝た日', need: 20, unit: '日' },
  { id: 'habit', name: '型の継承', desc: '習慣の印', need: 50, unit: 'つ' },
  { id: 'dual', name: '二刀流', desc: '2 番目に 長い カテゴリの 時間', need: 20, unit: '時間' },
  { id: 'trial', name: '試練踏破', desc: '果たした 今週の試練', need: 3, unit: 'つ' },
]);
/** スキルのランク(純関数): { rank(まだなら null), prev(いまの段の 始まり), next(次の段。S なら null) } */
export function skillRank(have, need) {
  const h = Number.isFinite(have) ? have : 0, n = SKILL_MULT.filter((m) => h >= need * m).length;
  return { rank: n ? RANKS[n - 1] : null, prev: n ? need * SKILL_MULT[n - 1] : 0, next: n < SKILL_MULT.length ? need * SKILL_MULT[n] : null };
}

/**
 * 魔法(v0.102・ユーザー要望「魔法の枠を 入れてほしい」): 枠は 3 つ。いちばん 時間を かけてきた カテゴリ(作業・趣味・運動)が、合わせて MAGIC_NEED 時間に 届くと 魔法として 発現する。
 * 名前は「カテゴリの名前・型」(型は 記録の種類から: MAGIC_FORM。自前の名前)。ランクは スキルと 同じ 上がり方(need × SKILL_MULT)。保存しない(時間の 多い順に 枠へ 入るので、入れ替わることも ある)。
 */
export const MAGIC_SLOTS = 3, MAGIC_NEED = 20;
export const MAGIC_FORM = Object.freeze({ mind: '探究の灯', body: '剛力の型', sport: '疾風の歩', play: '遊心の調べ' });
export const magicName = (catName, cls) => `${String(catName || '').trim() || '無銘'}・${MAGIC_FORM[cls] || MAGIC_FORM.mind}`;
/**
 * 魔法の枠(純関数): cats = [{ id, min, cls, today }](時間の 多い順)。
 * 戻り値 { slots:[{ id, cls, hours, today(今日の分), rank, prev, next }](発現したもの・3 つまで), cand:{ id, cls, hours, need } | null(次に 発現しそうな カテゴリ), empty(空きの枠の数) }
 */
export function magic(cats, slots = MAGIC_SLOTS, need = MAGIC_NEED) {
  const list = (Array.isArray(cats) ? cats : []).filter((c) => c && c.min > 0).sort((a, b) => b.min - a.min);
  const got = list.filter((c) => c.min >= need * 60).slice(0, slots).map((c) => { const hours = Math.floor(c.min / 60), r = skillRank(hours, need); return { id: c.id, cls: c.cls || 'mind', hours, today: c.today || 0, rank: r.rank, prev: r.prev, next: r.next }; });
  const c = got.length < slots ? list.find((x) => x.min < need * 60) : null;
  return { slots: got, cand: c ? { id: c.id, cls: c.cls || 'mind', hours: Math.floor(c.min / 60), need } : null, empty: slots - got.length };
}

/** 1 週間ぶんの 集計(月曜はじまり)。addWeek で 1 日ずつ 足す */
export const newWeek = () => ({ mind: 0, body: 0, sport: 0, play: 0, sleep: 0, rest: 0, work: 0, morning: 0, night: 0, long: 0, done: 0, onTime: 0, checks: 0, workDays: 0, earlyDays: 0, sleepDays: 0, solidDays: 0, stepDays: 0, calmDays: 0, tidyDays: 0, maxWork: 0, streak: 0, run: 0, prev: null, cats: {} });
/** その日の集計 o(growth の中の 1 日ぶん)を 週に 足す。d = 日の通し番号 */
export function addWeek(w, o, d = 0) {
  for (const k of ['mind', 'body', 'sport', 'play', 'sleep', 'rest', 'work', 'morning', 'night', 'long', 'done', 'onTime', 'checks']) w[k] += o[k] || 0;
  if (o.work > 0) { w.workDays++; w.run = w.prev != null && d - w.prev === 1 ? w.run + 1 : 1; w.prev = d; w.streak = Math.max(w.streak, w.run); }
  if (o.early) w.earlyDays++;
  if (o.sleep >= 420) w.sleepDays++;
  if (o.work >= 180) w.solidDays++;
  if (o.work >= 30) w.stepDays++;
  if (o.any && (o.drift || 0) <= 60) w.calmDays++;
  if (o.done >= 3) w.tidyDays++;
  w.maxWork = Math.max(w.maxWork, o.work || 0);
  for (const [id, m] of Object.entries(o.cats || {})) w.cats[id] = (w.cats[id] || 0) + m;
  return w;
}
const catsOver = (w, min) => Object.values(w.cats).filter((m) => m >= min).length;
/**
 * 今週の試練の 一覧(v0.100・ユーザー要望「週替わりの 課題。種類は 多い方が 楽しい」): 毎週 この中から 3 つ(pickTrials)。その週(月〜日)の記録だけで 見る。
 * val(週の集計)が need に 届くと 果たした扱い。hour = 時間で 数えるもの(小数 1 けたで 出す)
 */
export const TRIALS = Object.freeze([
  { id: 'morning', name: '朝駆け', desc: '12 時より前に 始めた 作業', need: 5, unit: '時間', hour: true, val: (w) => w.morning / 60 },
  { id: 'night', name: '夜警', desc: '22 時からの 作業', need: 3, unit: '時間', hour: true, val: (w) => w.night / 60 },
  { id: 'attend', name: '皆勤', desc: '作業を 記録した日', need: 6, unit: '日', val: (w) => w.workDays },
  { id: 'chant', name: '大詠唱', desc: '2 時間以上の 作業の記録', need: 4, unit: '回', val: (w) => w.long },
  { id: 'hunt', name: '討伐', desc: 'タスクの完了', need: 8, unit: '件', val: (w) => w.done },
  { id: 'first', name: '先手必勝', desc: '期限までに 済ませた タスク', need: 5, unit: '件', val: (w) => w.onTime },
  { id: 'kata', name: '型稽古', desc: '習慣の印', need: 5, unit: 'つ', val: (w) => w.checks },
  { id: 'rest7', name: '快眠', desc: '7 時間以上 寝た日', need: 5, unit: '日', val: (w) => w.sleepDays },
  { id: 'explore', name: '知の探索', desc: '頭の作業', need: 20, unit: '時間', hour: true, val: (w) => w.mind / 60 },
  { id: 'forge', name: '鍛錬', desc: '体の作業と 運動', need: 4, unit: '時間', hour: true, val: (w) => (w.body + w.sport) / 60 },
  { id: 'leisure', name: '余暇の達人', desc: '趣味', need: 3, unit: '時間', hour: true, val: (w) => w.play / 60 },
  { id: 'vanguard', name: '一番手', desc: '朝 9 時より前に 作業を 始めた日', need: 3, unit: '日', val: (w) => w.earlyDays },
  { id: 'solid', name: '堅陣', desc: '作業が 3 時間以上の日', need: 5, unit: '日', val: (w) => w.solidDays },
  { id: 'march', name: '大遠征', desc: '作業の 合計', need: 30, unit: '時間', hour: true, val: (w) => w.work / 60 },
  { id: 'many', name: '多芸多才', desc: '作業や 趣味を 記録した カテゴリ', need: 4, unit: 'つ', val: (w) => catsOver(w, 1) },
  { id: 'pierce', name: '一点突破', desc: '1 日の 作業の 最長', need: 8, unit: '時間', hour: true, val: (w) => w.maxWork / 60 },
  { id: 'heal', name: '養生', desc: '睡眠の 合計', need: 45, unit: '時間', hour: true, val: (w) => w.sleep / 60 },
  { id: 'breath', name: '息抜き', desc: '休憩の記録', need: 2, unit: '時間', hour: true, val: (w) => w.rest / 60 },
  { id: 'calm', name: '節制', desc: 'ダラダラが 1 時間以内の日(記録の ある日)', need: 5, unit: '日', val: (w) => w.calmDays },
  { id: 'both', name: '文武両道', desc: '頭の作業 10 時間と 体の作業・運動 2 時間', need: 100, unit: '%', val: (w) => Math.min(100, w.mind / 6, (w.body + w.sport) / 1.2) },
  { id: 'tidy', name: '片づけ', desc: 'タスクを 3 件 済ませた日', need: 2, unit: '日', val: (w) => w.tidyDays },
  { id: 'combo', name: '連撃', desc: '続けて 作業を 記録した日数', need: 5, unit: '日', val: (w) => w.streak },
  { id: 'twin', name: '二兎', desc: '3 時間を こえた カテゴリ', need: 2, unit: 'つ', val: (w) => catsOver(w, 180) },
  { id: 'step', name: '小さな一歩', desc: '作業が 30 分以上の日', need: 7, unit: '日', val: (w) => w.stepDays },
]);
export const TRIALS_PER_WEEK = 3;
/** その日を含む週の 月曜(日の通し番号)。1970-01-01 は 木曜 */
export const monOf = (d) => d - ((((d + 4) % 7) + 6) % 7);
/** その週の試練 3 つ(純関数): 月曜の通し番号を 種に、いつも 同じ 3 つを えらぶ(端末が ちがっても 同じ) */
export function pickTrials(mon, n = TRIALS_PER_WEEK) {
  let x = (Math.imul((mon | 0) ^ 0x9e3779b9, 2654435761) >>> 0) || 1;
  const rnd = () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
  const pool = [...TRIALS], out = [];
  while (out.length < n && pool.length) out.push(pool.splice(Math.floor(rnd() * pool.length), 1)[0]);
  return out;
}
/** 試練の いまの進み(純関数): { id, name, desc, need, unit, have(出す数), got } */
export function trialState(tr, w) {
  const v = tr.val(w), got = v >= tr.need;
  return { id: tr.id, name: tr.name, desc: tr.desc, need: tr.need, unit: tr.unit, have: got ? tr.need : tr.hour ? Math.floor(v * 10) / 10 : Math.floor(v), rate: Math.max(0, Math.min(1, v / tr.need)), got };
}
export const VITAL_DAYS = 7, VITAL_START = 70, LONG_GAP = 180;
/** 記録の種類ごとの 1 時間あたりの増減 [HP, MP]。none = 起きていて 記録の無い時間・blank = 記録の無い 3 時間以上(寝ていたか 休んでいたと みなして 少し 回復) */
// v0.108(実機FB「HPやMPが100で停滞しがち。睡眠が5時間なら回復しきらないはず・決まった作業を8時間やれば大抵MPは0」): 動きを大きくした。
//   目安: 7時間半 眠ると HP +75・MP +82(1日ぶんを取り戻す)。5時間だと HP +50・MP +55 で、戻りきらない。頭の作業8時間で MP −88。起きている間は 何をしていても HPが減る(17時間で −50〜−70)
export const RATES = Object.freeze({
  mind: [-4.5, -11],  // 頭を使う作業(研究・授業・英語 など)
  body: [-9, -5],     // 体を使う作業(バイト・家事 など)
  sleep: [10, 11],
  rest: [2, 6],
  play: [-2, 8],      // 趣味・ゲーム
  sport: [-10, 6],    // 運動
  drift: [-3, 1],     // ダラダラ
  move: [-5, -2],     // 移動
  life: [-3, 0],      // 生活(食事・風呂 など)
  none: [-4, -1.5],
  blank: [1.5, 1.5],
});
export const CLASS_LABELS = Object.freeze({ mind: '頭の作業', body: '体の作業', sleep: '睡眠', rest: '休憩', play: '趣味', sport: '運動', drift: 'ダラダラ', move: '移動', life: '生活', none: '記録なし', blank: '記録なし(3時間〜)' });
const BODY_RE = /バイト|家事|掃除|洗濯|料理|引っ越|現場/;
const SPORT_RE = /運動|筋トレ|ジム|スポーツ|ランニング|マラソン|ジョギング|散歩|ウォーキング|水泳|ヨガ|サッカー|テニス|野球|バスケ|ダンス|登山/;
const MOVE_RE = /移動|通勤|通学/;
const hm = (s) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s ?? '')); return m ? +m[1] * 60 + +m[2] : null; };
const dayNum = (key) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key ?? '')); return m ? Math.round(Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000) : null; };
const alive = (x) => !!x && typeof x === 'object' && !x.deletedAt;
const clamp = (v) => Math.max(0, Math.min(100, v));

/**
 * 記録の種類(純関数): cat = { id, name, kind }(カテゴリ)・role = { work, drift, rest }(その記録の 数え方)。
 * 体を使うか どうかは カテゴリの名前から 見立てる(バイト・家事 = 体 / 運動・筋トレ = 運動)。当たらなければ 作業は「頭」、作業いがいは「趣味」。
 */
export function classify(cat, role) {
  const id = cat?.id, name = String(cat?.name || ''), r = role || {};
  if (id === 'sleep' || /^睡眠|^仮眠|昼寝/.test(name)) return 'sleep';
  if (r.rest) return 'rest';
  if (r.drift) return 'drift';
  if (SPORT_RE.test(name)) return 'sport';
  if (r.work) return BODY_RE.test(name) ? 'body' : 'mind';
  if (id === 'transit' || MOVE_RE.test(name)) return 'move';
  if (cat?.kind === 'life' || id === 'life') return 'life';
  return 'play';
}
/** スキルに 数える種類か(作業・趣味・運動) */
export const isSkill = (cls) => cls === 'mind' || cls === 'body' || cls === 'play' || cls === 'sport';

/** ランクの 文字(純関数): 0〜99 = I … 900〜999 = S・1000〜 = SS・1100〜 = SSS */
export function rankOf(v) {
  const x = Math.max(0, Math.floor(Number.isFinite(v) ? v : 0));
  return x >= 1100 ? 'SSS' : x >= 1000 ? 'SS' : RANKS[Math.floor(x / 100)];
}
/** 同じ Lv の中での 位置(純関数): 基本アビリティの 合計が 500 未満 = ロー・1000 未満 = ミッド・それ以上 = ハイ */
export const tierOf = (total) => (total >= 1000 ? 'ハイ' : total >= 500 ? 'ミッド' : 'ロー');

/**
 * 記録を 時間の順の 区間に(純関数): [{ a, b, cls, date, catId }](a・b は base の日の 0:00 からの 分)。
 * classOf(entry) → 種類。記録中(end が null)は nowAbs まで。重なりは 後の記録を 優先して 前を 切る。from より前・nowAbs より後は 切る。
 */
export function spans(entries, baseDate, nowAbs, classOf, from = 0) {
  const b0 = dayNum(baseDate), out = [];
  if (b0 == null) return out;
  for (const e of Object.values(entries || {})) {
    if (!alive(e)) continue;
    const d = dayNum(e.date), s = hm(e.start); if (d == null || s == null) continue;
    const a = (d - b0) * 1440 + s, en = e.end == null ? null : hm(e.end);
    let b = en == null ? nowAbs : (d - b0) * 1440 + en;
    if (en == null && b - a > 1440) b = a; // 止め忘れ(24 時間を超える 記録中)は 数えない
    const x = Math.max(a, from), y = Math.min(b, nowAbs);
    if (y > x) out.push({ a: x, b: y, cls: classOf(e), date: e.date, catId: e.categoryId });
  }
  out.sort((p, q) => p.a - q.a || p.b - q.b);
  for (let i = 0; i < out.length - 1; i++) if (out[i].b > out[i + 1].a) out[i].b = Math.max(out[i].a, out[i + 1].a);
  return out.filter((x) => x.b > x.a);
}

/**
 * HP / MP(純関数): 直近 days 日の記録を たどる。today = 今日の日付・nowMin = いまの分。
 * 戻り値 { hp, mp, hp0, mp0(今日の 0:00 の値), today:[{ cls, min, hp, mp }](今日の 増減を 種類ごとに・時間の長い順), curve:[{ t, hp, mp }](今日の 動き) }
 */
export function vitals(entries, today, nowMin, classOf, { days = VITAL_DAYS, start = VITAL_START } = {}) {
  const t0 = dayNum(today); if (t0 == null) return { hp: start, mp: start, hp0: start, mp0: start, today: [], curve: [] };
  const baseKey = new Date((t0 - days) * 86400000).toISOString().slice(0, 10);
  const nowAbs = days * 1440 + Math.max(0, nowMin), todayAbs = days * 1440;
  const list = spans(entries, baseKey, nowAbs, classOf);
  let hp = start, mp = start, hp0 = null, mp0 = null, at = 0;
  const by = {}, curve = []; // curve(v0.99.1): 今日の 0:00 からの HP / MP の 動き [{ t(分), hp, mp }](線の もと)
  const run = (a, b, cls) => {
    if (b <= a) return;
    if (a < todayAbs && b > todayAbs) { run(a, todayAbs, cls); run(todayAbs, b, cls); return; }
    if (a >= todayAbs && hp0 == null) { hp0 = hp; mp0 = mp; curve.push({ t: 0, hp, mp }); }
    const r = RATES[cls] || RATES.none, h = (b - a) / 60, nh = clamp(hp + r[0] * h), nm = clamp(mp + r[1] * h);
    if (a >= todayAbs) { const o = by[cls] || (by[cls] = { cls, min: 0, hp: 0, mp: 0 }); o.min += b - a; o.hp += nh - hp; o.mp += nm - mp; curve.push({ t: b - todayAbs, hp: nh, mp: nm }); }
    hp = nh; mp = nm;
  };
  const gap = (a, b) => run(a, b, b - a >= LONG_GAP ? 'blank' : 'none');
  for (const s of list) { if (s.a > at) gap(at, s.a); run(Math.max(s.a, at), s.b, s.cls); at = Math.max(at, s.b); }
  if (nowAbs > at) gap(at, nowAbs);
  if (hp0 == null) { hp0 = hp; mp0 = mp; }
  const rd = (v) => Math.round(v);
  return { hp: rd(hp), mp: rd(mp), hp0: rd(hp0), mp0: rd(mp0), today: Object.values(by).map((o) => ({ cls: o.cls, min: o.min, hp: rd(o.hp), mp: rd(o.mp) })).sort((p, q) => q.min - p.min), curve };
}

/**
 * 成長(純関数): これまでの ぜんぶの記録と タスクを 日付の順に たどる。classOf(entry) → 種類・workOf(entry) → 作業に 数えるか。
 * 戻り値 { lv, tier, total, abilities:[{ key, name, value, rank, today }], top, ready(どれかが D 以上), featToday, dev:[{ key, name, n }], ups:[{ date, lv, top }],
 *          skills:[{ id, name, desc, need, unit, have, got, rank, prev, next }], trials:[{ id, name, desc, need, unit, have, rate, got }](今週の 3 つ), trialDaysLeft, owned:{ moods, jobs, trials:{ id: 回数 } }(集めた 二つ名・職業・果たした試練), cats:[{ id, min }](時間の 多い順) }
 */
export function growth(entries, tasks, today, nowMin, classOf, workOf, { trials = true } = {}) { // trials: false は テスト用(試練を 偉業に 数えない)
  const t0 = dayNum(today), days = {}, cat = {}, catCls = {};
  const day =(k) => days[k] || (days[k] = { mind: 0, body: 0, sport: 0, play: 0, sleep: 0, rest: 0, drift: 0, work: 0, morning: 0, night: 0, long: 0, early: false, any: false, done: 0, onTime: 0, checks: 0, cats: {} });
  if (t0 != null) for (const e of Object.values(entries || {})) {
    if (!alive(e)) continue;
    const d = dayNum(e.date), s = hm(e.start); if (d == null || s == null || d > t0) continue;
    const en = e.end == null ? (d === t0 ? nowMin : null) : hm(e.end); if (en == null) continue;
    const min = en - s; if (!(min > 0) || min > 1800) continue;
    const cls = classOf(e), w = !!workOf(e), o = day(e.date);
    o.any = true;
    if (cls === 'sleep') o.sleep += min; else if (isSkill(cls) || cls === 'rest' || cls === 'drift') o[cls] += min;
    if (w) { o.work += min; if (s < 720) o.morning += min; if (s >= 1320 || s < 240) o.night += min; if (min >= 120) o.long++; if (s >= 240 && s < 540) o.early = true; }
    if (w || isSkill(cls)) { cat[e.categoryId] = (cat[e.categoryId] || 0) + min; o.cats[e.categoryId] = (o.cats[e.categoryId] || 0) + min; if (isSkill(cls)) { const cc = catCls[e.categoryId] || (catCls[e.categoryId] = {}); cc[cls] = (cc[cls] || 0) + min; } }
  }
  if (t0 != null) for (const t of Object.values(tasks || {})) {
    if (!alive(t)) continue;
    if (typeof t.doneAt === 'string' && t.doneAt) { const k = localDay(t.doneAt); if (k <= today) { const o = day(k); o.done++; if (typeof t.deadline === 'string' && k <= t.deadline.slice(0, 10)) o.onTime++; } }
    for (const c of (Array.isArray(t.checks) ? t.checks : [])) if (typeof c === 'string' && dayNum(c) != null && c <= today) day(c).checks++;
  }
  const ab = { str: 0, end: 0, dex: 0, agi: 0, mag: 0 }, dev = {}, ups = [];
  const cnt = { dawn: 0, moon: 0, chain: 0, long: 0, promise: 0, sleep: 0, habit: 0, trial: 0 };
  let lv = 1, before = null, run = 0, prev = null;
  const ownMood = new Set(['free']), ownJob = new Set(['traveler']), cleared = {}; // 集めたもの(v0.101): 週の 過ごし方で 手に入る 二つ名と 職業・果たした試練の 回数
  let wkMon = null, wk = newWeek(), wkGot = new Set(), wkTrials = []; // 今週の試練: 週が 替わるたびに 集計と 3 つを 取り直す
  const topOf = () => ABILITIES.reduce((a, x) => (ab[x.key] > ab[a] ? x.key : a), ABILITIES[0].key);
  for (const k of Object.keys(days).sort()) {
    const o = days[k], d = dayNum(k);
    if (k === today) before = { ...ab };
    ab.mag += o.mind / GAIN.min;
    ab.str += o.body / GAIN.min + o.sport / GAIN.sportMin;
    ab.end += Math.min(o.sleep, GAIN.sleepCap) / GAIN.sleepMin + o.checks * GAIN.habit;
    ab.dex += o.done * GAIN.task + o.play / GAIN.min;
    ab.agi += o.onTime * GAIN.onTime + o.morning / GAIN.min;
    if (o.early) cnt.dawn++;
    cnt.moon += o.night; cnt.long += o.long; cnt.promise += o.onTime; cnt.habit += o.checks; if (o.sleep >= 420) cnt.sleep++;
    if (o.work > 0) { run = prev != null && d - prev === 1 ? run + 1 : 1; prev = d; cnt.chain = Math.max(cnt.chain, run); }
    const mon = monOf(d);
    if (mon !== wkMon) { wkMon = mon; wk = newWeek(); wkGot = new Set(); wkTrials = pickTrials(mon); }
    addWeek(wk, o, d);
    for (const tr of wkTrials) if (!wkGot.has(tr.id) && tr.val(wk) >= tr.need) { wkGot.add(tr.id); cnt.trial++; cleared[tr.id] = (cleared[tr.id] || 0) + 1; if (trials) o.featTrial = true; } // 試練を 果たした日は 偉業
    ownMood.add(weekMood(wk)); ownJob.add(weekJob(wk));
    if (k < today) { // 更新は 日が 変わったとき: 資格(D 以上)と その日の 偉業が そろえば Lv が 上がり、アビリティは 0 から
      const top = topOf();
      if (ab[top] >= RANK_UP && (o.work >= FEAT_WORK || o.done >= FEAT_TASKS || o.featTrial)) { lv++; dev[top] = (dev[top] || 0) + 1; ups.push({ date: k, lv, top }); for (const x of ABILITIES) ab[x.key] = 0; }
    }
  }
  if (!before) before = { ...ab };
  const curMon = t0 == null ? null : monOf(t0);
  if (wkMon !== curMon) { wk = newWeek(); wkGot = new Set(); wkTrials = curMon == null ? [] : pickTrials(curMon); } // 今週は まだ 記録が 無い
  const have = { ...cnt, moon: Math.floor(cnt.moon / 60), dual: Math.floor((Object.values(cat).sort((a, b) => b - a)[1] || 0) / 60) };
  const abilities = ABILITIES.map((x) => ({ key: x.key, name: x.name, value: Math.floor(ab[x.key]), rank: rankOf(ab[x.key]), today: Math.floor(ab[x.key]) - Math.floor(before[x.key]) }));
  const total = abilities.reduce((a, x) => a + x.value, 0), top = topOf(), td = days[today];
  const clsOf = (id) => Object.entries(catCls[id] || {}).sort((a, b) => b[1] - a[1])[0]?.[0] || 'mind'; // その カテゴリで いちばん 長い 種類(魔法の 型)
  const cats = Object.entries(cat).map(([id, min]) => ({ id, min, cls: clsOf(id), today: (td && td.cats[id]) || 0 })).sort((a, b) => b.min - a.min);
  return {
    magic: magic(cats),
    lv, tier: tierOf(total), total, abilities, top, ready: ab[top] >= RANK_UP, featToday: !!td && (td.work >= FEAT_WORK || td.done >= FEAT_TASKS || !!td.featTrial),
    dev: ABILITIES.filter((x) => dev[x.key]).map((x) => ({ key: x.key, name: DEV[x.key], n: dev[x.key] })), ups,
    skills: SKILLS.map((k) => { const h = have[k.id] || 0, r = skillRank(h, k.need); return { ...k, have: h, got: r.rank != null, rank: r.rank, prev: r.prev, next: r.next }; }),
    trials: wkTrials.map((tr) => trialState(tr, wk)), trialDaysLeft: curMon == null ? 0 : 6 - (t0 - curMon),
    owned: { moods: [...ownMood], jobs: [...ownJob], trials: cleared },
    cats,
  };
}
/** Lv が 上がった 知らせ(純関数・v0.102): 昨日の 終わりに 上がっていれば { lv, dev(残った 発展アビリティの名前) }、そうでなければ null(知らせるのは 上がった 次の日の 1 日だけ) */
export function lvUpOn(g, today) {
  const last = g && Array.isArray(g.ups) && g.ups.length ? g.ups[g.ups.length - 1] : null, t = dayNum(today), d = last ? dayNum(last.date) : null;
  return last && t != null && d != null && t - d === 1 ? { lv: last.lv, dev: DEV[last.top] || '' } : null;
}
/** ISO の時刻 → その端末の 日付(YYYY-MM-DD)。読めなければ 頭の 10 字 */
function localDay(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export const JOBS = Object.freeze({ sage: '賢者', warrior: '戦士', bard: '吟遊詩人', monk: '武闘家', knight: '魔法戦士', traveler: '旅人' });
export const MOODS = Object.freeze({ dawn: '朝焼けの', moon: '月夜の', steady: 'たゆまぬ', rested: 'よく眠る', free: '気ままな' });
/**
 * 今週のキャラクター(純関数): 直近 7 日の記録から 職業と 二つ名を 決める。
 *   職業: 頭の作業が 多い = 賢者 / 体の作業 = 戦士 / 頭と 体が どちらも 3 割以上 = 魔法戦士 / 趣味 = 吟遊詩人 / 運動 = 武闘家 / 合わせて 5 時間に 届かない = 旅人
 *   二つ名: 動いた日が 6 日以上 = たゆまぬ / 昼 12 時より前が 半分以上 = 朝焼けの / 20 時より後が 4 割以上 = 月夜の / 睡眠が 1 日 7 時間以上 = よく眠る / ほか = 気ままな
 * 戻り値 { job, mood, title, top(いちばん 長かった カテゴリの id・無ければ null), topMin, activeMin, days }
 */
export function character(entries, today, nowMin, classOf) {
  const t0 = dayNum(today);
  const empty = { job: 'traveler', mood: 'free', title: `${MOODS.free} ${JOBS.traveler}`, top: null, topMin: 0, activeMin: 0, days: 0 };
  if (t0 == null) return empty;
  const baseKey = new Date((t0 - 6) * 86400000).toISOString().slice(0, 10);
  const list = spans(entries, baseKey, 6 * 1440 + Math.max(0, nowMin), classOf);
  const by = { mind: 0, body: 0, play: 0, sport: 0 }, cat = {}, days = new Set();
  let sleepMin = 0, early = 0, late = 0;
  for (const s of list) {
    const min = s.b - s.a;
    if (s.cls === 'sleep') { sleepMin += min; continue; }
    if (!isSkill(s.cls)) continue;
    by[s.cls] += min; cat[s.catId] = (cat[s.catId] || 0) + min; days.add(Math.floor(s.a / 1440));
    const clock = ((s.a % 1440) + 1440) % 1440;
    if (clock >= 240 && clock < 720) early += min; else if (clock >= 1200 || clock < 240) late += min;
  }
  const active = by.mind + by.body + by.play + by.sport;
  const top = Object.entries(cat).sort((a, b) => b[1] - a[1])[0] || null;
  let job = 'traveler';
  if (active >= 300) {
    if (by.mind >= active * 0.3 && by.body >= active * 0.3) job = 'knight';
    else job = { mind: 'sage', body: 'warrior', play: 'bard', sport: 'monk' }[Object.entries(by).sort((a, b) => b[1] - a[1])[0][0]];
  }
  const mood = !active ? 'free' : days.size >= 6 ? 'steady' : early >= active * 0.5 ? 'dawn' : late >= active * 0.4 ? 'moon' : sleepMin >= 7 * 60 * 7 ? 'rested' : 'free';
  return { job, mood, title: `${MOODS[mood]} ${JOBS[job]}`, top: top ? top[0] : null, topMin: top ? top[1] : 0, activeMin: active, days: days.size };
}
/** その週の集計から 職業(純関数・character と 同じ 決まり) */
export function weekJob(w) {
  const by = { mind: w.mind, body: w.body, play: w.play, sport: w.sport }, active = w.mind + w.body + w.play + w.sport;
  if (active < 300) return 'traveler';
  if (by.mind >= active * 0.3 && by.body >= active * 0.3) return 'knight';
  return { mind: 'sage', body: 'warrior', play: 'bard', sport: 'monk' }[Object.entries(by).sort((a, b) => b[1] - a[1])[0][0]];
}
/** その週の集計から 二つ名(純関数): 作業を 記録した日が 6 日以上 = たゆまぬ / 午前に 始めた作業が 半分以上 = 朝焼けの / 22 時からの 作業が 4 割以上 = 月夜の / 睡眠が 49 時間以上 = よく眠る / ほか = 気ままな */
export function weekMood(w) {
  if (!(w.work > 0)) return w.sleep >= 2940 ? 'rested' : 'free';
  return w.workDays >= 6 ? 'steady' : w.morning >= w.work * 0.5 ? 'dawn' : w.night >= w.work * 0.4 ? 'moon' : w.sleep >= 2940 ? 'rested' : 'free';
}
/** 試練を 果たすと 手に入る 二つ名 */
export const trialTitle = (tr) => ({ twin: '二兎を 追う', step: '一歩ずつの' }[tr.id] || `${tr.name}の`);
/**
 * 集められる 二つ名の 一覧(v0.101・ユーザー要望「形容詞と 職業の 肩書きを 変えられる・集められるように」): 週の 過ごし方の 5 つ + 試練の 24(果たすと 手に入る)。
 * key は 過ごし方 = MOODS の鍵・試練 = 't:' + 試練の id。how は 手に入れ方
 */
export const ADJ = Object.freeze([
  { key: 'free', text: MOODS.free, how: 'はじめから' },
  { key: 'steady', text: MOODS.steady, how: '作業を 記録した日が 6 日以上の週' },
  { key: 'dawn', text: MOODS.dawn, how: '午前に 始めた作業が 半分以上の週' },
  { key: 'moon', text: MOODS.moon, how: '夜の作業が 4 割以上の週' },
  { key: 'rested', text: MOODS.rested, how: '1 日 7 時間以上 寝た週' },
  ...TRIALS.map((t) => ({ key: `t:${t.id}`, text: trialTitle(t), how: `試練「${t.name}」を 果たす` })),
]);
export const JOB_HOW = Object.freeze({ traveler: 'はじめから', sage: '頭の作業が 多い週', warrior: '体の作業が 多い週', knight: '頭と 体の作業が どちらも 3 割以上の週', bard: '趣味が 多い週', monk: '運動が 多い週' });
/** 持っている 二つ名か / 職業か(純関数): auto = 今週の キャラクター(いまの 二つ名と 職業は いつでも 使える) */
export function ownsAdj(key, owned, auto) {
  if (key === auto?.mood) return true;
  return String(key).startsWith('t:') ? (owned?.trials?.[String(key).slice(2)] || 0) > 0 : !!owned?.moods?.includes(key);
}
export const ownsJob = (key, owned, auto) => key === auto?.job || !!owned?.jobs?.includes(key);
/**
 * 出す 肩書き(純関数): えらんだもの(sel.adj / sel.job)を 持っていれば それ、無ければ 今週の おまかせ。
 * 戻り値 { adj, job, mood(絵の 後ろの印: 過ごし方の 二つ名なら その鍵・試練のものは 'free'), title, autoAdj, autoJob }
 */
export function resolveTitle(sel, auto, owned) {
  const a = ADJ.find((x) => x.key === sel?.adj && ownsAdj(x.key, owned, auto)) || null;
  const j = sel?.job && Object.hasOwn(JOBS, sel.job) && ownsJob(sel.job, owned, auto) ? sel.job : null;
  const adj = a ? a.key : auto.mood, job = j || auto.job;
  return { adj, job, mood: Object.hasOwn(MOODS, adj) ? adj : 'free', title: `${a ? a.text : MOODS[auto.mood]} ${JOBS[job]}`, autoAdj: !a, autoJob: !j };
}
/** 設定 settings.rpg を正規化(純関数): enabled(既定は 入)・adj / job(えらんだ 二つ名と 職業の鍵。null = 今週の おまかせ) */
export function normalizeRpg(raw) {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  return { enabled: o.enabled !== false, adj: ADJ.some((x) => x.key === o.adj) ? o.adj : null, job: typeof o.job === 'string' && Object.hasOwn(JOBS, o.job) ? o.job : null };
}
/** 増減の書き方(純関数): +12 / −7 / ±0 */
export const signed = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '±0');
