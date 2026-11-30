// merihari ─ drinks.js: 飲んだもの(v0.51・F19・ユーザー要望「コーヒー・日本酒・ワインなど飲んだことのあるものを記録(写真・味の観点ごとの5段階・コメント・総評5段階で2.3や4.7も)。好みの分析」)。
// 類似アプリの観点(2026-11-11調査): コーヒーはPaletto / コーヒーメモ(酸味・苦味・甘み・コク・香りの5段階とレーダー)、日本酒はさけのわ(華やか・芳醇・重厚・穏やか・ドライ・軽快の6軸)、
// ワインはVivino(ボディ・タンニン・甘さ・酸味の4軸+5つ星)。ここでは種類ごとに5つの軸(1〜5・弱い↔強い)にそろえ、総評は0.0〜5.0(0.1刻み)。
// 好みの分析(preference): 総評と各軸の相関(ピアソン)と、総評4以上の平均の軸 → 「酸味が強いほど好み」「コクは控えめが好み」の言葉と、作り手 / 産地ごとの平均。すべて純関数。
// 写真は端末のIndexedDB(photos.js・同期しない)。記録(名前・種類・軸・総評・コメント)だけ同期する。

/** v0.53(ユーザー要望「種類が違っても共通の項目は5段階の記入箇所がぶれないように」): 共通の5軸(香り・甘み・酸味・苦味・コク)はどの種類でも同じ順・同じ位置。種類ごとの軸(渋み / キレ)はその下に足す */
export const COMMON_AXES = Object.freeze([['aroma', '香り'], ['sweet', '甘み'], ['acid', '酸味'], ['bitter', '苦味'], ['body', 'コク']]);
export const KINDS = Object.freeze([
  { id: 'coffee', name: 'コーヒー', extra: [], maker: 'ロースター / 産地', hint: '豆・店・淹れ方' },
  { id: 'sake', name: '日本酒', extra: [['sharp', 'キレ']], maker: '蔵 / 産地', hint: '銘柄・精米歩合・温度' },
  { id: 'wine', name: 'ワイン', extra: [['tannin', '渋み']], maker: '生産者 / 産地', hint: '品種・年・色' },
  { id: 'beer', name: 'ビール', extra: [['sharp', 'キレ']], maker: 'ブルワリー / 産地', hint: 'スタイル' },
  { id: 'other', name: 'その他', extra: [], maker: '作り手 / 産地', hint: '' },
].map((k) => Object.freeze({ ...k, axes: [...COMMON_AXES, ...k.extra] })));
export const KIND_IDS = KINDS.map((k) => k.id);
export const kindOf = (id) => KINDS.find((k) => k.id === id) || KINDS[KINDS.length - 1];
export const kindName = (id) => kindOf(id).name;
/** 軸の名前([['acid','酸味'],…]) */
export const axesOf = (kindId) => kindOf(kindId).axes;
export const axisName = (kindId, key) => (axesOf(kindId).find(([k]) => k === key) || [key, key])[1];
/** 軸の値の言葉(1〜5) */
export const LEVEL_WORDS = ['', '弱い', 'やや弱い', 'ふつう', 'やや強い', '強い'];

