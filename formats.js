/* 任何格式的入口：先看檔案內容判斷類型，再交給對應的解析器，回傳 {kind, blocks, warn, pdf?, scan?} */
Object.assign(LIB, {
  zip: ['https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js', 'JSZip'],
  xlsx: ['https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js', 'XLSX']
});
const esc = s => String(s).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
const xml = s => new DOMParser().parseFromString(s, 'application/xml');
const kids = (n, name) => [...n.children].filter(c => c.localName === name);
const all = (n, name) => [...n.getElementsByTagName('*')].filter(c => c.localName === name);
const first = (n, name) => all(n, name)[0];
const P = (s, o) => ({ t: 'p', runs: tidy([{ s, ...o }]) });
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml', avif: 'image/avif' };
const extOf = s => (/\.(\w+)$/.exec(s || '') || [])[1]?.toLowerCase() || '';
async function zipImg(z, path) {
  const f = z.file(path), m = MIME[extOf(path)];
  return f && m ? `data:${m};base64,${await f.async('base64')}` : '';
}
const join = (base, rel) => { const a = rel.startsWith('/') ? [] : base.split('/').slice(0, -1); for (const p of rel.replace(/^\//, '').split('/')) p === '..' ? a.pop() : p !== '.' && a.push(p); return a.join('/'); };

function decode(buf) {
  const u = new Uint8Array(buf);
  if (u[0] === 0xff && u[1] === 0xfe) return new TextDecoder('utf-16le').decode(u);
  if (u[0] === 0xfe && u[1] === 0xff) return new TextDecoder('utf-16be').decode(u);
  const n = Math.min(u.length, 20000); let bad = 0;
  for (let i = 0; i < n; i++) if (u[i] < 9 || (u[i] > 13 && u[i] < 27)) bad++;
  if (bad > n * .01) return null;
  try { return new TextDecoder('utf-8', { fatal: true }).decode(u); } catch { return new TextDecoder('big5').decode(u); }
}

/* ---------- 試算表 ---------- */
async function readSheet(data, type) {
  const X = await lib('xlsx'), wb = X.read(data, { type, cellDates: true }), blocks = []; let cut = 0;
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name]; if (!ws['!ref']) continue;
    const r = X.utils.decode_range(ws['!ref']), rows = [], hid = {};
    const R = Math.min(r.e.r, r.s.r + 1499), C = Math.min(r.e.c, r.s.c + 39); if (R < r.e.r || C < r.e.c) cut = 1;
    const span = {};
    for (const m of ws['!merges'] || []) { span[m.s.r + ',' + m.s.c] = m; for (let i = m.s.r; i <= m.e.r; i++) for (let j = m.s.c; j <= m.e.c; j++) if (i !== m.s.r || j !== m.s.c) hid[i + ',' + j] = 1; }
    for (let i = r.s.r; i <= R; i++) {
      const row = [];
      for (let j = r.s.c; j <= C; j++) {
        if (hid[i + ',' + j]) continue;
        const c = ws[X.utils.encode_cell({ r: i, c: j })], m = span[i + ',' + j], s = c ? String(c.w ?? c.v ?? '') : '';
        row.push({ th: i === r.s.r ? 1 : 0, cs: m ? Math.min(m.e.c, C) - j + 1 : 1, rs: m ? Math.min(m.e.r, R) - i + 1 : 1, blocks: s.trim() ? [P(s)] : [] });
      }
      if (row.some(c => c.blocks.length || c.rs > 1) || Object.keys(hid).some(k => k.startsWith(i + ','))) rows.push(row);
    }
    if (!rows.length) continue;
    if (type !== 'string') blocks.push({ t: 'h', l: 2, runs: [{ s: name }] });
    blocks.push({ t: 'table', rows });
  }
  return { blocks, warn: cut ? '工作表很大，只顯示每張表的前 1500 列、40 欄。' : '' };
}

/* ---------- PowerPoint ---------- */
async function readPptx(z) {
  const read = async p => z.file(p) ? xml(await z.file(p).async('string')) : null;
  const rels = async p => { const d = await read(p.replace(/([^/]+)$/, '_rels/$1.rels')), o = {}; if (d) for (const r of all(d, 'Relationship')) o[r.getAttribute('Id')] = { p: join(p, r.getAttribute('Target')), t: r.getAttribute('Type'), ext: r.getAttribute('TargetMode') === 'External' }; return o; };
  const pres = await read('ppt/presentation.xml'), pr = await rels('ppt/presentation.xml'), blocks = []; let n = 0, lost = 0;
  const rid = e => [...e.attributes].find(a => a.localName === 'id' && a.namespaceURI?.includes('relationships'))?.value;
  const paras = tx => kids(tx, 'p').map(p => ({ lvl: +(kids(p, 'pPr')[0]?.getAttribute('lvl') || 0), none: !!(kids(p, 'pPr')[0] && kids(kids(p, 'pPr')[0], 'buNone')[0]), runs: tidy([...p.children].flatMap(r => r.localName === 'br' ? [{ s: '\n' }] : r.localName === 'r' || r.localName === 'fld' ? [{ s: first(r, 't')?.textContent || '', b: kids(r, 'rPr')[0]?.getAttribute('b') === '1' ? 1 : 0, i: kids(r, 'rPr')[0]?.getAttribute('i') === '1' ? 1 : 0 }] : [])) })).filter(p => plain(p.runs).trim());
  for (const id of all(pres, 'sldId')) {
    const path = pr[rid(id)]?.p, d = path && await read(path); if (!d) continue; n++;
    const R = await rels(path), tree = first(d, 'spTree'), items = [];
    const collect = (node, dx, dy) => { for (const s of node.children) {
      const off = first(s, 'off'), y = +(off?.getAttribute('y') || 0) + dy, x = +(off?.getAttribute('x') || 0) + dx;
      if (s.localName === 'grpSp') collect(s, 0, 0); else if (/^(sp|pic|graphicFrame)$/.test(s.localName)) items.push({ s, y: off ? y : -1, x });
    } };
    collect(tree, 0, 0);
    const ph = s => first(s, 'ph')?.getAttribute('type') || (first(s, 'ph') ? 'body' : '');
    const tt = items.find(i => /title/i.test(ph(i.s))), tp = tt && first(tt.s, 'txBody') ? paras(first(tt.s, 'txBody')) : [];
    blocks.push({ t: 'page', n, slide: 1 }, { t: 'h', l: 2, runs: tp.length ? tidy(tp.flatMap((p, i) => [...(i ? [{ s: ' ' }] : []), ...p.runs.map(r => ({ s: r.s }))])) : [{ s: `投影片 ${n}` }] });
    items.sort((a, b) => Math.abs(a.y - b.y) > 3e5 ? a.y - b.y : a.x - b.x);
    for (const { s } of items) {
      if (tt && s === tt.s) continue; const k = ph(s); if (/^(sldNum|dt|ftr)$/.test(k)) continue;
      if (s.localName === 'pic') { const im = await normImg(await zipImg(z, R[[...(first(s, 'blip')?.attributes || [])].find(a => a.localName === 'embed')?.value]?.p || '')); if (im) blocks.push(im); else lost++; }
      else if (s.localName === 'sp') { const tx = kids(s, 'txBody')[0]; if (tx) { const ps = paras(tx); for (const p of ps) blocks.push(k === 'body' || k === 'obj' || (p.lvl && !p.none) ? { t: 'li', d: p.lvl, mk: '•', runs: p.runs } : { t: 'p', runs: p.runs }); } }
      else { const t = first(s, 'tbl'); if (!t) { lost++; continue; }
        blocks.push({ t: 'table', rows: kids(t, 'tr').map((tr, i) => kids(tr, 'tc').filter(c => !c.getAttribute('hMerge') && !c.getAttribute('vMerge')).map(c => ({ th: i ? 0 : 1, cs: +(c.getAttribute('gridSpan') || 1), rs: +(c.getAttribute('rowSpan') || 1), blocks: paras(kids(c, 'txBody')[0]).map(p => ({ t: 'p', runs: p.runs })) }))) }); }
    }
    const np = Object.values(R).find(r => /notesSlide$/.test(r.t)), nd = np && await read(np.p);
    if (nd) for (const s of all(nd, 'sp')) if (ph(s) === 'body') for (const p of paras(kids(s, 'txBody')[0])) blocks.push({ t: 'q', runs: [{ s: '備忘稿：' }, ...p.runs] });
  }
  return { blocks, warn: lost ? `有 ${lost} 個圖表或特殊物件無法轉成網頁內容，已略過。` : '' };
}

/* ---------- OpenDocument、EPUB、網頁 ---------- */
async function readOdf(z) {
  const d = xml(await z.file('content.xml').async('string')), bold = {};
  for (const s of all(d, 'style')) { const t = kids(s, 'text-properties')[0]; if (t) bold[s.getAttribute('style:name')] = (t.getAttribute('fo:font-weight') === 'bold' ? 'b' : '') + (t.getAttribute('fo:font-style') === 'italic' ? 'i' : ''); }
  const walk = async n => { let o = ''; for (const c of n.childNodes) {
    if (c.nodeType === 3) { o += esc(c.nodeValue); continue; } if (c.nodeType !== 1) continue;
    const k = c.localName, A = a => c.getAttribute(a), st = bold[A('text:style-name')] || '', w = s => [...st].reduce((x, t) => `<${t}>${x}</${t}>`, s);
    if (k === 'h') o += `<h${Math.min(5, +A('text:outline-level') || 1)}>${await walk(c)}</h${Math.min(5, +A('text:outline-level') || 1)}>`;
    else if (k === 'p') o += A('text:style-name') === 'Title' ? `<h1 class="title">${await walk(c)}</h1>` : `<p>${w(await walk(c))}</p>`;
    else if (k === 'span') o += w(await walk(c));
    else if (k === 'a' && c.namespaceURI.includes('text')) o += `<a href="${esc(A('xlink:href') || '')}">${await walk(c)}</a>`;
    else if (k === 's') o += ' '; else if (k === 'tab') o += ' '; else if (k === 'line-break') o += '<br>';
    else if (k === 'list') o += `<ul>${await walk(c)}</ul>`; else if (k === 'list-item') o += `<li>${await walk(c)}</li>`;
    else if (k === 'table') o += `<table>${await walk(c)}</table>`; else if (k === 'table-row') o += `<tr>${await walk(c)}</tr>`;
    else if (k === 'table-cell') o += `<td colspan="${+A('table:number-columns-spanned') || 1}" rowspan="${+A('table:number-rows-spanned') || 1}">${await walk(c)}</td>`;
    else if (k === 'image') { const s = await zipImg(z, A('xlink:href') || ''); if (s) o += `<img src="${s}">`; }
    else if (k === 'page') o += `<h2>${esc(A('draw:name') || '投影片')}</h2>${await walk(c)}`;
    else if (!/^(tracked-changes|annotation|sequence-decls|notes|note-citation|forms|title|desc)$/.test(k)) o += await walk(c);
  } return o; };
  const r = await fromHtml(await walk(first(d, 'body'))); promote(r.blocks); return { blocks: r.blocks, warn: '' };
}
async function readEpub(z, tick) {
  const c = xml(await z.file('META-INF/container.xml').async('string')), op = first(c, 'rootfile').getAttribute('full-path'), o = xml(await z.file(op).async('string')), man = {}, blocks = [];
  for (const i of all(o, 'item')) man[i.getAttribute('id')] = join(op, decodeURIComponent(i.getAttribute('href')));
  const sp = all(o, 'itemref'), t = first(o, 'title')?.textContent.trim();
  if (t && !/^(unknown|untitled)/i.test(t)) blocks.push({ t: 'h', l: 1, title: 1, runs: [{ s: t }] });
  for (let i = 0; i < sp.length; i++) {
    tick(`讀取第 ${i + 1} / ${sp.length} 章`, (i + 1) / sp.length);
    const p = man[sp[i].getAttribute('idref')], f = p && z.file(p); if (!f) continue;
    const d = new DOMParser().parseFromString(await f.async('string'), 'text/html');
    d.querySelectorAll('script,style,nav').forEach(e => e.remove());
    for (const m of d.querySelectorAll('img')) m.setAttribute('src', await zipImg(z, join(p, decodeURIComponent(m.getAttribute('src') || ''))));
    const r = await fromHtml(d.body.innerHTML); r.blocks.forEach(b => { if (b.t === 'h') b.l++; }); blocks.push(...r.blocks);
  }
  return { blocks, warn: '' };
}
async function readHtml(s) {
  const d = new DOMParser().parseFromString(s, 'text/html');
  d.querySelectorAll('script,style,nav,noscript,template,iframe,svg,button,input,select').forEach(e => e.remove());
  const main = d.querySelector('main,article') || d.body, r = await fromHtml((main.textContent.trim().length > d.body.textContent.trim().length * .4 ? main : d.body).innerHTML);
  return { blocks: r.blocks, warn: r.lostImg ? `有 ${r.lostImg} 張圖存在外部網站，無法載入，已略過。` : '' };
}

/* ---------- RTF 與舊版 Office ---------- */
function readRtf(buf) {
  const s = new TextDecoder('latin1').decode(buf), cp = (/\\ansicpg(\d+)/.exec(s) || [])[1];
  let dec; try { dec = new TextDecoder({ 950: 'big5', 936: 'gbk', 932: 'shift_jis', 949: 'euc-kr' }[cp] || 'windows-' + (cp || 1252)); } catch { dec = new TextDecoder('windows-1252'); }
  const out = [], st = []; let runs = [], g = { skip: 0, b: 0, i: 0, uc: 1 }, bytes = [], eat = 0;
  const put = t => { if (!g.skip) runs.push({ s: t, b: g.b, i: g.i }); }, fl = () => { if (bytes.length) { const t = dec.decode(new Uint8Array(bytes)); bytes = []; put(t); } };
  const par = () => { const r = tidy(runs); const k = /^\s*(?:[•·\uf0b7\uf0a7]|(\d+[.)]))\s+/.exec(plain(r)); if (k && r[0].s.length >= k[0].length) { r[0].s = r[0].s.slice(k[0].length); out.push({ t: 'li', d: 0, mk: k[1] || '•', runs: tidy(r) }); } else if (plain(r).trim()) out.push({ t: 'p', runs: r }); runs = []; };
  const re = /\\'([0-9a-f]{2})|\\([a-z]+)(-?\d+)? ?|\\([^a-z])|([{}])|[\r\n]+|([^\\{}\r\n]+)/gi; let m;
  while ((m = re.exec(s))) {
    if (m[1]) { if (eat) eat--; else if (!g.skip) bytes.push(parseInt(m[1], 16)); continue; }
    fl();
    if (m[2]) { const w = m[2], n = m[3];
      if (/^(fonttbl|colortbl|stylesheet|info|pict|header|footer|headerl|headerr|footerl|footerr|listtable|listoverridetable|themedata|datastore|latentstyles|fldinst|object|generator|rsidtbl|pgptbl)$/.test(w)) g.skip = 1;
      else if (w === 'par' || w === 'sect' || w === 'row') { if (!g.skip) par(); } else if (w === 'cell') put('　'); else if (w === 'line') put('\n'); else if (w === 'tab') put(' ');
      else if (w === 'b') g.b = n === '0' ? 0 : 1; else if (w === 'i') g.i = n === '0' ? 0 : 1; else if (w === 'plain' || w === 'pard') { if (w === 'plain') g.b = g.i = 0; }
      else if (w === 'uc') g.uc = +n; else if (w === 'u') { put(String.fromCharCode(+n < 0 ? +n + 65536 : +n)); eat = g.uc; }
      else { const q = { lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”', endash: '–', emdash: '—', bullet: '•' }[w]; if (q) put(q); }
    } else if (m[4]) { if (m[4] === '*') g.skip = 1; else if (/[\\{}]/.test(m[4])) put(m[4]); else if (m[4] === '~') put(' '); }
    else if (m[5] === '{') st.push({ ...g }); else if (m[5] === '}') { g = st.pop() || g; eat = 0; }
    else if (m[6]) { let t = m[6]; if (eat) { const k = Math.min(eat, t.length); t = t.slice(k); eat -= k; } if (t) put(t); }
  }
  fl(); par(); promote(out); return { blocks: out, warn: '' };
}
const legacy = '這是舊版 Office 格式，只取出文字，圖片與版面沒有保留。想要完整內容，可用 Office 另存成新格式再載入。';
function readDoc(word, tab) {
  const v = new DataView(word.buffer, word.byteOffset, word.length), T = new DataView(tab.buffer, tab.byteOffset, tab.length);
  let p = v.getUint32(0x1a2, true), end = p + v.getUint32(0x1a6, true), s = '';
  while (p < end && T.getUint8(p) === 1) p += 3 + T.getUint16(p + 1, true);
  if (T.getUint8(p) !== 2) throw new Error('這份 .doc 無法解析，請用 Word 另存成 .docx 再載入');
  const n = (T.getUint32(p + 1, true) - 4) / 12, a = p + 5; const cp = i => T.getUint32(a + i * 4, true);
  for (let i = 0; i < n; i++) { const fc = T.getUint32(a + (n + 1) * 4 + i * 8 + 2, true), c = fc & 0x40000000, o = c ? (fc & 0x3fffffff) / 2 : fc, len = cp(i + 1) - cp(i); s += new TextDecoder(c ? 'windows-1252' : 'utf-16le').decode(word.subarray(o, o + len * (c ? 1 : 2))); }
  s = s.slice(0, v.getUint32(0x4c, true)).replace(/\x13[^\x13-\x15]*\x14/g, '').replace(/\x13[^\x13-\x15]*\x15/g, '').replace(/\x15/g, '');
  const blocks = []; let rows = null, row = [];
  for (const m of s.matchAll(/([^\r\x07\x0c]*)([\r\x07\x0c]|$)/g)) {
    const t = m[1].replace(/\x0b/g, '\n').replace(/[\x00-\x08\x0e-\x1f]/g, '').trim();
    if (m[2] === '\x07') { if (!t && row.length && s[m.index - 1] === '\x07') { (rows ||= []).push(row); row = []; } else row.push({ th: 0, cs: 1, rs: 1, blocks: t ? [P(t)] : [] }); continue; }
    if (rows) { blocks.push({ t: 'table', rows }); rows = null; } if (t) blocks.push(P(t));
  }
  if (rows) blocks.push({ t: 'table', rows });
  return { blocks: blocks.filter(b => b.rows || b.runs.length), warn: legacy };
}
function readPpt(u) {
  const v = new DataView(u.buffer, u.byteOffset, u.length), outline = [], slides = [];
  const walk = (p, end, ctx) => { while (p + 8 <= end) {
    const vi = v.getUint16(p, true), ty = v.getUint16(p + 2, true), len = v.getUint32(p + 4, true), q = p + 8, e = Math.min(end, q + len);
    if (ty === 1006) { const s = []; slides.push(s); walk(q, e, { s }); }
    else if (ty === 4080) walk(q, e, (vi >> 4) === 0 ? { o: 1 } : { no: 1 });
    else if (ty === 1011 && ctx.o) outline.push([]);
    else if ((ty === 4000 || ty === 4008) && !ctx.no) { const t = new TextDecoder(ty === 4000 ? 'utf-16le' : 'windows-1252').decode(u.subarray(q, e)); (ctx.s || (ctx.o && outline[outline.length - 1]))?.push(...t.split(/\r/).map(x => x.replace(/\x0b/g, '\n').trim()).filter(Boolean)); }
    else if ((vi & 15) === 15 && ty !== 1016 && ty !== 1008) walk(q, e, ctx);
    p = q + len; } };
  walk(0, u.length, { no: 1 });
  const blocks = []; for (let i = 0; i < Math.max(slides.length, outline.length); i++) { const t = [...new Set([...(outline[i] || []), ...(slides[i] || [])])].filter(x => x !== '*'); blocks.push({ t: 'h', l: 2, runs: [{ s: t.shift() || `投影片 ${i + 1}` }] }, ...t.map(s => ({ t: 'li', d: 0, mk: '•', runs: [{ s }] }))); }
  return { blocks, warn: legacy };
}

function readTxt(s) {
  const L = s.replace(/\r\n?/g, '\n').split('\n'), full = L.filter(x => x.trim()), wrap = full.length > 5 && L.length > full.length && full.filter(x => x.length > 55 && x.length < 95).length > full.length * .5;
  const ps = wrap ? s.replace(/\r/g, '').split(/\n\s*\n/).map(p => p.trim().replace(/\s*\n\s*/g, ' ')) : full;
  const blocks = ps.filter(p => p.trim()).map(p => P(p)); return { blocks, warn: '' };
}

async function readAny(buf, name, tick) {
  const u = new Uint8Array(buf), ext = extOf(name), sig = String.fromCharCode(...u.subarray(0, 12)), K = (kind, r) => ({ kind, ...r });
  if (sig.startsWith('%PDF')) return K('PDF', await readPdf(buf, tick));
  if (sig.startsWith('PK')) {
    tick('解開檔案', .3); const z = await (await lib('zip')).loadAsync(buf), has = p => !!z.file(p);
    if (has('word/document.xml') || (/^do[ct][xm]$/.test(ext) && has('[Content_Types].xml'))) return K('Word', await readDocx(buf));
    if (has('ppt/presentation.xml')) return K('PowerPoint', await readPptx(z));
    if (has('xl/workbook.xml') || has('xl/workbook.bin')) return K('Excel', await readSheet(u, 'array'));
    if (has('META-INF/container.xml')) return K('EPUB 電子書', await readEpub(z, tick));
    if (has('content.xml')) { const mt = has('mimetype') ? await z.file('mimetype').async('string') : ''; return /spreadsheet/.test(mt) ? K('試算表', await readSheet(u, 'array')) : K('OpenDocument', await readOdf(z)); }
    const pv = Object.keys(z.files).find(f => /preview\.pdf$/i.test(f)); if (pv) return K('iWork', await readPdf(await z.file(pv).async('arraybuffer'), tick));
    const pj = Object.keys(z.files).find(f => /^preview\.jpg$/i.test(f)); if (pj) throw new Error('Pages、Numbers、Keynote 檔請先在 App 裡「輸出為 PDF 或 Word」再載入');
    throw new Error('這是壓縮檔，請先解壓縮，再載入裡面的文件');
  }
  if (sig.startsWith('\xd0\xcf\x11\xe0')) {
    const X = await lib('xlsx'), c = X.CFB.read(u, { type: 'array' }), g = n => { const e = X.CFB.find(c, '/' + n) || X.CFB.find(c, n); return e && e.content ? new Uint8Array(e.content) : null; };
    if (g('EncryptedPackage')) throw new Error('這份檔案有密碼保護，請先解除密碼再載入');
    const w = g('WordDocument'); if (w) { if (w[0x0b] & 1) throw new Error('這份檔案有密碼保護，請先解除密碼再載入'); return K('Word（舊版）', readDoc(w, g(w[0x0b] & 2 ? '1Table' : '0Table'))); }
    const p = g('PowerPoint Document'); if (p) return K('PowerPoint（舊版）', readPpt(p));
    if (g('Workbook') || g('Book')) return K('Excel（舊版）', await readSheet(u, 'array'));
    throw new Error('無法辨識這種檔案，請先另存成 PDF 或 Word 再載入');
  }
  if (sig.startsWith('{\\rtf')) return K('RTF', readRtf(buf));
  const im = sig.startsWith('\x89PNG') ? 'png' : sig.startsWith('\xff\xd8') ? 'jpg' : sig.startsWith('GIF8') ? 'gif' : /^RIFF....WEBP/s.test(sig) ? 'webp' : sig.startsWith('BM') && ext === 'bmp' ? 'bmp' : /ftyp(avif|heic|heix|mif1)/.test(sig) ? 'avif' : '';
  if (im) {
    const f = new FileReader(), src = await new Promise(ok => { f.onload = () => ok(f.result); f.readAsDataURL(new Blob([buf], { type: /heic|heix|mif1/.test(sig) ? 'image/heic' : MIME[im] })); }), b = await normImg(src);
    if (!b) throw new Error('瀏覽器無法顯示這種圖片（例如 HEIC），請先轉成 JPG 或 PNG');
    return { kind: '圖片', blocks: [b], warn: '', scan: 1 };
  }
  const s = decode(buf);
  if (s == null) throw new Error(`無法從${ext ? ` .${ext} ` : '這種'}檔案讀出文字，請先另存成 PDF 或 Word 再載入`);
  if (/^(csv|tsv)$/.test(ext)) return K('CSV', await readSheet(s, 'string'));
  if (/^(html?|xhtml)$/.test(ext) || /^\s*(<!doctype html|<html)/i.test(s)) return K('網頁', await readHtml(s));
  if (/^(md|markdown|mdx)$/.test(ext)) return K('Markdown', readMd(s));
  if (/^(json|xml|ya?ml|js|ts|jsx|tsx|py|java|c|h|cpp|cs|go|rs|rb|php|sh|sql|css|ini|toml|log|r|ipynb|bat|ps1|kt|swift)$/.test(ext)) return K('程式碼', { blocks: [{ t: 'code', s: s.slice(0, 5e5) }], warn: s.length > 5e5 ? '檔案很大，只顯示前 50 萬字元。' : '' });
  return K('文字檔', readTxt(s));
}
