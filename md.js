/* 全文 Markdown 編輯：區塊 ⇄ Markdown，以及把改過的內容合併回原文件 */
function mdRuns(runs, nl = '<br>') {
  return bare(runs).map(r => {
    const s = r.s.replace(/[\\*`]|~~/g, '\\$&').replace(/\[(?=[^\]]*\]\()/g, '\\[').replace(/<(?=\/?(sup|sub|br|u|ins)\b|!--)/gi, '\\<').replace(/\n/g, nl), t = s.trim(); if (!t) return s;
    let y = r.sup ? `<sup>${t}</sup>` : r.sub ? `<sub>${t}</sub>` : r.b && r.i ? `***${t}***` : r.b ? `**${t}**` : r.i ? `*${t}*` : t; if (r.x) y = `~~${y}~~`; if (r.u) y = `<u>${y}</u>`; if (r.href) y = `[${y}](${r.href})`;
    return (/^\s/.test(s) ? ' ' : '') + y + (/\s$/.test(s) ? ' ' : '');
  }).join('');
}
const pct = b => Math.min(100, Math.max(1, Math.round(b.w / 8)));   // 圖片寬度占內文欄寬的百分比
// 對齊語法用 HTML 標籤表示
const wrapAl = (b, s) => b.al ? `<p align="${b.al}">${s}</p>` : s;
const sepRow = r => '|' + r.map(c => c.al === 'center' ? ' :---: |' : c.al === 'right' ? ' ---: |' : ' --- |').join('');
const plainTable = b => !b.rows.some(r => r.some(c => c.cs > 1 || c.rs > 1 || c.blocks.some(x => !x.runs || x.t === 'li')));
// refs 收集無法用文字表示的東西（圖片、合併儲存格的表格），在 Markdown 裡用代號代替
function mdBlock(b, tr, refs) {
  const R = u => tr && u.tr ? u.tr : u.runs, safe = s => s.replace(/^(\s*)(?=[_=][\s_=]*$)/, '$1\\').replace(/^(\s*)<(?=(p|div|center|h[1-6])\b)/i, '$1\\<').replace(/^(\s*)([-+#>|]|\d+(?=[.)]))/, (m, a, c) => /\d/.test(c) ? m : a + '\\' + c).replace(/^(\s*\d+)([.)])(?=\s)/, '$1\\$2');
  const ref = (k, x) => { let i = refs[k].findIndex(y => y === x || (x.src && y.src === x.src)); if (i < 0) i = refs[k].push(x) - 1; return i + 1; };
  if (b.t === 'h' && b.al) { const n = b.title ? 1 : Math.min(6, b.l || 2); return `<h${n} align="${b.al}">${mdRuns(R(b).map(r => ({ ...r, b: 0 })))}</h${n}>`; }
  if (b.t === 'h') return '#'.repeat(b.title ? 1 : Math.min(6, b.l || 2)) + ' ' + mdRuns(R(b).map(r => ({ ...r, b: 0 })));
  if (b.t === 'li') return '  '.repeat(Math.min(4, b.d || 0)) + (/^\d+[.)]$/.test(b.mk) ? b.mk : '-') + ' ' + mdRuns(R(b));
  if (b.t === 'q') return '> ' + mdRuns(R(b));
  if (b.t === 'hr') return '---';
  if (b.t === 'code') return '```\n' + b.s + '\n```';
  if (b.t === 'img') { const n = ref('img', b); const w = pct(b); return wrapAl(b, `![圖片 ${n}](#圖${n}${w < 100 ? ` =${w}%` : ''})`); }
  if (b.t === 'page') return `<!-- ${b.slide ? '投影片' : '第'} ${b.n}${b.slide ? '' : ' 頁'} -->`;
  if (b.t === 'table') {
    if (!plainTable(b)) return `[[表格 ${ref('tbl', b)}]]`;
    const cell = c => c.blocks.map(x => mdRuns(R(x))).join('<br>').replace(/\|/g, '\\|'), row = r => '| ' + r.map(cell).join(' | ') + ' |';
    return [row(b.rows[0]), sepRow(b.rows[0]), ...b.rows.slice(1).map(row)].join('\n');
  }
  return !b.runs ? '' : b.al ? wrapAl(b, safe(mdRuns(R(b)))) : safe(mdRuns(R(b), '  \n'));
}
function mdDoc(bs, tr, refs) {
  let s = '', last = null; for (const b of bs) { const x = mdBlock(b, tr, refs); if (!x) continue; s += (s ? last === 'li' && b.t === 'li' ? '\n' : '\n\n' : '') + x; last = b.t; } return s + '\n';
}
function mdParse(text, refs) {
  const out = [], L = text.replace(/\r/g, '').split('\n'); let buf = []; const flush = () => { if (buf.some(s => s.trim())) out.push(...userMd(buf.join('\n'))); buf = []; };
  for (let i = 0; i < L.length; i++) {
    let m; const s = L[i], bx = !/^```/.test(s) && mdBox0(L, i);
    if (bx) { flush(); i = bx.next; for (const b of boxed(bx, t => mdParse(t, refs).map(b => b.t === 'img' && bx.al && b.al !== bx.al ? { ...b, al: undefined } : b))) out.push(out.includes(b) ? { ...b } : b); continue; }
    if (/^```/.test(s)) { flush(); const c = []; while (++i < L.length && !/^```/.test(L[i])) c.push(L[i]); out.push({ t: 'code', s: c.join('\n') }); }
    else if ((m = /^\s*!\[[^\]]*\]\(#圖(\d+)(?:\s*=(\d{1,3})%)?\)\s*$/.exec(s))) { flush(); let b = refs.img[m[1] - 1]; if (b) { if (b.al) b = { ...b, al: undefined }; const p = Math.min(100, Math.max(5, +(m[2] || 100))); if (p !== pct(b)) { const nw = b.nw || b.w, nh = b.nh || b.h; b = { ...b, nw, nh, w: p * 8, h: Math.round(nh * p * 8 / nw) }; } out.push(out.includes(b) ? { ...b } : b); } }
    else if ((m = /^\s*\[\[表格 (\d+)\]\]\s*$/.exec(s))) { flush(); const b = refs.tbl[m[1] - 1]; if (b && !out.includes(b)) out.push(b); }
    else if ((m = /^\s*<!-- (第|投影片) (\d+)( 頁)? -->\s*$/.exec(s))) { flush(); out.push({ t: 'page', n: +m[2], ...(m[1] === '投影片' ? { slide: 1 } : {}) }); }
    else buf.push(s);
  }
  flush(); return out;
}
// 原文件換成 Markdown 再讀回來的樣子，用來判斷哪些段落真的被改過
function mdNorm(base, refs) { const raw = base.map(b => mdBlock(b, 0, refs)), back = mdParse(mdDoc(base, 0, refs), refs); return back.length === raw.length ? back.map(b => mdBlock(b, 0, refs)) : raw; }
// 沒改到的區塊沿用原物件（保留譯文、編號、屬性）；改過的盡量對回原本那一段，保留它的譯文
function mdMerge(base, text, refs, needs, carry) {
  const now = mdParse(text, refs), A = mdNorm(base, refs), N = now.map(b => mdBlock(b, 0, refs)), out = now.slice(); let p = 0, ea = A.length, en = N.length, stale = 0;
  while (p < ea && p < en && A[p] === N[p]) { out[p] = base[p]; p++; }
  while (ea > p && en > p && A[ea - 1] === N[en - 1]) out[--en] = base[--ea];
  const gap = (a0, a1, n0, n1) => {
    const free = []; for (let i = a0; i < a1; i++) if (base[i].runs) free.push(i); const txt = []; for (let j = n0; j < n1; j++) if (now[j].runs) txt.push(j);
    const sim = (x, y) => { let i = 0, k = 0; const m = Math.min(x.length, y.length); while (i < m && x[i] === y[i]) i++; while (k < m - i && x[x.length - 1 - k] === y[y.length - 1 - k]) k++; return (i + k) / Math.max(x.length, y.length, 1); };
    txt.forEach((j, k) => { let best = -1, v = .35; for (const i of free) { if (i < 0) continue; const s = sim(plain(base[i].runs), plain(now[j].runs)) + (free.length === txt.length && free[k] === i ? .2 : 0); if (s > v) { v = s; best = i; } } if (free.length === txt.length && best < 0) best = free[k];
      if (best == null || best < 0) return; const o = base[best]; free[free.indexOf(best)] = -1; const u = { ...now[j], id: o.id }; if (o.tr) { u.tr = plain(u.runs) === plain(o.runs) ? o.tr : bare(o.tr); if (plain(u.runs) !== plain(o.runs)) stale++; } out[j] = u; });
    carry(base.slice(a0, a1), out.slice(n0, n1).filter(b => b.rows && !base.includes(b)));
  };
  const n = ea - p, m = en - p;
  if (n && m && n * m < 4e6) {
    const W = m + 1, D = new Uint16Array((n + 1) * W); for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) D[i * W + j] = A[p + i] === N[p + j] ? D[(i + 1) * W + j + 1] + 1 : Math.max(D[(i + 1) * W + j], D[i * W + j + 1]);
    let i = 0, j = 0, a0 = 0, n0 = 0; while (i < n && j < m) { if (A[p + i] === N[p + j]) { gap(p + a0, p + i, p + n0, p + j); out[p + j] = base[p + i]; a0 = ++i; n0 = ++j; } else if (D[(i + 1) * W + j] >= D[i * W + j + 1]) i++; else j++; } gap(p + a0, ea, p + n0, en);
  } else if (m) gap(p, ea, p, en);
  // 編號：新段落接在最大值後面
  let id = 0; const all = function* (bs) { for (const b of bs) { if (b.runs) yield b; else if (b.rows) for (const r of b.rows) for (const c of r) yield* all(c.blocks); } }; for (const u of all(base)) id = Math.max(id, u.id || 0);
  const old = new Set(base), used = new Set(); out.forEach((b, i) => { if (!old.has(b)) for (const u of all([b])) { if (!u.id || used.has(u.id)) u.id = ++id; u.en = u.tr ? 1 : needs(u); } for (const u of all([b])) used.add(u.id); });
  if (!out.some(b => b.title)) { const i = out.findIndex(b => b.t === 'h' && b.l === 1); if (i >= 0 && !old.has(out[i])) out[i].title = 1; }
  return { blocks: out, stale };
}

// 舊版把對齊標籤當成文字存下來，開啟時轉成真正的對齊
function fixAlign(bs) {
  let n = 0; for (const b of bs) { if (b.t !== 'p' || b.al) continue; const m = /^\s*<(p|div|center|h[1-6])\b([^<>]*)>[^]*<\/\1>\s*$/i.exec(plain(b.runs)), al = m && alignOf(m[1], m[2]); if (!al) continue;
    const cut = rs => tidy(rs.map((r, i) => ({ ...r, s: (i ? r.s : r.s.replace(/^\s*<[^<>]*>/, '')).replace(i === rs.length - 1 ? /<\/\w+>\s*$/ : /$^/, '') }))); b.runs = cut(b.runs); if (b.tr) b.tr = cut(b.tr); if (al !== 'left') b.al = al; if (/^h/i.test(m[1])) { b.t = 'h'; b.l = +m[1][1]; } n++; }
  return n;
}

/* 清單項目的編號或符號在文字框裡和文字放在一起：拆出開頭的標記，傳回 [標記, 其餘文字, 標記長度] */
function takeMk(runs, mk) {
  const s = plain(runs), m = mk && (s === mk || s.startsWith(mk + ' ')) ? [mk + (s === mk ? '' : ' '), mk] : /^(\d+[.)]|[-*+•])(?:\s+|$)/.exec(s);
  return m ? [m[1], tidy(cutAt(runs, m[0].length)[1]), m[0].length] : [null, runs, 0];
}

/* 逐段編輯的文字框裡輸入的 Markdown。只看這次新打的符號，原文本來就有的（例如「1. 」開頭）不動 */
const MDB = /^[ \t]*(#{1,6}[ \t]+(?=\S)|>[ \t]?(?=\S)|[-*+][ \t]+(?=\S)|\d+[.)][ \t]+(?=\S)|(?:-{3,}|\*{3,}|_{3,})[ \t]*$|\|.*\|[ \t]*$|```|<(?:p|div|center|h[1-6])\b[^<>]*>)/gm;
const MDI = /\*\*[^*\s](?:[^*]*[^*\s])?\*\*|(?<![*\w])\*[^*\s](?:[^*\n]*[^*\s])?\*(?![*\w])|~~[^~\s][^~]*~~|<(u|sup|sub)>[^<]*<\/\1>|`[^`\n]+`|\[[^\[\]\n]+\]\((?:https?:|mailto:)[^)\s]+\)|\\[!-\/:-@\[-`{-~]/g;
function typedMd(runs, old, cell) {      // cell：儲存格裡只處理粗體等文字格式
  const s = plain(runs), was = plain(old), marks = (x, re) => (x.match(re) || []).map(m => m.trim()), left = marks(was, MDB); let block = marks(s, MDB).some(m => { const i = left.indexOf(m); if (i < 0) return true; left.splice(i, 1); return false; }); const inl = marks(s, MDI).length > marks(was, MDI).length;
  if (cell) block = false; if (!block && !inl) return null;
  if (!block) return [{ inline: 1, runs: tidy((runs || []).flatMap(r => mdInline(r.s).map(x => ({ ...r, ...x })))) }];
  const raw = (runs || []).map(r => { const t = r.s.trim(), w = (a, z = a) => r.s.replace(t, () => a + t + z); return !t || t.includes('\n') || /^[#>|\-+*_`]+$/.test(t) ? r.s : r.b ? w('**') : r.i ? w('*') : r.u ? w('<u>', '</u>') : r.x ? w('~~') : r.sup ? w('<sup>', '</sup>') : r.sub ? w('<sub>', '</sub>') : r.href ? w('[', `](${r.href})`) : r.s; }).join('');
  let code = 0; const bs = userMd(raw.split('\n').map(l => { if (/^```/.test(l)) { code = !code; return l; } return code ? l : /^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(l) ? `\n${l.trim()}\n` : /\|\s*$/.test(l) ? l : l + '  '; }).join('\n')); return bs.length ? bs : null;
}
