/* 句子對應：切句、對齊原文與譯文、點選標示。run 上的 q 是句子編號 */
function sentenceEnds(t) {
  const re = /[。！？!?…]+[」』”’"'）)\]]*|\.["'”’)\]]*(?=\s|$)|\n+/g, out = []; let m;
  while ((m = re.exec(t))) {
    let e = m.index + m[0].length; const c = m[0][0], rest = t.slice(e);
    if (c === '.' && (/(\b(e\.g|i\.e|et al|vs|cf|figs?|eqs?|sec|no|vol|pp|dr|mr|mrs|ms|prof|st|approx|resp)|\b[a-z]|^\s*\d+(\.\d+)*)$/i.test(t.slice(0, m.index)) || /^\s*[a-z]/.test(rest))) continue;
    if (/[!?]/.test(c) && /^[\w/=&]/.test(rest)) continue;
    while (/\s/.test(t[e] || '')) e++;
    if (e > (out[out.length - 1] || 0)) out.push(e);
  }
  if (out[out.length - 1] !== t.length) out.push(t.length);
  return out;
}
function cutRuns(runs) {
  const ends = sentenceEnds(runs.map(r => r.s).join('')), out = []; let at = 0, q = 0;
  for (const r of runs) { let s = r.s; while (s) { while (at >= ends[q]) q++; const k = Math.min(s.length, ends[q] - at); out.push({ ...r, s: s.slice(0, k), q }); at += k; s = s.slice(k); } }
  return out;
}
function alignSentences(a, b) {        // 沒有句子標記的譯文：依長度比例對齊，可一對多
  const sum = x => x.reduce((n, v) => n + v, 0), r = sum(b) / (sum(a) || 1), D = [[0]], P = {};
  const steps = [[1, 1, 0], [1, 2, 1], [2, 1, 1], [2, 2, 2], [1, 0, 3], [0, 1, 3]];
  for (let i = 0; i <= a.length; i++) { D[i] ||= []; for (let j = 0; j <= b.length; j++) {
    if (i || j) D[i][j] = Infinity;
    for (const [x, y, pen] of steps) { if (i < x || j < y) continue; const la = sum(a.slice(i - x, i)) * r, lb = sum(b.slice(j - y, j)), c = D[i - x][j - y] + pen + Math.abs(la - lb) / Math.sqrt(la + lb + 1); if (c < D[i][j]) { D[i][j] = c; P[i + ',' + j] = [x, y]; } }
  } }
  const ga = [], gb = []; let i = a.length, j = b.length, g = 1e4;
  while (i || j) { const [x, y] = P[i + ',' + j]; g--; for (let k = 0; k < x; k++) ga[--i] = g; for (let k = 0; k < y; k++) gb[--j] = g; }
  return [ga, gb];
}
function paired(u) {                   // → [原文 runs, 譯文 runs]，q 相同就是同一句
  const src = cutRuns(u.runs); if (!u.tr) return [src, null];
  if (u.tr.some(r => r.q != null)) {
    const has = [...new Set(u.tr.map(r => r.q ?? 0))].sort((x, y) => x - y), near = q => has.filter(h => h <= q).pop() ?? has[0];
    return [src.map(r => ({ ...r, q: near(r.q) })), u.tr.map(r => ({ ...r, q: r.q ?? 0 }))];
  }
  const tr = cutRuns(u.tr), len = rs => { const o = []; for (const r of rs) o[r.q] = (o[r.q] || 0) + r.s.length; return o; }, [ga, gb] = alignSentences(len(src), len(tr));
  return [src.map(r => ({ ...r, q: ga[r.q] })), tr.map(r => ({ ...r, q: gb[r.q] }))];
}
/* 對照模式：點一句或選取文字，標出另一種語言的同一句。匯出的 HTML 也用這個函式，所以不能依賴外部變數 */
function pairing(root) {
  const body = document.body; let on = [], from = '';
  const clear = () => { on.forEach(e => e.classList.remove('me', 'hl')); on = []; from = ''; };
  const mark = (list, me) => { for (const x of list) { const box = x.closest('.has'), side = x.closest('.tr,.src'); if (box) for (const y of box.querySelectorAll('.x')) if (y.dataset.q === x.dataset.q) { const same = side.contains(y); if (same && !me) continue; y.classList.add(same ? 'me' : 'hl'); on.push(y); } } };
  root.addEventListener('click', e => {
    if (body.dataset.lang !== 'both' || body.dataset.edit || body.dataset.md || e.target.closest('a,summary,button')) return;
    const s = getSelection(); if (s && !s.isCollapsed) return;
    const x = e.target.closest('.has .x'), was = x && /\b(me|hl)\b/.test(x.className); clear();
    if (x && !was) { mark([x], true); from = 'tap'; }
  });
  document.addEventListener('selectionchange', () => {
    if (body.dataset.lang !== 'both' || body.dataset.edit) return;
    const s = getSelection(); if (!s.rangeCount || s.isCollapsed) { if (from === 'sel') clear(); return; }
    const r = s.getRangeAt(0), a = s.anchorNode && (s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement), side = a && root.contains(a) && a.closest('.tr,.src'); clear(); if (!side) return;
    const cls = side.classList.contains('tr') ? '.tr' : '.src', top = r.commonAncestorContainer, box = top.nodeType === 1 ? top : top.parentElement;
    mark([...(box.closest('.has') || box).querySelectorAll('.x')].filter(x => { if (!x.closest(cls) || !r.intersectsNode(x)) return false; const t = document.createRange(); t.selectNodeContents(x); if (r.compareBoundaryPoints(Range.START_TO_START, t) > 0) t.setStart(r.startContainer, r.startOffset); if (r.compareBoundaryPoints(Range.END_TO_END, t) < 0) t.setEnd(r.endContainer, r.endOffset); return t.toString().trim(); }), false);
    from = 'sel';
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') clear(); });
  return clear;
}

/* ---------- 編輯用的小工具：都回傳新的 runs，不改動原本的 ---------- */
const bare = runs => tidy((runs || []).map(({ q, ...r }) => r));
function domRuns(root) {               // 編輯框的內容 → runs
  const out = [];
  (function go(n, f) {
    for (const c of n.childNodes) {
      if (c.nodeType === 3) { out.push({ ...f, s: c.nodeValue }); continue; }
      if (c.nodeType !== 1) continue; const T = c.tagName, g = { ...f }, w = c.style?.fontWeight;
      if (T === 'BR') { out.push({ ...f, s: '\n' }); continue; }
      if (/^(DIV|P|LI)$/.test(T) && out.length && !out[out.length - 1].s.endsWith('\n')) out.push({ ...f, s: '\n' });
      if (T === 'B' || T === 'STRONG' || w === 'bold' || +w >= 600) g.b = 1; if (T === 'I' || T === 'EM') g.i = 1; if (T === 'SUP') g.sup = 1; if (T === 'SUB') g.sub = 1; if (T === 'U') g.u = 1; if (/^(S|DEL|STRIKE)$/.test(T)) g.x = 1;
      if (T === 'A' && /^(https?:|mailto:)/i.test(c.getAttribute('href') || '')) g.href = c.getAttribute('href');
      go(c, g);
    }
  })(root, {});
  const r = tidy(out); while (r.length && !r[0].s.trim()) r.shift(); while (r.length && !r[r.length - 1].s.trim()) r.pop();
  if (r.length) { r[0].s = r[0].s.trimStart(); r[r.length - 1].s = r[r.length - 1].s.trimEnd(); } return r;
}
const cloneBlocks = bs => bs.map(b => ({ ...b, ...(b.rows ? { rows: b.rows.map(r => r.map(c => ({ ...c, blocks: cloneBlocks(c.blocks) }))) } : {}) }));
function joinRuns(a, b) {
  if (!a?.length) return bare(b); if (!b?.length) return bare(a);
  const x = plain(a).slice(-1), y = plain(b)[0], gap = CJK.test(x) && CJK.test(y) ? '' : ' ';
  return bare([...a, { s: gap }, ...b]);
}
function cutAt(runs, at) {             // 在第 at 個字切成兩半
  const a = [], b = []; let n = 0;
  for (const r of runs) { const k = Math.max(0, Math.min(r.s.length, at - n)); if (k) a.push({ ...r, s: r.s.slice(0, k) }); if (k < r.s.length) b.push({ ...r, s: r.s.slice(k) }); n += r.s.length; }
  return [bare(a), bare(b)];
}
function cutOther(u, side, at) {       // 一邊在 at 分段時，另一種語言該從哪裡切：找對應的句子
  const [src, tr] = paired(u), A = side === 'src' ? src : tr, B = side === 'src' ? tr : src; if (!B) return 0;
  let n = 0, best = null, d = Infinity; const starts = [];
  for (const r of A) { if (r.q !== starts[starts.length - 1]?.q) starts.push({ q: r.q, at: n }); n += r.s.length; }
  for (const s of [...starts, { q: Infinity, at: n }]) if (Math.abs(s.at - at) < d) { d = Math.abs(s.at - at); best = s.q; }
  let k = 0; for (const r of B) { if (r.q >= best) break; k += r.s.length; } return k;
}
