/* 查單字：連點兩下英文單字，顯示英文解釋、例句，需要時再打開中文解釋。字典放在本機，不用連網 */
let dictP;
function loadDict() {
  return dictP ||= (async () => {
    if (!window.PWA) { const r = await fetch('dict.txt'); if (!r.ok) throw new Error('字典載入失敗，請再試一次'); return r.text(); }
    if (!('DecompressionStream' in window)) throw new Error('這個瀏覽器版本太舊，無法使用字典，請先更新瀏覽器');
    const parts = await Promise.all([1, 2].map(async i => { const r = await fetch(`dict.${i}.bin`); if (!r.ok) throw new Error('字典載入失敗，請確認網路後再試一次'); return r.blob(); }));
    return new Response(new Blob(parts).stream().pipeThrough(new DecompressionStream('gzip'))).text();
  })().catch(e => { dictP = null; throw /字典/.test(e.message) ? e : new Error('字典載入失敗，請確認網路後再試一次'); });
}
function dictLine(D, w) {
  const i = D.indexOf('\n' + w + '\t'); if (i < 0) return null; const f = D.slice(i + 1, D.indexOf('\n', i + 1)).split('\t'); if (f[1][0] === '>') return { to: f[1].slice(1) };
  return { w, ph: f[1], zh: f[2] ? f[2].split('|') : [], senses: f[3] ? f[3].split('|').map(s => { const k = s.indexOf(' '), [d, ex] = s.slice(k + 1).split('~'); return { pos: s.slice(0, k), d, ex }; }) : [], more: f[4] ? f[4].split('|') : [], base: f[5] };
}
// 找不到原字時，依序試去掉 's、連字號、字尾變化
function lookup(D, raw) {
  const w = raw.toLowerCase().replace(/[\u2019\u2018]/g, "'").replace(/^['-]+|['-]+$/g, ''), a = [w, w.replace(/'s$/, ''), w.replace(/-/g, '')], b = a[1], short = { "can't": 'can', "won't": 'will', "shan't": 'shall', "i'm": 'i', "let's": 'let' }[w] || (/(n't|'(re|ve|ll|d|m))$/.test(w) ? w.replace(/(n't|'(re|ve|ll|d|m))$/, '') : ''); if (short) a.unshift(short);
  for (const [re, to] of [[/ies$/, 'y'], [/es$/, ''], [/s$/, ''], [/ied$/, 'y'], [/ed$/, ''], [/ed$/, 'e'], [/([a-z])\1ed$/, '$1'], [/ing$/, ''], [/ing$/, 'e'], [/([a-z])\1ing$/, '$1'], [/ily$/, 'y'], [/ly$/, ''], [/ier$/, 'y'], [/er$/, ''], [/iest$/, 'y'], [/est$/, ''], [/isation/, 'ization'], [/ise(d|s|r)?$/, 'ize$1'], [/ising$/, 'izing'], [/our/, 'or'], [/^(?:non|re|pre|co|multi|sub)-?/, '']]) if (re.test(b)) a.push(b.replace(re, to));
  for (const x of a) { if (x.length < 1) continue; let e = dictLine(D, x), k = 0; while (e?.to && k++ < 3) e = dictLine(D, e.to); if (e && !e.to) return { ...e, short: !!short, from: e.w === w || e.w === b ? '' : raw }; }
  return null;
}
function wordAt(x, y) {
  let n, o; if (document.caretPositionFromPoint) { const p = document.caretPositionFromPoint(x, y); n = p?.offsetNode; o = p?.offset; } else { const r = document.caretRangeFromPoint?.(x, y); n = r?.startContainer; o = r?.startOffset; }
  if (n?.nodeType !== 3) return null; const s = n.data, L = /[A-Za-z\u00c0-\u024f]/, C = /[A-Za-z\u00c0-\u024f'\u2019-]/; if (!L.test(s[o] || '') && !L.test(s[o - 1] || '')) return null;
  let a = o, b = o; while (a > 0 && C.test(s[a - 1])) a--; while (b < s.length && C.test(s[b])) b++; while (a < b && !L.test(s[a])) a++; while (b > a && !L.test(s[b - 1])) b--;
  if (b <= a) return null; const r = document.createRange(); r.setStart(n, a); r.setEnd(n, b); const q = r.getBoundingClientRect(); if (x < q.left - 12 || x > q.right + 12 || y < q.top - 12 || y > q.bottom + 12) return null;
  // 連字號的字查不到時，用點到的那一半
  let c = o - a; const t = s.slice(a, b), h1 = t.lastIndexOf('-', Math.max(0, c - 1)) + 1, h2 = t.indexOf('-', c); return { text: t, part: t.slice(h1, h2 < 0 ? undefined : h2), range: r };
}
// 單字所在的那一句，前後文太長就截短
function sentenceOf(range) {
  const n = range.startContainer.parentElement, box = n.closest('.src,.tr') || n.closest('p,h1,h2,h3,h4,h5,blockquote,td,th,.li>div,.li') || n, r = document.createRange(); r.selectNodeContents(box); r.setEnd(range.startContainer, range.startOffset);
  const t = box.textContent, i = r.toString().length, w = range.toString(); let a = 0, b = t.length; for (const m of t.matchAll(/[.!?]["\u201d')\]]*\s+(?=["\u201c(\[]*[A-Z0-9])|[\u3002\uff01\uff1f\n]/g)) { const e = m.index + m[0].length; if (e <= i) a = e; else if (m.index >= i + w.length) { b = e; break; } }
  let pre = t.slice(a, i), post = t.slice(i + w.length, b); if (pre.length > 140) pre = '…' + pre.slice(-130).replace(/^\S*\s/, ''); if (post.length > 160) post = post.slice(0, 150).replace(/\s\S*$/, '') + '…';
  return pre.trim() || post.trim().length > 1 ? [pre.replace(/^\s+/, ''), w, post.replace(/\s+$/, '')] : null;
}
function wordBook(root, { get, set, blocked }) {
  const $ = i => document.getElementById(i), el = (t, c, s) => { const e = document.createElement(t); if (c) e.className = c; if (s != null) e.textContent = s; return e; };
  const POS = { n: 'noun 名詞', v: 'verb 動詞', a: 'adjective 形容詞', r: 'adverb 副詞', det: 'determiner 限定詞', pron: 'pronoun 代名詞', prep: 'preposition 介系詞', conj: 'conjunction 連接詞' };
  let zh = get('wzh') === '1', cur = null, run = 0, at = null;
  // 面板蓋住點選的字時，把文章往上捲一點
  const keep = () => requestAnimationFrame(() => { if (!at?.startContainer.isConnected || $('wd').hidden) return; const a = at.getBoundingClientRect(), b = $('wd').getBoundingClientRect(); if (a.bottom > b.top - 8 && a.top < b.bottom && a.right > b.left && a.left < b.right) scrollBy({ top: a.bottom - b.top + 40, behavior: 'smooth' }); });
  const close = () => { run++; cur = at = null; $('wd').hidden = true; };
  const mark = (s, forms) => { const p = el('p', 'ex'), re = new RegExp(`\\b(${forms.map(x => x.replace(/[^A-Za-z'-]/g, '')).filter(Boolean).join('|')})\\w{0,3}\\b`, 'gi'); let at = 0, m; while ((m = re.exec(s))) { p.append(s.slice(at, m.index), el('b', '', m[0])); at = re.lastIndex; } p.append(s.slice(at)); return p; };
  function draw(all) {
    const { e, raw, sent } = cur, out = [];
    $('ww').textContent = e ? e.w : raw; $('wp').textContent = e?.ph ? `/${e.ph}/` : '';
    if (!e) { const p = el('p', '', `字典裡沒有「${raw}」，可能是人名、縮寫或專有名詞。`), a = el('a', '', '到 Wiktionary 查'); a.href = 'https://en.wiktionary.org/wiki/' + encodeURIComponent(raw.toLowerCase()); a.target = '_blank'; a.rel = 'noopener'; out.push(p, a); }
    else {
      if (e.from) out.push(el('p', 'fr', e.short ? `${e.from} 是縮寫，以下是 ${e.w} 的解釋` : `${e.from} 是 ${e.w} 的變化形`));
      const box = el('div', 'zh'); box.append(...e.zh.map(z => el('p', '', z))); box.hidden = !zh; box.lang = 'zh-Hant'; out.push(box);
      const S = all ? e.senses : e.senses.slice(0, 4); let last = '', ol; for (const s of S) { if (s.pos !== last) { out.push(el('h4', '', POS[s.pos] || s.pos)); out.push(ol = el('ol')); last = s.pos; } const li = el('li', '', s.d); if (s.ex) li.append(mark(s.ex, [e.w, raw])); ol.append(li); }
      if (S.length < e.senses.length) { const b = el('button', 'lnk', `其他 ${e.senses.length - S.length} 個解釋`); b.onclick = () => draw(1); out.push(b); }
      if (!e.senses.length) out.push(el('p', 'fr', '這個字沒有英文解釋，請看中文解釋。'));
      if (e.more.length) { out.push(el('h4', '', '例句')); out.push(...e.more.map(x => mark(x, [e.w, raw]))); }
      if (e.base && e.base !== e.w) { const b = el('button', 'lnk', `也查原形 ${e.base}`); b.onclick = () => show(e.base, e.base, sent); out.push(b); }
    }
    if (sent) { const h = el('h4', '', '這份文件裡的句子'); if (speech.ok) { const b = el('button', 'say', '朗讀這句'); b.onclick = () => speech.busy === 'sent' ? speech.stop() : speech.say(sent.join(''), 'sent'); h.append(b); } out.push(h); const p = el('p', 'ex'); p.append(sent[0], el('b', '', sent[1]), sent[2]); out.push(p); }
    $('wb').replaceChildren(...out); $('wz').hidden = !e?.zh.length; $('wz').textContent = zh ? '隱藏中文解釋' : '顯示中文解釋'; $('wz').setAttribute('aria-pressed', zh);
  }
  async function show(text, part, sent) {
    const me = ++run; set('wtip', '1'); if ($('stt').textContent.startsWith('小提示')) $('stb').click(); $('wd').hidden = false; $('wz').hidden = true; $('ww').textContent = text; $('wp').textContent = ''; const slow = setTimeout(() => { if (me === run) $('wb').replaceChildren(el('p', 'fr', '第一次使用，正在載入字典…')); }, 150);
    try { const D = await loadDict(); if (me !== run) return; cur = { e: lookup(D, text) || (part !== text ? lookup(D, part) : null), raw: text, sent }; draw(); } catch (e) { if (me === run) { cur = null; $('wb').replaceChildren(el('p', '', e.message)); } } finally { clearTimeout(slow); }
    $('wb').scrollTop = 0; keep();
  }
  $('wz').onclick = () => { zh = !zh; set('wzh', zh ? '1' : '0'); if (cur) { const y = $('wb').scrollTop; draw($('wb').querySelectorAll('li').length > 4); $('wb').scrollTop = zh ? 0 : y; keep(); } };
  $('wx').onclick = () => { getSelection().removeAllRanges(); close(); }; document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('wd').hidden) close(); });
  let t0 = 0, x0 = 0, y0 = 0;          // 手機沒有可靠的雙擊事件，用兩次點擊的時間和距離判斷
  const tap = e => {
    const now = e.timeStamp, near = Math.hypot(e.clientX - x0, e.clientY - y0) < 24, two = near && (e.detail === 2 || now - t0 < 420); t0 = two ? 0 : now; x0 = e.clientX; y0 = e.clientY;
    if (!two || blocked() || e.target.closest('a,button,summary,input,.toc,.pg')) return; const w = wordAt(e.clientX, e.clientY); if (!w || (w.text.length < 2 && !/^[aAI]$/.test(w.text))) return;
    const s = getSelection(); s.removeAllRanges(); s.addRange(w.range); const inDoc = root.contains(e.target); show(w.text, w.part, inDoc ? sentenceOf(w.range) : cur?.sent);
    if (inDoc) { at = w.range; keep(); }
  };
  root.addEventListener('click', tap); $('wb').addEventListener('click', tap);
  return close;
}
