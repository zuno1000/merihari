// merihari ─ nfc.js: NFCタグ(ショートカット・ブックマーク)から開く小さなページbgm.htmlの中身(v0.94・F16-8)。
// URLの指示(気分m・気分ごとのジャンルf / h・好きな曲のid ids・a=0はブラウザで開く)だけで1曲選び、YouTubeを開く。
// アプリ本体(store・同期)には触らない。覚えるのは「このページで流した曲」だけ(localStorageのmerihari.nfc.v1・同じ曲を続けて出さないため)。
// 純関数はjs/bgm.js(parseNfc / nfcPick / nfcHeard)。文字はtextContentだけで描く。
import * as bgm from './bgm.js';

const KEY = 'merihari.nfc.v1';
const app = document.getElementById('app');
const q = bgm.parseNfc(location.search);
const plat = bgm.platformOf(navigator.userAgent, navigator.maxTouchPoints || 0, navigator.platform || '');

function el(tag, props = {}, kids = []) {
  const [name, ...cls] = tag.split('.');
  const n = document.createElement(name);
  if (cls.length) n.className = cls.join(' ');
  for (const [k, v] of Object.entries(props)) { if (v == null) continue; if (k === 'onclick') n.addEventListener('click', v); else if (k === 'text') n.textContent = v; else n.setAttribute(k, v); }
  for (const c of [].concat(kids)) if (c) n.append(c);
  return n;
}
const loadHeard = () => { try { return bgm.nfcHeard(JSON.parse(localStorage.getItem(KEY) || '{}'), null, 0); } catch { return {}; } };
const saveHeard = (h) => { try { localStorage.setItem(KEY, JSON.stringify(h)); } catch { /* 覚えられなくても流す */ } };

let catalog = null;
let current = null; // { mood, song, repeat }

/** YouTubeへ。アプリで開く(iPhoneはURLスキーム・Androidはintent)か、ブラウザのwatch URL。このページは役目を終えているので同じタブで移る */
function openSong(id) { location.href = bgm.urlFor(id, q.app, plat); }

/** その気分で1曲選んで画面に出す。auto = 開いた直後(タップ無し)。play = そのままYouTubeへ */
function choose(mood, { play = true } = {}) {
  const r = bgm.nfcPick(catalog, q, mood, loadHeard());
  if (!r) { current = { mood, song: null }; render(); return; }
  current = { mood, ...r };
  saveHeard(bgm.nfcHeard(loadHeard(), r.song.id, Date.now()));
  render();
  if (play) openSong(r.song.id);
}

function moodButtons(big) {
  return el(`div.moods${big ? '.big' : ''}`, { role: 'group', 'aria-label': '気分' }, bgm.NFC_MOODS.map((m) => {
    const n = bgm.nfcCandidates(catalog, q, m).length;
    return el(`button.pick${current && current.mood === m ? '.on' : ''}`, { type: 'button', disabled: n ? null : '', 'aria-pressed': current && current.mood === m ? 'true' : 'false', onclick: () => choose(m) }, [
      el('b', { text: bgm.NFC_LABELS[m] }),
      el('span', { text: n ? bgm.NFC_HINTS[m] : (m === 'fav' ? 'まだありません(メリハリで「好き」を付けて、URLを作り直す)' : '合う曲がありません') }),
    ]);
  }));
}

function render() {
  const kids = [el('h1', { text: 'メリハリ ♪ 作業用BGM' })];
  if (current && current.song) {
    const s = current.song;
    kids.push(el('section.now', {}, [
      el('p.mood', { text: bgm.NFC_LABELS[current.mood] + (current.repeat ? '(ひとまわりしたのでもう一度)' : '') }),
      el('p.title', { text: s.t || '好きな曲' }),
      // リンクのタップなら、iPhoneはYouTubeアプリが入っていればそちらで開く(入っていなければブラウザ)
      el('a.btn', { href: q.app ? bgm.watchUrl(s.id) : bgm.urlFor(s.id, false, plat), rel: 'noopener', text: '▶ YouTubeで流す' }),
      el('button.btn.ghost', { type: 'button', onclick: () => choose(current.mood), text: 'ほかの曲にする' }),
    ]));
    kids.push(el('p.muted.small', { text: '気分を替える' }));
    kids.push(moodButtons(false));
  } else {
    if (current && !current.song) kids.push(el('p', { text: current.mood === 'fav' ? '「好きな曲」がまだありません。メリハリで流した曲に「好き」を付けてから、設定 › 作業用BGMでURLを作り直してください。' : 'その気分に合う曲がありませんでした。' }));
    else kids.push(el('p', { text: 'いまの気分は?' }));
    kids.push(moodButtons(true));
  }
  kids.push(el('p.muted.small', { text: current && current.song ? 'YouTubeが開かないときは「▶ YouTubeで流す」をタップしてください。このタブは閉じてかまいません。' : '気分をタップすると、YouTubeで1曲流れます。' }));
  app.replaceChildren(...kids);
}

bgm.loadCatalog().then((c) => {
  catalog = c;
  // 開いた直後だけ自動で流す。あとからこのタブへ戻ったとき(bfcache)は流さない
  if (q.mood) choose(q.mood); else render();
}).catch(() => { app.replaceChildren(el('h1', { text: 'メリハリ ♪ 作業用BGM' }), el('p', { text: '曲の一覧を読めませんでした。電波の良い所でもう一度開いてください。' }), el('button.btn', { type: 'button', onclick: () => location.reload(), text: 'もう一度' })); });