const alive = (d) => d && !d.deletedAt;
/** 総評を0.0〜5.0の0.1刻みに(壊れていればnull) */
export function clampOverall(v) {
  if (v == null || v === '') return null;
  const n = Math.round(+v * 10) / 10;
  return Number.isFinite(n) && n >= 0 && n <= 5 ? n : null;
}
export const fmtOverall = (v) => (v == null ? '–' : (Math.round(v * 10) / 10).toFixed(1));
/** 1件の正規化(store.validateDrinkからも使う・純関数): name必須・kindは既知のもの・tasteは1〜5の整数だけ・overallは0.0〜5.0 */
export function normalizeDrink(r, id = null) {
  if (!r || typeof r !== 'object' || Array.isArray(r) || typeof r.name !== 'string' || !r.name.trim()) return null;
  const kind = KIND_IDS.includes(r.kind) ? r.kind : 'other';
  const taste = {};
  const src = r.taste && typeof r.taste === 'object' ? r.taste : {};
  for (const [k] of axesOf(kind)) { const v = Math.round(+src[k]); if (Number.isFinite(v) && v >= 1 && v <= 5) taste[k] = v; }
  const s = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
  return { id: String(r.id || id || ''), kind, name: r.name.trim().slice(0, 100), maker: s(r.maker, 80), place: s(r.place, 80), date: /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? r.date : null,
    taste, overall: clampOverall(r.overall), note: s(r.note, 1000), photo: r.photo === true, ...(r.wish === true ? { wish: true } : {}), ...(Number.isInteger(r.ref) && r.ref > 0 ? { ref: r.ref } : {}), updatedAt: s(r.updatedAt, 40) || null, deletedAt: s(r.deletedAt, 40) || null }; // wish(v0.86): 気になる(まだ飲んでいない)・ref: さけのわの銘柄の番号
}
/** 生きている記録(新しい日付 → 更新順) */
export function listDrinks(drinks, kind = null) {
  return Object.values(drinks || {}).filter((d) => alive(d) && !d.wish && (!kind || d.kind === kind)).sort((a, b) => ((b.date || '') < (a.date || '') ? -1 : (b.date || '') > (a.date || '') ? 1 : (b.updatedAt || '') < (a.updatedAt || '') ? -1 : 1));
}
/** 種類ごとの件数と平均の総評 */
export function summary(drinks) {
  const out = {};
  for (const d of listDrinks(drinks)) { const o = out[d.kind] || (out[d.kind] = { kind: d.kind, n: 0, sum: 0, rated: 0, best: null }); o.n++; if (d.overall != null) { o.sum += d.overall; o.rated++; if (!o.best || d.overall > o.best.overall) o.best = d; } }
  for (const o of Object.values(out)) o.avg = o.rated ? Math.round((o.sum / o.rated) * 10) / 10 : null;
  return out;
}
/** ピアソン相関(n ≥ 3・分散0ならnull) */
export function pearson(xs, ys) {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { const dx = xs[i] - mx, dy = ys[i] - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
  if (!sxx || !syy) return null;
  return Math.round((sxy / Math.sqrt(sxx * syy)) * 100) / 100;
}
export const MIN_FOR_PREF = 3;
/**
 * 好みの分析(F19-4): その種類の総評つきの記録から
 *  axes: [{ key, name, r(相関・nullあり), avgTop(総評4以上の平均・nullあり), avgAll, text }] ─ textは「酸味は強いほど好み」「コクは控えめが好み」「甘みは好みに関係なさそう」
 *  makers: [{ name, n, avg }](2件以上・平均の高い順・5つまで)・best: 総評がいちばん高い記録・n: 件数・enough: 3件以上か
 * 相関は |r| ≥ 0.4で「〜ほど好み」、それ未満は「関係なさそう」。総評4以上が無ければavgTopはnull。純関数
 */
export function preference(drinks, kind) {
  const list = listDrinks(drinks, kind).filter((d) => d.overall != null);
  const n = list.length;
  const top = list.filter((d) => d.overall >= 4);
  const axes = axesOf(kind).map(([key, name]) => {
    const pairs = list.filter((d) => d.taste[key] != null);
    const r = pearson(pairs.map((d) => d.taste[key]), pairs.map((d) => d.overall));
    const avg = (arr) => (arr.length ? Math.round((arr.reduce((a, d) => a + d.taste[key], 0) / arr.length) * 10) / 10 : null);
    const avgTop = avg(top.filter((d) => d.taste[key] != null)), avgAll = avg(pairs);
    let text = null;
    if (r != null && pairs.length >= MIN_FOR_PREF) text = r >= 0.4 ? `${name}は強いほど好み` : r <= -0.4 ? `${name}は控えめが好み` : `${name}は好みに関係なさそう`;
    else if (avgTop != null && top.length >= 2) text = avgTop >= 4 ? `好きなものは${name}が強め` : avgTop <= 2 ? `好きなものは${name}が控えめ` : null;
    return { key, name, r, avgTop, avgAll, text };
  });
  const byMaker = {};
  for (const d of list) { const m = (d.maker || '').trim(); if (!m) continue; const o = byMaker[m] || (byMaker[m] = { name: m, n: 0, sum: 0 }); o.n++; o.sum += d.overall; }
  const makers = Object.values(byMaker).filter((o) => o.n >= 2).map((o) => ({ name: o.name, n: o.n, avg: Math.round((o.sum / o.n) * 10) / 10 })).sort((a, b) => b.avg - a.avg || b.n - a.n).slice(0, 5);
  const best = list.slice().sort((a, b) => b.overall - a.overall)[0] || null;
  return { kind, n, enough: n >= MIN_FOR_PREF, axes, makers, best, lines: axes.map((a) => a.text).filter(Boolean) };
}
/** ネットで調べるURL(F19-6・v0.53): ワインはVivinoの検索、それ以外はGoogle(名前+種類)。名前が無ければnull。純関数 */
export function searchUrl(kind, name) {
  const q = String(name || '').trim();
  if (!q) return null;
  if (kind === 'wine') return `https://www.vivino.com/search/wines?q=${encodeURIComponent(q)}`;
  return `https://www.google.com/search?q=${encodeURIComponent(`${q} ${kindName(kind)}`)}`;
}
/** AIに聞く文(F19-6・F11の流儀: コピーしてChatGPTなどに貼る)。純関数 */
export function aiPrompt(kind, name, maker = '') {
  const q = String(name || '').trim();
  if (!q) return null;
  const ax = axesOf(kind).map(([, n]) => n).join('・');
  return `${kindName(kind)}「${q}」${maker ? `(${maker})` : ''}について、作り手(産地)・特徴・味の印象(${ax}をそれぞれ1〜5)・合う料理や飲み方を、日本語で短く教えてください。わからない項目は「不明」と書いてください。`;
}

// ---- v0.84・F19-7〜F19-10(ユーザー要望「記録のときにアシスタントがこの飲み物はどう感じた? と複数ページで聞く。調べるタイミングと各項目の基準が分かりにくい(ぶれやすい)。
//      好みをレーダーチャートで。おすすめの今日のコーヒーやワインを提案してほしい」)。すべて純関数・ルールベース(§2-7)・同梱の小さな表だけ(外へは何も送らない) ----

/** 軸ごとの5段階の基準(1 → 5)。種類ごとの言い方はKIND_LEVELSが上書きする */
export const AXIS_LEVELS = Object.freeze({
  aroma: ['ほとんど香らない', '近づけると香る', 'ふつうに香る', '注いだときから香る', 'あたりに広がるほど'],
  sweet: ['甘さを感じない', 'あと味に少し', 'ほどよく甘い', 'はっきり甘い', 'デザートのよう'],
  acid: ['酸っぱさを感じない', 'かすかに', 'ほどよい', 'はっきり酸っぱい', 'きゅっとするほど'],
  bitter: ['苦くない', 'あと味に少し', 'ほどよい', 'はっきり苦い', '顔をしかめるほど'],
  body: ['水のように軽い', '軽め', 'ふつう', '重め・とろり', '濃くてどっしり'],
  sharp: ['あと味が長く残る', 'やや残る', 'ふつう', 'すっと消える', '一瞬で消える'],
  tannin: ['渋くない', 'かすかに', 'ほどよい', '口の中が乾く', 'きしむほど'],
});
export const KIND_LEVELS = Object.freeze({
  coffee: { acid: ['感じない(深煎りに多い)', 'かすかに', 'ほどよい(中煎り)', '果物のよう(浅煎りに多い)', 'レモンのよう'], bitter: ['苦くない(紅茶のよう)', 'あと味に少し', 'ほどよい', 'はっきり(深煎り)', 'エスプレッソのよう'], body: ['お茶のように軽い', '軽め', 'ふつう', '重め', 'とろりと濃い'] },
  wine: { sweet: ['辛口(甘くない)', 'やや辛口', '中口', 'やや甘口', '甘口(デザートワイン)'], body: ['ライト(さらり)', 'やや軽い', 'ミディアム', 'やや重い', 'フルボディ'] },
  sake: { sweet: ['大辛口', '辛口', '中口', 'やや甘口', '甘口'], aroma: ['穏やか', 'ほのか', 'ふつう', '華やか(吟醸の香り)', '果物のように強い'] },
  beer: { bitter: ['苦くない(白ビール)', '少し', 'ふつう(ラガー)', 'はっきり(ペールエール)', 'とても強い(IPA)'] },
});
/** その種類・その軸の5段階の基準(文字列5つ) */
export const levelsOf = (kind, key) => (KIND_LEVELS[kind] && KIND_LEVELS[kind][key]) || AXIS_LEVELS[key] || LEVEL_WORDS.slice(1);
/** 迷ったときの決め方(どの軸でも同じ) */
export const LEVEL_TIP = '迷ったら3。いつも飲んでいるものを3として、それより強いか弱いかで決めるとぶれません。';
/** 総評の5つの目安(あとで0.1刻みで直せる) */
export const OVERALL_CHOICES = Object.freeze([[1, 'もう飲まない'], [2, 'いまひとつ'], [3, 'ふつう・あれば飲む'], [4, 'おいしい・また飲みたい'], [5, '最高・人にすすめたい']]);
/** 聞く文(口調bright / polite / cool)。{name} = 軸の名前 */
const ASK = Object.freeze({
  what: { bright: 'なにを飲んだの? 名前を教えて!', polite: '何をお飲みになりましたか。名前をお聞かせください。', cool: '何を飲んだ。名前を。' },
  look: { bright: '味を見る前に、どんな飲み物かちょっと調べてみる?(とばしてもいいよ)', polite: '味を見る前に、どんな飲み物か調べておきますか。(とばしてもかまいません)', cool: '先に素性を調べるか。とばしてもいい。' },
  axis: { bright: '{name}はどうだった?', polite: '{name}はいかがでしたか。', cool: '{name}はどうだ。' },
  overall: { bright: 'ぜんぶひっくるめて、どうだった?', polite: '全体としてはいかがでしたか。', cool: '全体ではどうだ。' },
});
export const askText = (step, tone = 'bright', name = '') => ((ASK[step] || ASK.axis)[['bright', 'polite', 'cool'].includes(tone) ? tone : 'bright']).replace('{name}', name);
/** 記録の手順: what(種類と名前)→ look(調べる・任意)→ 軸ごと → overall(総評とコメント)。戻り値[{ step, key?, name? }] */
export function wizardSteps(kind) {
  return [{ step: 'what' }, { step: 'look' }, ...axesOf(kind).map(([key, name]) => ({ step: 'axis', key, name })), { step: 'overall' }];
}

/** 好みを1文で(F19-8): 好きなもの(総評4以上)の平均が3.8以上の軸 = しっかり・2.2以下 = 控えめ。言えることが無ければnull */
export function profile(p) {
  if (!p || !p.enough) return null;
  const strong = p.axes.filter((a) => a.avgTop != null && a.avgTop >= 3.8).map((a) => a.name), weak = p.axes.filter((a) => a.avgTop != null && a.avgTop <= 2.2).map((a) => a.name);
  if (!strong.length && !weak.length) return p.axes.some((a) => a.avgTop != null) ? `${kindName(p.kind)}は、どの味もほどよいつり合いのものが好みのようです。` : null;
  return `${kindName(p.kind)}は、${[strong.length ? `${strong.join('と')}がしっかり` : null, weak.length ? `${weak.join('と')}は控えめ` : null].filter(Boolean).join('で、')}なものが好みのようです。`;
}

/** 代表的な銘柄・品種・造りの味の目安(1〜5・一般的な傾向。産地や造り手で変わる)。おすすめ(recommend)の候補 */
export const STYLES = Object.freeze({
  coffee: [
    { name: 'エチオピア(浅煎り)', note: '花や紅茶のような香りと、明るい酸味', t: { aroma: 5, sweet: 3, acid: 4, bitter: 1, body: 2 } },
    { name: 'ケニア', note: 'ベリーのような強い酸味と厚み', t: { aroma: 4, sweet: 3, acid: 5, bitter: 2, body: 3 } },
    { name: 'グアテマラ', note: '酸味・苦味・コクのつり合いがよい', t: { aroma: 3, sweet: 3, acid: 3, bitter: 3, body: 3 } },
    { name: 'コロンビア', note: 'まろやかで甘みのある、飲みやすい味', t: { aroma: 3, sweet: 4, acid: 3, bitter: 2, body: 3 } },
    { name: 'コスタリカ(ハニー精製)', note: 'はちみつのような甘みと、やわらかい酸味', t: { aroma: 4, sweet: 4, acid: 3, bitter: 1, body: 3 } },
    { name: 'ブラジル', note: 'ナッツのような香ばしさ。酸味は控えめ', t: { aroma: 3, sweet: 3, acid: 2, bitter: 3, body: 3 } },
    { name: 'マンデリン(深煎り)', note: 'どっしりした苦味とコク。酸味はほとんど無い', t: { aroma: 3, sweet: 2, acid: 1, bitter: 5, body: 5 } },
    { name: '深煎りのブレンド', note: '香ばしく力強い苦味。ミルクにも合う', t: { aroma: 3, sweet: 2, acid: 1, bitter: 4, body: 4 } },
  ],
  wine: [
    { name: 'ソーヴィニヨン・ブラン(白)', note: 'ハーブや柑橘の香り。すっきりした酸味', t: { aroma: 4, sweet: 1, acid: 4, bitter: 1, body: 2, tannin: 1 } },
    { name: 'シャルドネ(樽熟成・白)', note: 'バターやナッツの香り。厚みのある白', t: { aroma: 4, sweet: 2, acid: 3, bitter: 1, body: 4, tannin: 1 } },
    { name: 'リースリング(白)', note: '花やりんごの香り。甘みと強い酸味', t: { aroma: 5, sweet: 3, acid: 5, bitter: 1, body: 2, tannin: 1 } },
    { name: '甲州(白)', note: 'おだやかな香りでさらり。和食に合う', t: { aroma: 2, sweet: 1, acid: 3, bitter: 2, body: 1, tannin: 1 } },
    { name: 'ピノ・ノワール(赤)', note: 'いちごのような香り。軽やかで渋みはおだやか', t: { aroma: 5, sweet: 1, acid: 4, bitter: 1, body: 2, tannin: 2 } },
    { name: 'メルロー(赤)', note: 'まろやかでふくよか。渋みはほどよい', t: { aroma: 3, sweet: 2, acid: 2, bitter: 1, body: 4, tannin: 3 } },
    { name: 'カベルネ・ソーヴィニヨン(赤)', note: '濃い色としっかりした渋み。どっしり', t: { aroma: 4, sweet: 1, acid: 3, bitter: 2, body: 5, tannin: 5 } },
    { name: 'シラー(赤)', note: '黒こしょうのような香り。濃くて力強い', t: { aroma: 4, sweet: 1, acid: 3, bitter: 2, body: 5, tannin: 4 } },
  ],
  sake: [
    { name: '純米大吟醸', note: '果物のような華やかな香り。なめらか', t: { aroma: 5, sweet: 3, acid: 2, bitter: 1, body: 2, sharp: 3 } },
    { name: '吟醸・純米吟醸', note: '香りと味のつり合いがよい', t: { aroma: 4, sweet: 3, acid: 2, bitter: 1, body: 3, sharp: 3 } },
    { name: '本醸造の辛口', note: 'すっきりしてあと味がすっと消える', t: { aroma: 2, sweet: 1, acid: 2, bitter: 2, body: 2, sharp: 5 } },
    { name: '純米(生酛・山廃)', note: '酸味とコクがしっかり。燗にも合う', t: { aroma: 2, sweet: 2, acid: 4, bitter: 2, body: 5, sharp: 3 } },
    { name: 'にごり酒', note: 'とろりとして甘い。米の味が濃い', t: { aroma: 3, sweet: 5, acid: 2, bitter: 1, body: 4, sharp: 1 } },
    { name: '生酒', note: 'しぼりたてのみずみずしさ。香りがはっきり', t: { aroma: 4, sweet: 3, acid: 3, bitter: 1, body: 3, sharp: 3 } },
  ],
  beer: [
    { name: 'ピルスナー', note: 'すっきりしたのどごしと、ほどよい苦味', t: { aroma: 2, sweet: 1, acid: 1, bitter: 3, body: 2, sharp: 5 } },
    { name: 'ペールエール', note: '柑橘のような香りと、はっきりした苦味', t: { aroma: 4, sweet: 2, acid: 2, bitter: 4, body: 3, sharp: 3 } },
    { name: 'IPA', note: '強い香りと強い苦味', t: { aroma: 5, sweet: 2, acid: 2, bitter: 5, body: 3, sharp: 3 } },
    { name: 'ヴァイツェン(白ビール)', note: 'バナナのような香り。苦味は弱くまろやか', t: { aroma: 4, sweet: 3, acid: 2, bitter: 1, body: 3, sharp: 2 } },
    { name: 'スタウト(黒ビール)', note: 'コーヒーのような香ばしさと濃いコク', t: { aroma: 4, sweet: 2, acid: 1, bitter: 4, body: 5, sharp: 2 } },
    { name: 'セゾン', note: 'さわやかな酸味と香辛料のような香り', t: { aroma: 4, sweet: 1, acid: 3, bitter: 2, body: 2, sharp: 4 } },
  ],
});
const hash = (str) => { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
/**
 * いまの時間にすすめる種類: 15時まではコーヒー(コーヒーの記録があるとき)。それ以降は記録のあるお酒(日本酒 / ワイン / ビール)のうちいちばん多いもの、無ければコーヒー。
 * すすめられる種類の記録が1件も無ければnull。nowMinは実効の分(深夜は1440超 = 夜のまま)。純関数
 */
export function kindNow(drinks, nowMin) {
  const sum = summary(drinks);
  const daytime = nowMin < 900;
  const liquor = ['sake', 'wine', 'beer'].filter((k) => sum[k]).sort((a, b) => sum[b].n - sum[a].n)[0] || null;
  if (!daytime && liquor) return liquor;
  return sum.coffee ? 'coffee' : null;
}
/**
 * 今日のおすすめ(F19-9): その種類の好きなもの(総評4以上)の平均(無ければぜんぶの平均)に味の目安が近いSTYLESを近い順に3つ → 日付で1つ選ぶ(同じ日は同じ)。
 * 味の記録が無ければ表ぜんぶから日替わり。again = 総評4以上で14日以上飲んでいない記録のうちいちばん高いもの。
 * 戻り値{ kind, style:{ name, note, t }, why(近い理由の言葉 | null), basis('top' | 'all' | null), again:{ name, overall, days } | null } / STYLESに無い種類はnull。純関数
 */
export function recommend(drinks, kind, date) {
  const styles = STYLES[kind];
  if (!styles) return null;
  const p = preference(drinks, kind);
  const useTop = p.axes.some((a) => a.avgTop != null);
  const target = Object.fromEntries(p.axes.map((a) => [a.key, useTop ? a.avgTop : a.avgAll]).filter(([, v]) => v != null));
  const keys = Object.keys(target);
  const ranked = styles.map((s, i) => ({ s, i, d: keys.reduce((a, k) => a + ((s.t[k] ?? 3) - target[k]) ** 2, 0) })).sort((a, b) => a.d - b.d || a.i - b.i);
  const pool = keys.length ? ranked.slice(0, 3) : ranked;
  const pick = pool[hash(`${date}:${kind}`) % pool.length].s;
  const near = keys.filter((k) => Math.abs((pick.t[k] ?? 3) - target[k]) <= 0.8 && (target[k] >= 3.8 || target[k] <= 2.2)).map((k) => `${axisName(kind, k)}が${target[k] >= 3.8 ? '強め' : '控えめ'}`);
  const days = (d) => (d ? Math.round((new Date(`${date}T00:00`) - new Date(`${d}T00:00`)) / 86400000) : 999);
  const again = listDrinks(drinks, kind).filter((d) => d.overall != null && d.overall >= 4 && days(d.date) >= 14).sort((a, b) => b.overall - a.overall || days(b.date) - days(a.date))[0] || null;
  return { kind, style: pick, why: near.length ? `好きなものと同じく${near.slice(0, 2).join('・')}` : null, basis: keys.length ? (useTop ? 'top' : 'all') : null, again: again ? { name: again.name, overall: again.overall, days: days(again.date) } : null };
}
/** レーダーチャートの頂点(中心cx, cy・半径r・値0〜5 → 0〜1)。values = 軸の順の配列(nullは0)。戻り値[[x, y], …](上から時計回り) */
export function radarPoints(values, cx, cy, r) {
  const n = values.length;
  return values.map((v, i) => { const a = -Math.PI / 2 + (2 * Math.PI * i) / n, k = v == null ? 0 : Math.max(0, Math.min(5, v)) / 5; return [Math.round((cx + Math.cos(a) * r * k) * 10) / 10, Math.round((cy + Math.sin(a) * r * k) * 10) / 10]; });
}

// ---- v0.86・F19-11〜F19-16(ユーザー要望「登録した情報をもとに今日の一杯を。網羅的なサイトから情報を取って(権利を確かめて)・おすすめも同じ軸のチャートで・ネットの評価と自己評価を見比べ・
//      気になる(ブックマーク)・どこで飲めるか・日報でも・記録が少ないうちは好みを自己申告(あとから実際の記録を優先)」)----
// 日本酒はさけのわデータ(data/sake.json・tools/sake_fetch.py・帰属表示が条件)の実在の銘柄から。コーヒーとワインはv0.90までは上のSTYLES(品種・産地の目安)だけ → v0.91で銘柄のデータを足した(下のF19-18)。ビールはSTYLESのまま。

/** 好みを自己申告できる種類 */
export const PREF_KINDS = Object.freeze(['coffee', 'sake', 'wine']);
/** settings.drinkPrefの正規化: {種類: {軸: 1〜5 } }(その種類の軸だけ・空の種類は持たない) */
export function normalizePref(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const k of PREF_KINDS) {
    const src = raw[k] && typeof raw[k] === 'object' ? raw[k] : {}, t = {};
    for (const [key] of axesOf(k)) { const v = Math.round(+src[key]); if (Number.isFinite(v) && v >= 1 && v <= 5) t[key] = v; }
    if (Object.keys(t).length) out[k] = t;
  }
  return out;
}
/**
 * おすすめの的(まと)= いまの好み。記録(好きなもの = 総評4以上の平均。無ければぜんぶの平均)と自己申告を、記録の数で混ぜる:
 * 記録の重みw = n / (n + 3)(n = もとにした記録の数。0件なら申告だけ・3件で半々・9件で記録が4分の3)。
 * 戻り値{ t: {軸: 値}, basis: 'top' | 'all' | 'self' | 'mix' | null, n, w }。純関数
 */
export function target(drinks, kind, declared = null) {
  const p = preference(drinks, kind);
  const useTop = p.axes.some((a) => a.avgTop != null);
  const n = useTop ? listDrinks(drinks, kind).filter((d) => d.overall != null && d.overall >= 4).length : p.axes.some((a) => a.avgAll != null) ? listDrinks(drinks, kind).filter((d) => Object.keys(d.taste).length).length : 0;
  const w = n / (n + 3), self = normalizePref({ [kind]: declared && declared[kind] })[kind] || {};
  const t = {};
  let hasA = false, hasS = false;
  for (const a of p.axes) {
    const act = useTop ? a.avgTop : a.avgAll, s = self[a.key] ?? null;
    if (act != null) hasA = true;
    if (s != null) hasS = true;
    const v = act != null && s != null ? s * (1 - w) + act * w : act ?? s;
    if (v != null) t[a.key] = Math.round(v * 10) / 10;
  }
  return { t, basis: hasA && hasS ? 'mix' : hasA ? (useTop ? 'top' : 'all') : hasS ? 'self' : null, n, w: Math.round(w * 100) / 100 };
}

/** さけのわの6つの指標の名前(f1〜f6) */
export const SAKE_F = Object.freeze(['華やか', '芳醇', '重厚', '穏やか', 'ドライ', '軽快']);
/** 日本酒でネットの値と見比べられる軸(さけのわの指標から換算できるもの。酸味と苦味は指標に無い) */
export const SAKE_AXES = Object.freeze(['aroma', 'sweet', 'body', 'sharp']);
export const SAKE_CREDIT = Object.freeze({ text: 'さけのわデータ', url: 'https://sakenowa.com' });
/** data/sake.json → { updated, items: [{ ref, name, maker, area, f: [6](0〜1), t: { aroma, sweet, body, sharp }(1〜5), score(人気の点0〜5 | null), rank(全国の順位 | null), tags }] }(形の合わないものは捨てる) */
export function parseSake(raw) {
  const out = { updated: raw && typeof raw.updated === 'string' ? raw.updated.slice(0, 6) : '', items: [] };
  if (!raw || !Array.isArray(raw.items)) return out;
  const seen = new Set();
  for (const x of raw.items) {
    if (!Array.isArray(x) || !Number.isInteger(x[0]) || typeof x[1] !== 'string' || !x[1].trim() || !Array.isArray(x[4]) || x[4].length !== 6 || !Array.isArray(x[5]) || x[5].length !== 4 || seen.has(x[0])) continue;
    const t5 = x[5].map((v) => Math.max(1, Math.min(5, +v / 10)));
    if (t5.some((v) => !Number.isFinite(v))) continue;
    seen.add(x[0]);
    out.items.push({ ref: x[0], name: x[1].trim().slice(0, 60), maker: typeof x[2] === 'string' ? x[2].slice(0, 60) : '', area: typeof x[3] === 'string' ? x[3].slice(0, 20) : '', f: x[4].map((v) => Math.max(0, Math.min(1, +v / 100 || 0))),
      t: Object.fromEntries(SAKE_AXES.map((k, i) => [k, t5[i]])), score: +x[6] > 0 ? Math.round(+x[6]) / 100 : null, rank: +x[7] > 0 ? Math.round(+x[7]) : null, tags: Array.isArray(x[8]) ? x[8].filter((s) => typeof s === 'string').slice(0, 5) : [] });
  }
  return out;
}
/** さけのわの指標のうち強い2つの名前(例「華やか・軽快」) */
export const sakeWords = (f) => SAKE_F.map((name, i) => ({ name, v: f[i] || 0 })).sort((a, b) => b.v - a.v).slice(0, 2).map((x) => x.name).join('・');

// ---- v0.91・F19-18(ユーザー要望「非商用を前提に、コーヒーやワインも具体的な銘柄(商品名)ですすめてほしい」)----
// ワイン = X-WinesのSlim版(data/wine.json・tools/wine_fetch.py・CC0・1,007本)/ コーヒー = Firstbloom Data(data/coffee.json・tools/coffee_fetch.py・CC BY 4.0・1,500銘柄)。
// どちらも出典をおすすめの札にいつも出す(CREDITS)。味の軸のうちデータに無いものはこのアプリの見立て(ツールの頭の説明)。
export const WINE_TYPES = Object.freeze(['赤', '白', 'スパークリング', 'ロゼ', 'デザート', '酒精強化']);
/** ワインで銘柄ごとの値がある軸(香りは手がかりが無い)/ コーヒーは5軸とも */
export const WINE_AXES = Object.freeze(['sweet', 'acid', 'tannin', 'body']);
export const COFFEE_AXES = Object.freeze(['aroma', 'sweet', 'acid', 'bitter', 'body']);
/** 出典の表示(銘柄のもとsrc → { text, url })。札から消さない(さけのわとFirstbloomは表示が利用の条件) */
export const CREDITS = Object.freeze({
  sakenowa: SAKE_CREDIT,
  xwines: Object.freeze({ text: 'X-Wines(de Azambujaほか2023・CC0)', url: 'https://github.com/rogerioxavier/X-Wines' }),
  firstbloom: Object.freeze({ text: 'Firstbloom Data(Alex Caza・CC BY 4.0)', url: 'https://github.com/alexcaza/firstbloom-data' }),
});
const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const strs = (v, max, n) => (Array.isArray(v) ? v.filter((s) => typeof s === 'string' && s.trim()).slice(0, max).map((s) => s.trim().slice(0, n)) : []);
const tOf = (keys, arr) => { if (!Array.isArray(arr) || arr.length !== keys.length) return null; const v = arr.map((x) => Math.max(1, Math.min(5, +x / 10))); return v.some((x) => !Number.isFinite(x)) ? null : Object.fromEntries(keys.map((k, i) => [k, v[i]])); };
/** data/wine.json → { updated, items: [{ ref, name, maker, area(国), region, type(0〜5), grapes, t: { sweet, acid, tannin, body }, abv(% | null), score(評価の平均 | null), n(評価の件数) }] }(形の合わないものと名前の重なりは捨てる) */
export function parseWine(raw) {
  const out = { updated: str(raw && raw.updated, 6), items: [] };
  if (!raw || !Array.isArray(raw.items)) return out;
  const seen = new Set();
  for (const x of raw.items) {
    if (!Array.isArray(x) || !Number.isInteger(x[0]) || !str(x[1], 80) || !(x[5] >= 0 && x[5] < WINE_TYPES.length)) continue;
    const t = tOf(WINE_AXES, x[7]), key = nameKey(x[1]);
    if (!t || seen.has(key)) continue;
    seen.add(key);
    out.items.push({ ref: x[0], name: str(x[1], 80), maker: str(x[2], 60), area: str(x[3], 20), region: str(x[4], 40), type: x[5], grapes: strs(x[6], 3, 30), t, abv: +x[8] > 0 ? Math.round(+x[8]) / 10 : null, score: +x[9] > 0 ? Math.round(+x[9]) / 100 : null, n: +x[10] > 0 ? Math.round(+x[10]) : 0 });
  }
  return out;
}
/** data/coffee.json → { updated, items: [{ ref, name, maker(ロースター), area(産地の国 | 'ブレンド'), proc(精製), words(風味の言葉), t: { aroma, sweet, acid, bitter, body }, year }] } */
export function parseCoffee(raw) {
  const out = { updated: str(raw && raw.updated, 6), items: [] };
  if (!raw || !Array.isArray(raw.items)) return out;
  const seen = new Set();
  for (const x of raw.items) {
    if (!Array.isArray(x) || !Number.isInteger(x[0]) || !str(x[1], 60) || !str(x[2], 60)) continue;
    const t = tOf(COFFEE_AXES, x[6]), key = nameKey(`${x[2]} ${x[1]}`);
    if (!t || seen.has(key)) continue;
    seen.add(key);
    out.items.push({ ref: x[0], name: str(x[1], 60), maker: str(x[2], 60), area: str(x[3], 20), proc: str(x[4], 20), words: strs(x[5], 4, 20), t, year: +x[7] > 2000 ? Math.round(+x[7]) : null });
  }
  return out;
}
/** 銘柄 → おすすめの候補の形(suggestのcands) */
const CAND = {
  sake: (x) => ({ name: x.name, maker: x.maker, area: x.area, note: [sakeWords(x.f), ...x.tags.slice(0, 3)].filter(Boolean).join('・'), t: x.t, src: 'sakenowa', ref: x.ref, score: x.score, rank: x.rank, f: x.f }),
  wine: (x) => ({ name: x.name, maker: x.maker, area: [x.area, x.region].filter(Boolean).join('・'), note: [WINE_TYPES[x.type], ...x.grapes].join('・'), t: x.t, src: 'xwines', ref: x.ref, score: x.score, rank: null, n: x.n, f: null, type: x.type, grapes: x.grapes, abv: x.abv, country: x.area }),
  // v0.92: 札の2行目は「産地・精製」、3行目は「風味: …」(精製と風味の言葉をひとつづきに並べていたのを分けた)。country = 産地の国(解説と探す言葉に使う)
  coffee: (x) => ({ name: x.name, maker: x.maker, area: [x.area, procLabel(x.proc)].filter(Boolean).join('・'), note: x.words.length ? `風味: ${x.words.join('・')}` : '', t: x.t, src: 'firstbloom', ref: x.ref, score: null, rank: null, f: null, proc: x.proc, year: x.year, country: x.area }),
};
/** 精製の呼び方(「ウォッシュト精製」「スマトラ式」) */
export const procLabel = (p) => (!p ? '' : /式$|発酵$|^デカフェ$/.test(p) ? p : `${p}精製`);
/**
 * 説明の文の体裁(v0.92・実機FB「紹介に謎の空白や改行が含まれる」): 日本語の字と字のあいだの空白を取り、続いた空白と改行を1つに。英数字のとなりの空白は残す。
 * このアプリの短い文は読みやすさのために空白で区切っているが、長い説明の段落では行の折り返しと重なって不自然に見える。
 */
const JP = '[\\u3000-\\u30ff\\u3400-\\u9fff\\uff00-\\uffef]';
const JP_GAP = new RegExp(`(${JP})[ \\t]+(?=${JP})`, 'g');
export const tidy = (s) => String(s || '').replace(/\s+/g, ' ').replace(JP_GAP, '$1').trim();
/** 探すときの言葉(コーヒーは銘柄の名前だけでは見つからないので産地を頭に) */
export const searchName = (c) => (c && c.src === 'firstbloom' && c.country && c.country !== 'ブレンド' && !c.name.includes(c.country) ? `${c.country} ${c.name}` : (c && c.name) || '');
/** その銘柄の写真を探す入口(v0.92・ユーザー要望「銘柄ごとの写真があると嬉しい」): 画像の検索を外のページで開くだけ(銘柄の写真は権利のはっきりしたものが無く、アプリには入れていない)。実在の銘柄だけ */
export function photoLink(kind, c) {
  if (!c || !c.src || c.src === 'style' || !c.name) return null;
  const q = c.src === 'firstbloom' ? `${c.maker} ${c.name} coffee` : c.src === 'xwines' ? `${c.name} wine` : [c.name, c.maker || '', '日本酒'].join(' ');
  return { label: '写真を探す', url: `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(q.replace(/\s+/g, ' ').trim())}` };
}

/** 名前をそろえる(見比べ・重なりの判定用): 空白を取り、英字は小文字に */
export const nameKey = (s) => String(s || '').replace(/[\s\u3000]/g, '').toLowerCase();
/** 気になる(ブックマーク): data.drinksの中のwish = trueの記録(総評も日付も無い)。新しい順 */
export function listWish(drinks) {
  return Object.values(drinks || {}).filter((d) => d && !d.deletedAt && d.wish === true).sort((a, b) => ((b.updatedAt || '') < (a.updatedAt || '') ? -1 : 1));
}
/** その候補をもう気になるに入れているか(種類と名前で) → 記録 | null */
export const wishOf = (drinks, kind, name) => listWish(drinks).find((d) => d.kind === kind && nameKey(d.name) === nameKey(name)) || null;
/** 同じ名前の自分の記録の平均{ n, t: {軸: 平均}, overall(平均 | null) } | null(ネットの評価と見比べる) */
export function ownOf(drinks, kind, name) {
  const list = listDrinks(drinks, kind).filter((d) => nameKey(d.name) === nameKey(name));
  if (!list.length) return null;
  const t = {};
  for (const [key] of axesOf(kind)) { const xs = list.filter((d) => d.taste[key] != null); if (xs.length) t[key] = Math.round((xs.reduce((a, d) => a + d.taste[key], 0) / xs.length) * 10) / 10; }
  const rated = list.filter((d) => d.overall != null);
  return { n: list.length, t, overall: rated.length ? Math.round((rated.reduce((a, d) => a + d.overall, 0) / rated.length) * 10) / 10 : null };
}
/** 自分の記録のうち、ネットの値(さけのわ)と見比べられるもの[{ name, own, net }](新しい順・max件まで) */
export function compareList(drinks, sake, max = 3) {
  const by = new Map((sake?.items || []).map((x) => [nameKey(x.name), x]));
  const out = [], seen = new Set();
  for (const d of listDrinks(drinks, 'sake')) {
    const k = nameKey(d.name), net = by.get(k);
    if (!net || seen.has(k)) continue;
    const own = ownOf(drinks, 'sake', d.name);
    if (!own || !SAKE_AXES.some((a) => own.t[a] != null)) continue;
    seen.add(k); out.push({ name: d.name, own, net });
    if (out.length >= max) break;
  }
  return out;
}

/** どこで飲める / 買えるかの入口(外のページを開くだけ・通信はしない): 地図で探す(Googleマップの検索 = いまいる場所の近く)・ネットで調べる */
export function whereLinks(kind, name) {
  const q = String(name || '').replace(/\s*\([^)]*\)/g, '').trim();
  if (!q) return [];
  const word = kind === 'coffee' ? 'コーヒー豆' : kind === 'sake' ? ['日本酒', '取扱店'].join(' ') : kind === 'wine' ? 'ワイン' : kindName(kind);
  return [
    { label: '近くで探す', url: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${q} ${word}`)}` },
    { label: 'ネットで調べる', url: `https://www.google.com/search?q=${encodeURIComponent(`${q} ${kind === 'sake' ? '日本酒' : kindName(kind)}`)}` },
  ];
}

/**
 * いまの時間にすすめる種類(v0.86): kindNowと同じ決め方だが、記録が無くても好みを自己申告した種類は候補に入る。
 * 15時まではコーヒー。それ以降はお酒(記録か申告のあるもの・記録の多い順)、無ければコーヒー。どれも無ければnull
 */
export function kindFor(drinks, nowMin, declared = null) {
  const sum = summary(drinks), pref = normalizePref(declared);
  const has = (k) => !!sum[k] || !!pref[k];
  const liquor = ['sake', 'wine', 'beer'].filter(has).sort((a, b) => (sum[b]?.n || 0) - (sum[a]?.n || 0))[0] || null;
  if (nowMin >= 900 && liquor) return liquor;
  return has('coffee') ? 'coffee' : null;
}
/**
 * おすすめ(v0.86・F19-11): 的(target)に味が近い候補を選ぶ。
 * 日本酒でsake(parseSake)があれば実在の銘柄から: まだ記録していない銘柄のうち的に近い40本 → 人気の順位・点の高い順に8本 → 日付で1本(同じ日は同じ)。
 * v0.91: ワイン(wine = parseWine)とコーヒー(coffee = parseCoffee)も同じく実在の銘柄から(ワインは評価の件数の多い順・コーヒーは新しい順に8つ)。
 * 銘柄を読めていなければSTYLESから近い3つ → 日付で1つ(recommendと同じ)。的が無ければ人気の順 / 表の順から日替わり。
 * 戻り値{ kind, pick, others(ほかの候補4つまで), target, why, again } | null。
 * 候補 = { name, maker, area, note, t: {軸: 1〜5 }, src: 'sakenowa' | 'xwines' | 'firstbloom' | 'style', ref, score, rank, f }。純関数
 */
export function suggest(drinks, kind, date, { declared = null, sake = null, wine = null, coffee = null } = {}) {
  const db = { sake, wine, coffee }[kind] || null;
  const fromDb = !!(db && db.items && db.items.length > 0 && CAND[kind]);
  const had = new Set(listDrinks(drinks, kind).map((d) => nameKey(d.name)));
  const cands = fromDb
    ? db.items.filter((x) => !had.has(nameKey(x.name))).map(CAND[kind])
    : (STYLES[kind] || []).map((s) => ({ name: s.name, maker: '', area: '', note: s.note, t: s.t, src: 'style', ref: null, score: null, rank: null, f: null }));
  if (!cands.length) return null;
  const tg = target(drinks, kind, declared);
  const keys = Object.keys(tg.t).filter((k) => cands.some((c) => c.t[k] != null));
  const dist = (c) => keys.reduce((a, k) => a + ((c.t[k] ?? 3) - tg.t[k]) ** 2, 0);
  const pop = (a, b) => (a.c.rank || 9999) - (b.c.rank || 9999) || (b.c.n || 0) - (a.c.n || 0) || (b.c.score || 0) - (a.c.score || 0) || a.i - b.i;
  const ranked = cands.map((c, i) => ({ c, i, d: dist(c) })).sort((a, b) => a.d - b.d || a.i - b.i);
  const pool = fromDb ? (keys.length ? ranked.slice(0, 40) : ranked).slice().sort(pop).slice(0, 8) : keys.length ? ranked.slice(0, 3) : ranked;
  const at = hash(`${date}:${kind}`) % pool.length, pick = pool[at].c;
  const near = keys.filter((k) => Math.abs((pick.t[k] ?? 3) - tg.t[k]) <= 0.8 && (tg.t[k] >= 3.8 || tg.t[k] <= 2.2)).map((k) => `${axisName(kind, k)}が${tg.t[k] >= 3.8 ? '強め' : '控えめ'}`);
  const days = (d) => (d ? Math.round((new Date(`${date}T00:00`) - new Date(`${d}T00:00`)) / 86400000) : 999);
  const again = listDrinks(drinks, kind).filter((d) => d.overall != null && d.overall >= 4 && days(d.date) >= 14).sort((a, b) => b.overall - a.overall || days(b.date) - days(a.date))[0] || null;
  return { kind, pick, others: pool.filter((_, i) => i !== at).slice(0, 4).map((x) => x.c), target: tg, why: near.length ? `${near.slice(0, 2).join('・')}` : null, again: again ? { name: again.name, overall: again.overall, days: days(again.date) } : null };
}
/** おすすめのもとの説明(1文): 記録から / 自己申告から / 両方 / まだ無い */
export function basisText(tg) {
  if (!tg || !tg.basis) return '味の記録か好みの申告があると、好みに近いものを選びます(いまは日替わり)。';
  if (tg.basis === 'self') return '伝えてもらった好みに近いものです。記録がたまると、実際の記録を優先します。';
  if (tg.basis === 'mix') return `伝えてもらった好みとこれまでの記録(${tg.n}件)を合わせた好みに近いものです。記録が増えるほど記録を優先します(いまは記録が${Math.round(tg.w * 100)}%)。`;
  return tg.basis === 'top' ? `好きなもの(総評4以上・${tg.n}件)の味の平均に近いものです。` : 'これまでの記録の味の平均に近いものです。';
}

// ---- v0.87(実機FB「おすすめのものに関連した写真を・品種や産地の解説があると◎・注釈の文字が多い」)----
/** 品種・産地・造りの解説(STYLESの名前 → 2〜3文・一般に知られていること) */
export const STYLE_ABOUT = Object.freeze({
  'エチオピア(浅煎り)': 'コーヒーの原産地。南部のイルガチェフェ・シダモ・グジが名高い産地で、標高2,000メートル前後の高地で育つ。昔からの在来の品種が混ざって植えられている。',
  'ケニア': 'ケニア山のまわりの、赤い火山性の土で育つ。SL28・SL34という品種が有名。豆の大きさでAA・ABのように等級を分ける。',
  'グアテマラ': '火山に囲まれた高地の産地。アンティグアやウエウエテナンゴが知られている。標高の高い所の豆ほど等級が上になる。',
  'コロンビア': 'アンデス山脈の斜面で、小さな農園が手で摘んで育てる。赤道に近く、地域によっては年に2回収穫できる。ウイラやナリーニョが名高い。',
  'コスタリカ(ハニー精製)': '小さな精製所が多い国。ハニー精製は、実のぬめりを残したまま乾かす方法で、残す量によってイエロー・レッド・ブラックと呼び分ける。',
  'ブラジル': '世界でいちばん多くコーヒーを作る国。ミナスジェライス州などの広い農園で、実を果肉ごと乾かす精製(ナチュラル)が多い。',
  'マンデリン(深煎り)': 'インドネシア・スマトラ島の北部で作られる。生乾きのうちに殻をむく、この土地だけの精製が、土や香草のような独特の風味を生む。',
  '深煎りのブレンド': '長く焙煎すると酸味が減り、苦味と香ばしさが増える。フレンチロースト・イタリアンローストと呼ばれる焙煎。エスプレッソやカフェオレに向く。',
  'ソーヴィニヨン・ブラン(白)': 'フランスのロワール地方(サンセール)とボルドーがふるさと。ニュージーランドのマールボロ産が、この品種を世界に広めた。',
  'シャルドネ(樽熟成・白)': 'フランスのブルゴーニュ地方がふるさとの白ぶどう。品種そのものの香りはおだやかで、樽で寝かせるかどうかで味が大きく変わる。シャブリもシャンパーニュもこの品種から。',
  'リースリング(白)': 'ドイツのモーゼルやラインガウ、フランスのアルザスが名高い。寒い土地でゆっくり熟す。辛口からとても甘いものまで造られる。',
  '甲州(白)': '山梨県で千年ほど育てられてきたとされる、日本のぶどう。皮はうすい紫色。2010年に、ワイン用の品種として国際機関に登録された。',
  'ピノ・ノワール(赤)': 'フランスのブルゴーニュ地方の赤ワインの品種。皮がうすく、育てるのがむずかしい。涼しい土地を好み、アメリカのオレゴンやニュージーランドでも知られる。',
  'メルロー(赤)': 'フランスのボルドー、とくに右岸(サンテミリオン・ポムロール)の主役。早く熟し、やわらかい味になる。',
  'カベルネ・ソーヴィニヨン(赤)': 'フランスのボルドー左岸(メドック)がふるさと。小さな粒と厚い皮が、濃い色と渋みを生む。アメリカのナパ・ヴァレーやチリでも広く育つ。',
  'シラー(赤)': 'フランスのローヌ地方の北部がふるさと。オーストラリアではシラーズと呼ばれ、より濃く果実の味の強いワインになる。',
  '純米大吟醸': '米を半分以下になるまで磨き(精米歩合50% 以下)、米と米こうじだけで、低い温度でじっくり造る。',
  '吟醸・純米吟醸': '米を6割以下に磨き(精米歩合60% 以下)、低い温度でゆっくり発酵させる「吟醸造り」の酒。「純米」と付けば原料は米と米こうじだけ。',
  '本醸造の辛口': '米を7割以下に磨き(精米歩合70% 以下)、少しの醸造アルコールを加えて、香りとキレを整える。',
  '純米(生酛・山廃)': '蔵にすむ乳酸菌の力を借りて酒のもとを育てる、昔ながらの造り。手間と時間がかかる。山廃は、生酛の「山おろし」という作業を省いた造り。',
  'にごり酒': 'もろみを目の粗い布でこし、米の粒をわざと残した酒。発酵が続いていて、泡の出るものもある。',
  '生酒': 'ふつうは2回行う加熱の処理(火入れ)を、一度もしない酒。冷やして運び、早めに飲む。',
  'ピルスナー': '1842年にチェコのピルゼンで生まれた、金色のビール。世界でいちばん飲まれている種類で、日本の大手のビールもほとんどがこの仲間。',
  'ペールエール': 'イギリス生まれのビール。アメリカでは、柑橘の香りのホップを使うアメリカン・ペールエールに発展した。',
  'IPA': 'インディア・ペールエールの略。ホップをたくさん使う。18〜19世紀にイギリスからインドへ送ったビールが、名前の由来と言われる。',
  'ヴァイツェン(白ビール)': 'ドイツ南部のバイエルン地方の、小麦を半分以上使うビール。酵母が、バナナやクローブのような香りを出す。',
  'スタウト(黒ビール)': '焦がした大麦を使う、黒いビール。アイルランドのギネスが代表。',
  'セゾン': 'ベルギー南部の農家が、夏の農作業のときに飲むために冬に仕込んだビール。',
});
/** 関連した写真の鍵(STYLESの名前 → data/drink-photos.jsonのid)。写真はイメージ(その銘柄そのものではない)。合う写真が見つからなかったもの(ケニア・グアテマラ・ビール)は持たない */
export const STYLE_PHOTO = Object.freeze({
  'エチオピア(浅煎り)': 'c-ethiopia', 'コロンビア': 'c-colombia', 'コスタリカ(ハニー精製)': 'c-costarica', 'ブラジル': 'c-brazil', 'マンデリン(深煎り)': 'c-mandheling', '深煎りのブレンド': 'c-dark',
  'ソーヴィニヨン・ブラン(白)': 'w-sauvignon', 'シャルドネ(樽熟成・白)': 'w-chardonnay', 'リースリング(白)': 'w-riesling', '甲州(白)': 'w-koshu', 'ピノ・ノワール(赤)': 'w-pinot', 'メルロー(赤)': 'w-merlot', 'カベルネ・ソーヴィニヨン(赤)': 'w-cabernet', 'シラー(赤)': 'w-syrah',
  '純米大吟醸': 's-nama', '吟醸・純米吟醸': 's-nama', '本醸造の辛口': 's-junmai', '純米(生酛・山廃)': 's-junmai', 'にごり酒': 's-nigori', '生酒': 's-nama', // 日本酒は銘柄のラベルが写っていない3枚(杉玉・徳利とお猪口・にごり酒)だけ
});
/** さけのわの指標(f1〜f6)ごとのひとこと(いちばん強い指標で銘柄のタイプを言う・一般的な目安)と写真の鍵 */
export const SAKE_NOTE = Object.freeze([
  '果物や花のような香りがはっきりしたタイプ。冷やして、香りの広がるグラスで。',
  '米のうまみと甘みがふくらむタイプ。常温やぬる燗でも。',
  'どっしりした濃い味わいのタイプ。味の濃い料理や、燗に合う。',
  '香りは控えめで、落ち着いたタイプ。食事と一緒に、温度を選ばず。',
  'あと味のすっきりした辛口のタイプ。冷やして、刺身や塩味の料理と。',
  '軽くさらりと飲めるタイプ。よく冷やして。',
]);
const SAKE_PHOTO = ['s-nama', 's-junmai', 's-junmai', 's-junmai', 's-nama', 's-nama']; // 華やか・ドライ・軽快 = 杉玉 / 芳醇・重厚・穏やか = 徳利とお猪口
/** 銘柄のおもな品種 / 産地の国 → STYLESの名前(解説と写真を借りる)。ワインは色が合うときだけ */
const GRAPE_STYLE = Object.freeze({ 'ソーヴィニヨン・ブラン': ['ソーヴィニヨン・ブラン(白)', 1], 'シャルドネ': ['シャルドネ(樽熟成・白)', 1], 'リースリング': ['リースリング(白)', 1], 'ピノ・ノワール': ['ピノ・ノワール(赤)', 0], 'メルロー': ['メルロー(赤)', 0], 'カベルネ・ソーヴィニヨン': ['カベルネ・ソーヴィニヨン(赤)', 0], 'シラー': ['シラー(赤)', 0] });
const ORIGIN_STYLE = Object.freeze({ 'エチオピア': 'エチオピア(浅煎り)', 'ケニア': 'ケニア', 'グアテマラ': 'グアテマラ', 'コロンビア': 'コロンビア', 'コスタリカ': 'コスタリカ(ハニー精製)', 'ブラジル': 'ブラジル' });
/** 候補(suggestのpick / others)の解説と写真の鍵{ about, photo } */
export function infoOf(c) {
  if (!c) return { about: '', photo: null };
  if (c.src === 'xwines') {
    const g = (c.grapes || [])[0], st = g && GRAPE_STYLE[g] && (GRAPE_STYLE[g][1] === c.type || (GRAPE_STYLE[g][1] === 1 && c.type === 2)) ? GRAPE_STYLE[g][0] : null;
    const head = `${c.area ? `${c.area}の` : ''}${WINE_TYPES[c.type] || ''}ワイン。${c.grapes && c.grapes.length ? `品種は${c.grapes.join('、')}。` : ''}${c.abv ? `アルコール度数${c.abv}%。` : ''}`;
    return { about: tidy(`${head}${st ? `${g}は、${STYLE_ABOUT[st]}` : ''}`), photo: (st && STYLE_PHOTO[st]) || null };
  }
  if (c.src === 'firstbloom') {
    const st = (c.proc === 'スマトラ式' && c.country === 'インドネシア' ? 'マンデリン(深煎り)' : ORIGIN_STYLE[c.country]) || null;
    const head = `${c.country === 'ブレンド' ? '複数の産地の豆のブレンド' : `${c.country}産の豆`}${c.proc ? `(${procLabel(c.proc)})` : ''}。${c.year ? `${c.year}年ごろに、` : ''}海外のロースター${c.maker}が扱っていた銘柄です。`;
    return { about: tidy(`${head}${st ? STYLE_ABOUT[st] : ''}同じ銘柄は、もう売っていないことが多いので、同じ産地・精製の豆を探す目安にしてください。`), photo: (st && STYLE_PHOTO[st]) || null };
  }
  if (c.src === 'sakenowa' && Array.isArray(c.f)) {
    const top = c.f.indexOf(Math.max(...c.f));
    const from = [c.area, c.maker].filter(Boolean).join('の');
    return { about: `${from ? `${from}の銘柄。` : ''}${SAKE_NOTE[top] || ''}`, photo: SAKE_PHOTO[top] || null };
  }
  return { about: STYLE_ABOUT[c.name] || '', photo: STYLE_PHOTO[c.name] || null };
}
/** data/drink-photos.json → { id: { img, w, h, credit, page } }(imgは同梱のdata/drinks/ だけ・pageはhttpsだけ) */
export function parsePhotos(raw) {
  const out = {};
  if (!Array.isArray(raw)) return out;
  for (const x of raw) {
    if (!x || typeof x !== 'object' || !/^[a-z0-9-]{1,30}$/.test(x.id || '') || !/^data\/drinks\/[a-z0-9-]+\.jpg$/.test(x.img || '') || !(+x.w > 0 && +x.h > 0)) continue;
    out[x.id] = { img: x.img, w: Math.round(+x.w), h: Math.round(+x.h), credit: typeof x.credit === 'string' ? x.credit.slice(0, 200) : '', page: /^https:\/\//.test(x.page || '') ? String(x.page).slice(0, 300) : '' };
  }
  return out;
}
/** おすすめのもとの説明の短い版(札にいつも出す1行) */
export function basisShort(tg) {
  if (!tg || !tg.basis) return '日替わり';
  return { self: '伝えてもらった好みから', mix: '好みの申告と記録から', top: '好きなものの記録から', all: 'これまでの記録から' }[tg.basis];
}
