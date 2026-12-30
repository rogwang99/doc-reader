/* 匯入：Word / PDF / Markdown → 共用的區塊模型
   區塊：{t:'h',l,runs} {t:'p',runs,k?} {t:'li',d,mk,runs} {t:'q',runs} {t:'code',s}
        {t:'img',src,w,h} {t:'table',rows:[[{th,cs,rs,blocks}]]} {t:'page',n}
   run：{s,b,i,sup,sub,href}；翻譯後多一個 tr（同樣是 runs） */
const LIB = {
  mammoth: ['https://cdn.jsdelivr.net/npm/mammoth@1.11.0/mammoth.browser.min.js', 'mammoth'],
  pdfjs: ['https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js', 'pdfjsLib'],
  pdfmake: ['https://cdn.jsdelivr.net/npm/pdfmake@0.2.18/build/pdfmake.min.js', 'pdfMake'],
  docx: ['https://cdn.jsdelivr.net/npm/docx@8.5.0/build/index.umd.js', 'docx']
};
function lib(k) {
  let [url, name] = LIB[k];
  if (window.PWA) url = url.split('/').pop();   // PWA 版用自己帶的元件，離線也能開
  if (window[name]) return Promise.resolve(window[name]);
  return new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = url;
    s.onload = () => window[name] ? ok(window[name]) : no(new Error('轉檔元件載入失敗'));
    s.onerror = () => { s.remove(); no(new Error('轉檔元件載入失敗，請檢查網路後再試')); };
    document.head.append(s);
  });
}
const CJK = /[\u3400-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]/;
const plain = r => (r || []).map(x => x.s).join('');
const tidy = runs => {
  const out = [];
  for (const r of runs) {
    if (!r.s) continue;
    const p = out[out.length - 1];
    if (p && !!p.b === !!r.b && !!p.i === !!r.i && !!p.sup === !!r.sup && !!p.sub === !!r.sub && !!p.u === !!r.u && !!p.x === !!r.x && p.href === r.href && p.q === r.q) p.s += r.s;
    else out.push({ ...r });
  }
  for (const r of out) r.s = r.s.replace(/[ \t\r\f\u00a0]+/g, ' ').replace(/ *\n */g, '\n');
  if (out[0]) out[0].s = out[0].s.trimStart();
  if (out.length) out[out.length - 1].s = out[out.length - 1].s.trimEnd();
  return out.filter(r => r.s);
};

/* ---------- 圖片：統一成 PNG/JPEG，匯出時才能放進 PDF 與 Word ---------- */
function loadImg(src) {
  return new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
}
async function normImg(src) {
  try {
    const i = await loadImg(src);
    let w = i.naturalWidth || 600, h = i.naturalHeight || 400;
    if (/^data:image\/(png|jpeg)/.test(src) && w <= 2000 && src.length < 2.5e6) return { t: 'img', src, w, h };
    const k = Math.min(1, 1600 / w), c = document.createElement('canvas');
    c.width = Math.round(w * k); c.height = Math.round(h * k);
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(i, 0, 0, c.width, c.height);
    return { t: 'img', src: squeeze(c), w: c.width, h: c.height };
  } catch { return null; }
}
function squeeze(c) {
  const p = c.toDataURL('image/png');
  return p.length < 5e5 ? p : c.toDataURL('image/jpeg', .9);
}

/* ---------- HTML（mammoth 的輸出）→ 模型。只取文字與屬性，不把原始標記放進頁面 ---------- */
const BLOCK = /^(P|H[1-6]|UL|OL|LI|TABLE|DIV|BLOCKQUOTE|PRE|HR|FIGURE|DL|DT|DD|SECTION)$/;
async function fromHtml(html) {
  const dom = new DOMParser().parseFromString(html, 'text/html');
  let lostImg = 0;
  const al = n => { for (let e = n; e && !/^(TD|TH|BODY)$/.test(e.tagName); e = e.parentElement) { const a = alignOf(e.tagName, `align=${e.getAttribute('align')} text-align:${e.style.textAlign}`.replace('align=null ', '')); if (a) return a === 'left' ? {} : { al: a }; } return {}; };
  async function inline(node, f, out) {
    for (const n of node.childNodes) {
      if (n.nodeType === 3) { out.push({ ...f, s: n.nodeValue.replace(/\s+/g, ' ') }); continue; }
      if (n.nodeType !== 1) continue;
      const T = n.tagName;
      if (T === 'BR') out.push({ ...f, s: '\n' });
      else if (T === 'IMG') {
        const im = await normImg(n.getAttribute('src') || '');
        if (im) out.push({ img: im }); else lostImg++;
      } else {
        const g = { ...f };
        if (T === 'STRONG' || T === 'B') g.b = 1;
        if (T === 'EM' || T === 'I') g.i = 1;
        if (T === 'SUP') g.sup = 1;
        if (T === 'U' || T === 'INS') g.u = 1;
        if (T === 'S' || T === 'DEL' || T === 'STRIKE') g.x = 1;
        if (T === 'SUB') g.sub = 1;
        const h = T === 'A' && n.getAttribute('href');
        if (h && /^(https?:|mailto:)/i.test(h)) g.href = h;
        if (T === 'A' && /^↑$/.test(n.textContent)) continue;
        await inline(n, g, out);
      }
    }
    return out;
  }
  // 段落中夾圖片時拆成「文字、圖片、文字」
  async function para(node, make, out) {
    let buf = [];
    const flush = () => { const r = tidy(buf); if (plain(r).trim()) out.push({ ...make, runs: r }); buf = []; };
    for (const r of await inline(node, {}, [])) if (r.img) { flush(); out.push(r.img); } else buf.push(r);
    flush();
  }
  async function walk(node, out, d) {
    let loose = null;
    const flush = async () => { if (loose) { await para(loose, { t: 'p' }, out); loose = null; } };
    for (const n of [...node.childNodes]) {
      const T = n.tagName;
      if (n.nodeType === 3 || (T && !BLOCK.test(T))) {
        if (n.nodeType === 3 && !n.nodeValue.trim() && !loose) continue;
        (loose ||= dom.createElement('p')).append(n.cloneNode(true)); continue;
      }
      if (!T) continue;
      await flush();
      if (/^H[1-6]$/.test(T)) await para(n, { t: 'h', l: +T[1], ...al(n), ...(n.className === 'title' ? { title: 1 } : {}) }, out);
      else if (T === 'P') await para(n, n.className === 'sub' ? { t: 'p', k: 'sub' } : { t: 'p', ...al(n) }, out);
      else if (T === 'UL' || T === 'OL') {
        let k = 0;
        for (const li of n.children) {
          k++;
          const own = dom.createElement('p'), rest = dom.createElement('div');
          for (const c of [...li.childNodes]) (c.nodeType === 1 && BLOCK.test(c.tagName) ? rest : own).append(c.cloneNode(true));
          const at = out.length;
          await para(own, { t: 'li', d, mk: T === 'OL' ? k + '.' : '•' }, out);
          const sub = []; await walk(rest, sub, d + 1);
          if (out.length === at && sub[0] && sub[0].t === 'p') Object.assign(sub[0], { t: 'li', d, mk: T === 'OL' ? k + '.' : '•' });
          out.push(...sub);
        }
      } else if (T === 'TABLE') {
        const rows = [];
        for (const tr of n.rows) {
          const row = [];
          for (const c of tr.cells) {
            const b = []; await walk(c, b, 0);
            row.push({ th: c.tagName === 'TH' ? 1 : 0, cs: c.colSpan || 1, rs: c.rowSpan || 1, blocks: b });
          }
          if (row.length) rows.push(row);
        }
        if (rows.length > 1 && !rows[0].some(c => c.th) && rows[0].every(c => c.blocks.every(b => b.runs && b.runs.every(r => r.b)))) rows[0].forEach(c => c.th = 1);
        if (rows.length) out.push({ t: 'table', rows });
      } else if (T === 'BLOCKQUOTE') { const b = []; await walk(n, b, 0); b.forEach(x => { if (x.t === 'p') x.t = 'q'; }); out.push(...b); }
      else if (T === 'HR') out.push({ t: 'hr' });
      else if (T === 'PRE') out.push({ t: 'code', s: n.textContent });
      else await walk(n, out, d);
    }
    await flush();
    return out;
  }
  const blocks = await walk(dom.body, [], 0);
  return { blocks, lostImg };
}

// 章節編號：1、2.3、10.1.2；「116 年度」「2024 年報」這類開頭不算
const SEC = /^(\d{1,2}(?:\.\d{1,2})*)(?:[.、]\s*|\s+)(?!\s*(?:年|月|日|學年|週|屆|級|%))/;
const NUM = /^(第\s*[一二三四五六七八九十\d]+\s*[章節篇部]|[壹貳參肆伍陸柒捌玖拾]+、|[一二三四五六七八九十]+、|[（(][一二三四五六七八九十]+[)）]|\d{1,2}(\.\d{1,2})*[.、]?\s+(?!年|月|日|學年|週|屆|級)|(abstract|introduction|references|conclusions?|acknowledge?ments?|appendix)\b)/i;
function promote(blocks) {           // 沒套用標題樣式的文件：用粗體與編號推測標題
  if (blocks.filter(b => b.t === 'h').length >= 2) return;
  for (const b of blocks) {
    if (b.t !== 'p') continue;
    const s = plain(b.runs);
    if (s.length > 70 || /[。；;,，:：]$/.test(s) || s.includes('\n')) continue;
    const bold = b.runs.every(r => r.b || !r.s.trim());
    if (!bold) continue;
    b.t = 'h';
    const m = SEC.exec(s);
    b.l = m ? m[1].split('.').length + 1 : /^[（(]/.test(s) ? 4 : NUM.test(s) ? 2 : 3;
    b.runs = b.runs.map(r => ({ ...r, b: 0 }));
  }
}

async function readDocx(buf) {
  const m = await lib('mammoth');
  const r = await m.convertToHtml({ arrayBuffer: buf }, {
    styleMap: ["p[style-name='Title'] => h1.title:fresh", "p[style-name='標題'] => h1.title:fresh", "p[style-name='Subtitle'] => p.sub:fresh",
      ...[1, 2, 3, 4, 5].map(i => `p[style-name='標題 ${i}'] => h${i}:fresh`)]
  });
  const { blocks, lostImg } = await fromHtml(r.value);
  promote(blocks);
  if (!blocks.length) throw new Error('這份 Word 檔沒有可讀取的內容');
  return { blocks, warn: lostImg ? `有 ${lostImg} 張圖是瀏覽器無法顯示的格式（例如 EMF/WMF），已略過。` : '' };
}

/* ---------- Markdown（Google 文件備援、.md、.txt） ---------- */
function mdInline(src) {
  // 先把 \* 這類跳脫字元換成私用字元，解析完再換回來
  const s = src.replace(/\\([!-\/:-@\[-`{-~])/g, (_, c) => String.fromCharCode(0xe100 + c.charCodeAt(0))), un = x => x.replace(/[\ue100-\ue17f]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xe100));
  const out = [], re = /\*\*\*([^*]+)\*\*\*|\*\*([^*]+?)\*\*|\*([^*\s][^*]*?)\*|\[((?:[^\[\]]|\[[^\]]*\])*)\]\(([^)\s]+)\)|`([^`]+)`|<(sup|sub)>(.*?)<\/\7>|(<br\s*\/?>)|<(u|ins)>(.*?)<\/\10>|~~(.+?)~~/gi;
  let at = 0, m;
  while ((m = re.exec(s))) {
    if (m.index > at) out.push({ s: un(s.slice(at, m.index)) });
    if (m[1]) out.push({ s: un(m[1]), b: 1, i: 1 });
    else if (m[2]) for (const r of mdInline(m[2])) out.push({ ...r, s: un(r.s), b: 1 });
    else if (m[3]) for (const r of mdInline(m[3])) out.push({ ...r, s: un(r.s), i: 1 });
    else if (m[5]) for (const r of mdInline(m[4])) out.push(/^(https?:|mailto:)/i.test(m[5]) ? { ...r, s: un(r.s), href: un(m[5]) } : { ...r, s: un(r.s) });
    else if (m[6]) out.push({ s: un(m[6]) });
    else if (m[7]) out.push({ s: un(m[8]), [m[7].toLowerCase()]: 1 });
    else if (m[9]) out.push({ s: '\n' });
    else if (m[10]) for (const r of mdInline(m[11])) out.push({ ...r, s: un(r.s), u: 1 });
    else if (m[12]) for (const r of mdInline(m[12])) out.push({ ...r, s: un(r.s), x: 1 });
    at = re.lastIndex;
  }
  if (at < s.length) out.push({ s: un(s.slice(at)) });
  return tidy(out);
}
// <p align="right">…</p>、<div align="center">…</div>、<center>、<h2 align="center">：可單行也可跨行
const alignOf = (tag, attr) => /^center$/i.test(tag) ? 'center' : (/(?:\balign\s*=\s*["']?|text-align\s*:\s*)(left|center|right)/i.exec(attr || '') || [])[1]?.toLowerCase();
function mdBox0(L, i) {
  const m = /^\s*<(p|div|center|h[1-6])\b([^<>]*)>/i.exec(L[i]); if (!m) return null;
  const re = new RegExp(`<(/?)${m[1]}\\b[^<>]*>`, 'gi'), body = []; let depth = 0;
  for (let j = i; j < L.length; j++) {
    re.lastIndex = 0; let x, end = -1, len = 0; while ((x = re.exec(L[j]))) { depth += x[1] ? -1 : 1; if (!depth) { end = x.index; len = x[0].length; break; } }
    const from = j === i ? m[0].length : 0; if (end < 0) { body.push(L[j].slice(from)); continue; }
    body.push(L[j].slice(from, end)); const rest = L[j].slice(end + len); if (rest.trim()) { L[j] = rest; j--; } return { inner: body.join('\n').trim(), tag: m[1].toLowerCase(), al: alignOf(m[1], m[2]), next: j };
  }
  return null;
}
function boxed(x, parse) {
  const bs = x.tag[0] === 'h' ? [{ t: 'h', l: +x.tag[1], runs: mdInline(x.inner.replace(/\n/g, ' ')).map(r => ({ ...r, b: 0 })) }].filter(b => plain(b.runs)) : parse(x.inner);
  if (x.al === 'center' || x.al === 'right') for (const b of bs) if (!b.al && /^(p|h|img)$/.test(b.t)) b.al = x.al; return bs;
}
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;      // ---、***、___ 分隔線
function readMd(text, asIs) {      // asIs：使用者自己寫的內容，不推測標題
  const L = text.replace(/\r/g, '').replace(/<!--[\s\S]*?-->/g, '').split('\n'), out = [];
  for (let i = 0; i < L.length; i++) {
    const s = L[i]; let m;
    if (!s.trim()) continue; if (RULE.test(s)) { out.push({ t: 'hr' }); continue; }
    if (/^```/.test(s)) { const b = []; while (++i < L.length && !/^```/.test(L[i])) b.push(L[i]); out.push({ t: 'code', s: b.join('\n') }); continue; }
    if ((m = /^(#{1,6})\s+(.*)/.exec(s))) { const r = mdInline(m[2]).map(x => ({ ...x, b: 0 })); if (plain(r)) out.push({ t: 'h', l: m[1].length, runs: r }); continue; }
    const bx = mdBox0(L, i); if (bx) { i = bx.next; out.push(...boxed(bx, t => readMd(t, 1).blocks)); continue; }
    if (/^\s*\|/.test(s)) {
      const rows = []; let als = null;
      for (; i < L.length && /^\s*\|/.test(L[i]); i++) {
        if (/^\s*\|(\s*:?-+:?\s*\|)+\s*$/.test(L[i])) { als ||= L[i].trim().replace(/^\||\|$/g, '').split('|').map(c => (c = c.trim(), /^:.*:$/.test(c) ? 'center' : /:$/.test(c) ? 'right' : '')); continue; }
        rows.push(L[i].trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(c => {
          const r = mdInline(c.replace(/<br\s*\/?>/g, '\n').trim());
          return { th: rows.length ? 0 : 1, cs: 1, rs: 1, blocks: r.length ? [{ t: 'p', runs: r }] : [] };
        }));
      }
      i--; if (als) for (const r of rows) r.forEach((c, k) => { if (als[k]) c.al = als[k]; });
      if (rows.length) out.push({ t: 'table', rows }); continue;
    }
    if ((m = /^(\s*)([-*+]|\d+[.)])\s+(.*)/.exec(s))) { const hh = /^(#{1,6})\s+(.*)/.exec(m[3]); if (hh) { L[i--] = hh[0]; continue; } const r = mdInline(m[3]); if (r.length) out.push({ t: 'li', d: Math.min(4, Math.floor(m[1].length / 2)), mk: /\d/.test(m[2]) ? m[2] : '•', runs: r }); continue; }
    if ((m = /^>\s?(.*)/.exec(s))) { const r = mdInline(m[1]); if (r.length) out.push({ t: 'q', runs: r }); continue; }
    const b = [s];
    while (i + 1 < L.length && L[i + 1].trim() && !RULE.test(L[i + 1]) && !/^(=+|--+)\s*$/.test(L[i + 1]) && !/^(\s*([-*+]|\d+[.)])\s|#{1,6}\s|\s*\||>|```|\s*<(p|div|center|h[1-6])\b)/i.test(L[i + 1])) b.push(L[++i]);
    const r = mdInline(b.reduce((a, x) => a + (/ {2}$/.test(a) ? '\n' : CJK.test(a.slice(-1)) ? '' : ' ') + x.trimStart()));
    const ul = /^(=+|--+)\s*$/.exec(L[i + 1] || '');      // 文字下一行緊接 === 或 ---：標準 Markdown 的標題寫法
    if (ul && plain(r).trim()) { i++; out.push({ t: 'h', l: ul[1][0] === '=' ? 1 : 2, runs: r.map(x => ({ ...x, b: 0 })) }); continue; }
    if (plain(r).trim()) out.push({ t: 'p', runs: r });
  }
  if (!asIs) promote(out);
  return { blocks: out, warn: '' };
}
/* 使用者輸入的 Markdown：也接受沒有外框直線的表格，以及從 Excel、Google 試算表貼上的表格 */
function userMd(text) {
  const L = text.replace(/\r/g, '').split('\n'), sep = s => /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(s) && s.includes('|'), out = [], wrap = s => '| ' + s.trim().replace(/^\||(?<!\\)\|$/g, '').trim() + ' |';
  for (let i = 0; i < L.length; i++) {
    if (L[i].includes('\t') && !L[i].includes('|')) {      // 試算表貼上：以 Tab 分欄
      const rows = []; while (i < L.length && L[i].includes('\t')) rows.push(L[i++].split('\t').map(c => c.trim().replace(/\|/g, '\\|'))); i--;
      const n = Math.max(...rows.map(r => r.length)), row = r => '| ' + Array.from({ length: n }, (_, k) => r[k] || ' ').join(' | ') + ' |'; out.push('', row(rows[0]), '|' + ' --- |'.repeat(n), ...rows.slice(1).map(row), '');
    } else if (L[i].includes('|') && sep(L[i + 1] || '')) { out.push('', wrap(L[i]), wrap(L[i + 1])); i += 2; while (i < L.length && L[i].includes('|')) out.push(wrap(L[i++])); i--; out.push(''); }
    else out.push(L[i]);
  }
  const { blocks } = readMd(out.join('\n'), 1);
  for (const b of blocks) if (b.rows) { const n = Math.max(...b.rows.map(r => r.length)); b.rows.forEach((r, i) => { while (r.length < n) r.push({ th: i ? 0 : 1, cs: 1, rs: 1, blocks: [] }); }); }
  return blocks;
}

/* ---------- PDF：把定位文字還原成段落、標題、圖表 ---------- */
let cmaps;
async function openPdf(buf) {
  const P = await lib('pdfjs');
  P.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.js', document.baseURI).href;
  class CMaps {
    async fetch({ name }) {
      cmaps ||= fetch('cmaps.json').then(r => r.json());
      const b = (await cmaps)[name];
      if (!b) throw new Error('cmap ' + name);
      return { cMapData: Uint8Array.from(atob(b), c => c.charCodeAt(0)), compressionType: P.CMapCompressionType.BINARY };
    }
  }
  try {
    return await P.getDocument({ data: buf.slice(0), isEvalSupported: false, useWorkerFetch: false, CMapReaderFactory: CMaps, cMapUrl: 'x/', cMapPacked: true }).promise;
  } catch (e) {
    throw new Error(e.name === 'PasswordException' ? '這份 PDF 有密碼保護，請先解除密碼再載入' : '這份 PDF 無法開啟，檔案可能損毀');
  }
}
async function pageCanvas(pdf, n, scale) {
  const page = await pdf.getPage(n), vp = page.getViewport({ scale }), c = document.createElement('canvas');
  c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
  await page.render({ canvasContext: c.getContext('2d'), viewport: vp, background: '#fff' }).promise;
  return c;
}
const mode = (a, q = 1) => { const m = {}; let best = null; for (const [v, w] of a) { const k = Math.round(v / q) * q; m[k] = (m[k] || 0) + w; if (best === null || m[k] > m[best]) best = k; } return +best; };

async function pageLines(P, page) {
  const vp = page.getViewport({ scale: 1 }), tc = await page.getTextContent(), ops = await page.getOperatorList();
  const fonts = {}, its = [];
  for (const it of tc.items) {
    if (!it.str || !it.str.trim()) continue;
    const m = P.Util.transform(vp.transform, it.transform), size = Math.hypot(m[2], m[3]);
    if (Math.abs(m[1]) > Math.abs(m[0]) * .2 || size < 2) continue;
    if (!(it.fontName in fonts)) { let nm = ''; try { nm = page.commonObjs.get(it.fontName).name || ''; } catch { } fonts[it.fontName] = nm; }
    const nm = fonts[it.fontName];
    its.push({ s: it.str, x: m[4], y: m[5], w: it.width, size, b: /bold|black|heavy|semibold|CMBX|\.B$|-Bd|Medi$/i.test(nm) ? 1 : 0, i: /ital|obli|CMTI|CMMI|\.I$/i.test(nm) ? 1 : 0 });
  }
  // 同一基線的字組成片段，遇到大空隙就斷開
  its.sort((a, b) => a.y - b.y || a.x - b.x);
  const rows = [];
  for (const it of [...its].sort((a, b) => b.size - a.size)) {
    const r = rows.find(r => Math.abs(r.y - it.y) < Math.max(r.size, it.size) * (it.size < r.size * .8 ? .62 : .45));
    if (r) r.its.push(it); else rows.push({ y: it.y, size: it.size, its: [it] });
  }
  const segs = [];
  for (const r of rows) {
    r.its.sort((a, b) => a.x - b.x);
    let cur = null;
    for (const it of r.its) {
      if (cur && it.x - cur.x1 < Math.max(cur.size, it.size) * 1.5) { cur.its.push(it); cur.x1 = Math.max(cur.x1, it.x + it.w); cur.size = Math.max(cur.size, it.size); }
      else segs.push(cur = { x0: it.x, x1: it.x + it.w, y: r.y, size: it.size, its: [it] });
    }
  }
  // 點陣圖的位置
  const imgs = [], st = []; let M = vp.transform.slice(); const O = P.OPS;
  ops.fnArray.forEach((f, k) => {
    const a = ops.argsArray[k];
    if (f === O.save) st.push(M.slice());
    else if (f === O.restore) M = st.pop() || M;
    else if (f === O.transform) M = P.Util.transform(M, a);
    else if (f === O.paintFormXObjectBegin) { st.push(M.slice()); if (a[0]) M = P.Util.transform(M, a[0]); }
    else if (f === O.paintFormXObjectEnd) M = st.pop() || M;
    else if (f === O.paintImageXObject || f === O.paintInlineImageXObject) {
      const xs = [M[4], M[4] + M[0], M[4] + M[2], M[4] + M[0] + M[2]], ys = [M[5], M[5] + M[1], M[5] + M[3], M[5] + M[1] + M[3]];
      const g = { x0: Math.max(0, Math.min(...xs)), x1: Math.min(vp.width, Math.max(...xs)), y0: Math.max(0, Math.min(...ys)), y1: Math.min(vp.height, Math.max(...ys)) };
      if (g.x1 - g.x0 > 60 && g.y1 - g.y0 > 40) imgs.push(g);
    }
  });
  return { W: vp.width, H: vp.height, segs, imgs };
}
function flowLines(pg) {             // 判斷單欄或雙欄，排出閱讀順序
  const mid = pg.W / 2, S = pg.segs;
  const L = S.filter(s => s.x1 < mid + 6), R = S.filter(s => s.x0 > mid - 6), X = S.filter(s => s.x1 >= mid + 6 && s.x0 <= mid - 6);
  const len = a => a.reduce((n, s) => n + s.x1 - s.x0, 0);
  const two = L.length > 7 && R.length > 7 && len(L) > pg.W * 2 && len(R) > pg.W * 2 && len(X) < (len(L) + len(R)) * .7;
  const merge = (a, col) => {
    const out = [];
    for (const s of [...a].sort((p, q) => p.y - q.y || p.x0 - q.x0)) {
      const p = out[out.length - 1];
      if (p && Math.abs(p.y - s.y) < 2) { p.parts.push(s); p.x1 = Math.max(p.x1, s.x1); p.size = Math.max(p.size, s.size); }
      else out.push({ x0: s.x0, x1: s.x1, y: s.y, size: s.size, parts: [s], col });
    }
    return out;
  };
  if (!two) return merge(S, 0);
  const out = [], bands = merge(X, 0);
  let top = -1;
  for (const b of [...bands, { y: 1e9 }]) {
    out.push(...merge(L.filter(s => s.y > top && s.y <= b.y), 1), ...merge(R.filter(s => s.y > top && s.y <= b.y), 2));
    if (b.parts) out.push(b);
    top = b.y;
  }
  return out;
}
function lineRuns(l) {
  const runs = []; let last = null;
  const w = {}; for (const p of l.parts) for (const it of p.its) w[it.size.toFixed(1)] = (w[it.size.toFixed(1)] || 0) + it.s.length;
  l.size = +Object.entries(w).sort((a, b) => b[1] - a[1])[0][0];
  for (const p of l.parts) for (const it of p.its) {
    let s = it.s;
    if (last && !/\s$/.test(last.s) && !/^\s/.test(s)) {
      const gap = it.x - (last.x + last.w);
      if (gap > l.size * .14 && !(CJK.test(last.s.slice(-1)) && CJK.test(s[0]) && gap < l.size)) s = ' ' + s;
    }
    const small = it.size < l.size * .82;
    runs.push({ s, b: it.b, i: it.i, sup: small && it.y < l.y - l.size * .15 ? 1 : 0, sub: small && it.y > l.y + l.size * .08 ? 1 : 0 });
    last = it;
  }
  l.runs = runs; l.text = plain(runs).replace(/\s+/g, ' ').trim();
  l.bold = runs.every(r => r.b || !r.s.trim());
}

async function readPdf(buf, tick) {
  const pdf = await openPdf(buf), P = window.pdfjsLib, pages = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    tick(`讀取第 ${n} / ${pdf.numPages} 頁`, n / pdf.numPages * .7);
    const pg = await pageLines(P, await pdf.getPage(n));
    pg.n = n; pg.lines = flowLines(pg); pg.lines.forEach(lineRuns); pages.push(pg);
  }
  const all = pages.flatMap(p => p.lines);
  const chars = all.reduce((n, l) => n + l.text.length, 0);
  const out = [];
  if (chars < pdf.numPages * 20) {   // 掃描檔：沒有文字層，直接放頁面影像
    for (const pg of pages) {
      tick(`轉出第 ${pg.n} 頁影像`, .7 + .3 * pg.n / pages.length);
      const c = await pageCanvas(pdf, pg.n, 1.6);
      out.push({ t: 'page', n: pg.n }, { t: 'img', src: c.toDataURL('image/jpeg', .82), w: c.width, h: c.height });
    }
    return { blocks: out, pdf, warn: '', scan: 1 };
  }
  // 頁首、頁尾：靠近上下緣且跨頁重複，或只有頁碼
  const key = s => s.replace(/\d+/g, '#').replace(/\s+/g, ''), seen = {};
  const edge = (l, p) => l.y < p.H * .085 || l.y > p.H * .925;
  for (const p of pages) for (const k of new Set(p.lines.filter(l => edge(l, p)).map(l => key(l.text)))) seen[k] = (seen[k] || 0) + 1;
  for (const p of pages) p.lines = p.lines.filter(l => l.text && !(edge(l, p) && (/^[-–—\s\d/|ivx]+$/i.test(l.text) || (pages.length > 1 && seen[key(l.text)] >= Math.min(3, pages.length)))));
  const body = mode(pages.flatMap(p => p.lines).map(l => [l.size, l.text.length]), .5) || 10;
  const dys = []; for (const p of pages) p.lines.forEach((l, i) => { const q = p.lines[i - 1]; if (q && q.col === l.col && l.y > q.y && l.y - q.y < body * 3) dys.push([l.y - q.y, 1]); });
  const lead = mode(dys, .5) || body * 1.3;
  const capRe = /^(fig(ure)?\.?|圖|scheme)\s*[\dA-Z一二三四五六七八九十]/i;
  let para = null;
  const flush = () => {
    if (!para) return;
    const r = tidy(para.runs); let s = plain(r); const p = para; para = null;
    if (!s.trim()) return;
    if (p.head) {
      const m = SEC.exec(s);
      out.push({ t: 'h', l: m ? m[1].split('.').length + 1 : 0, sz: p.size, runs: r.map(x => ({ ...x, b: 0 })), pn: p.pn });
      return;
    }
    const m = /^([•●○▪■◦‣·∙\uf0b7\uf0a7]|[-–](?=\s))\s*/.exec(s);
    if (m) { r[0].s = r[0].s.trimStart().slice(m[0].length); out.push({ t: 'li', d: 0, mk: '•', runs: tidy(r) }); }
    else out.push({ t: 'p', runs: r });
  };
  for (const pg of pages) {
    tick(`整理第 ${pg.n} / ${pages.length} 頁`, .7 + .3 * pg.n / pages.length);
    let canvas = null; const S = 2.2;
    const crop = async g => {
      canvas ||= await pageCanvas(pdf, pg.n, S);
      const x = Math.max(0, g.x0 - 4), y = Math.max(0, g.y0 - 3), w = Math.min(pg.W, g.x1 + 4) - x, h = Math.min(pg.H, g.y1 + 3) - y;
      const c = document.createElement('canvas'); c.width = w * S; c.height = h * S;
      c.getContext('2d').drawImage(canvas, x * S, y * S, w * S, h * S, 0, 0, c.width, c.height);
      return { t: 'img', src: squeeze(c), w: Math.round(w * 1.5), h: Math.round(h * 1.5) };
    };
    const ls = pg.lines, cols = {};
    for (const c of [0, 1, 2]) { const a = ls.filter(l => l.col === c && l.text.length > 15); cols[c] = a.length ? { x0: mode(a.map(l => [l.x0, 1]), 2), x1: a.map(l => l.x1).sort((p, q) => p - q)[Math.floor(a.length * .85)] } : { x0: pg.W * .1, x1: pg.W * .9 }; }
    // 表格：連續多行都有大空隙 → 整塊截圖，保留原樣
    const big = l => l.parts.length >= 3 || (l.parts.length === 2 && plain(l.parts[0].its).trim().length > 4);
    const cut = [];
    for (let i = 0; i < ls.length; i++) {
      if (!big(ls[i])) continue;
      let j = i, n = 1, k = i;
      while (++k < ls.length && k - j <= 3 && ls[k].col === ls[i].col && ls[k].y > ls[k - 1].y && !capRe.test(ls[k].text) && ls[k].y - ls[j].y < lead * 5) if (big(ls[k])) { j = k; n++; }
      if (n >= 3 && ls.slice(i, j + 1).filter(l => /\.{4,}/.test(l.text)).length < n / 2) {
        while (j + 1 < ls.length && ls[j + 1].col === ls[i].col && ls[j + 1].size < body * .97 && ls[j + 1].y - ls[j].y < lead * 1.1 && ls[j + 1].y > ls[j].y && ls[j + 1].x1 - ls[j + 1].x0 < (cols[ls[i].col].x1 - cols[ls[i].col].x0) * .5) j++;
        const g = ls.slice(i, j + 1);
        cut.push({ a: i, b: j, x0: Math.min(...g.map(l => l.x0)), x1: Math.max(...g.map(l => l.x1)), y0: ls[i].y - ls[i].size, y1: ls[j].y + ls[j].size * .35 });
        i = j;
      }
    }
    // 圖：從圖說往上找到內文為止的區域
    ls.forEach((l, i) => {
      if (!capRe.test(l.text) || (i && !/[.。:：)]$/.test(ls[i - 1].text) && ls[i - 1].col === l.col && l.y - ls[i - 1].y < lead * 1.15 && ls[i - 1].size === l.size)) return;
      const c = cols[l.col], cw = c.x1 - c.x0; let a = i;
      while (a > 0 && ls[a - 1].col === l.col && ls[a - 1].y < l.y && !cut.some(t => a - 1 >= t.a && a - 1 <= t.b) && (ls[a - 1].size < body * .88 || ls[a - 1].x1 - ls[a - 1].x0 < cw * .45) && !/^(table|表|\d+(\.\d+)*\.?\s+[A-Z])/i.test(ls[a - 1].text)) a--;
      const prev = ls.slice(0, a).filter(q => (q.col === l.col || !q.col || !l.col) && q.y < l.y).reduce((m, q) => Math.max(m, q.y + q.size * .35), 0);
      const hit = pg.imgs.filter(g => g.y1 < l.y + 4 && g.y0 > prev - 8 && g.x1 > c.x0 - 10 && g.x0 < c.x1 + 10);
      const y0 = hit.length ? Math.min(...hit.map(g => g.y0)) : prev || pg.H * .06, y1 = l.y - l.size * 1.05;
      if (y1 - y0 < 45 || (!hit.length && !prev && a === i)) return;
      cut.push({ a, b: i - 1, at: a, x0: Math.min(c.x0, ...ls.slice(a, i).map(q => q.x0), ...hit.map(g => g.x0)), x1: Math.max(c.x1, ...ls.slice(a, i).map(q => q.x1), ...hit.map(g => g.x1)), y0, y1 });
      hit.forEach(g => g.used = 1);
    });
    for (const g of pg.imgs) {       // 沒有圖說的圖
      if (g.used || cut.some(t => g.y0 < t.y1 && g.y1 > t.y0 && g.x0 < t.x1 && g.x1 > t.x0)) continue;
      if ((g.x1 - g.x0) * (g.y1 - g.y0) > pg.W * pg.H * .8 && ls.length > 3) continue;   // 整頁底圖
      let at = ls.findIndex(l => l.y > g.y1 - 4 && l.x0 < g.x1 && l.x1 > g.x0); if (at < 0) at = ls.length;
      cut.push({ a: at, b: at - 1, ...g });
    }
    out.push({ t: 'page', n: pg.n });
    let prev = null;
    for (let i = 0; i <= ls.length; i++) {
      const here = cut.filter(c => c.a === i && !c.done);
      if (here.length) { flush(); for (const c of here) { c.done = 1; out.push(await crop(c)); } prev = null; }
      const skip = cut.find(c => i >= c.a && i <= c.b); if (skip) { i = skip.b; continue; }
      const l = ls[i]; if (!l) break;
      const c = cols[l.col], numbered = SEC.test(l.text) || /^([IVX]+\.|[A-H]\.)\s+\S/.test(l.text);
      const head = l.text.length < 200 && /\p{L}{2}/u.test(l.text) && !capRe.test(l.text) && !/^table\s*\d/i.test(l.text) &&
        (l.size > body * 1.13 || (l.bold && l.size > body * .94 && l.text.length < 110 && !/[.;,]$/.test(l.text) && (numbered || l.x1 < c.x1 - body * 2)) || /^(abstract|references|bibliography|acknowledg(e)?ments?|摘要|參考文獻)$/i.test(l.text));
      const p = para, dy = prev ? l.y - prev.y : 0;
      let brk = !p || p.head !== head || Math.abs(p.size - l.size) > body * .12;
      if (!brk && prev && prev.col === l.col) {
        const full = prev.x1 > c.x1 - body * 2.2, end = /[.。!?！？:：」”"]$/.test(prev.text);
        brk = head ? dy > l.size * 1.9 || numbered || (Math.abs(l.x0 - prev.x0) < 3 && pg.W * .85 - prev.x1 > l.size * 5 && /[：:]/.test(l.text)) : dy > lead * 1.45 || dy < 0 || (l.x0 > c.x0 + body * .7 && prev.x0 < c.x0 + body * .5 && (end || !full)) || (!full && end) ||
          /^([•●○▪■◦‣·∙\uf0b7\uf0a7]|[-–]\s|\[\d+\]|\(\d+\)\s)/.test(l.text) || (capRe.test(l.text) && end);
      } else if (!brk) {             // 跨欄、跨頁：句子沒結束才接續
        const near = prev && dy > 0 && dy < l.size * 1.9 && (!prev.col || !l.col);
        brk = head ? !near : /[.。!?！？:：]$/.test(p.runs.length ? plain(p.runs).trimEnd() : '') || !(/^[a-z(,;]/.test(l.text) || CJK.test(l.text[0]) || /[a-z,\-]$/.test(plain(p.runs).trimEnd()));
      }
      if (brk) { flush(); para = { runs: l.runs.map(r => ({ ...r })), head, size: l.size, pn: pg.n }; }
      else {
        const lr = para.runs[para.runs.length - 1], a = plain(para.runs).trimEnd(), n = l.runs.map(r => ({ ...r }));
        if (/[a-z]-$/.test(a) && /^[a-z]/.test(l.text)) lr.s = lr.s.trimEnd().slice(0, -1);
        else if (!(CJK.test(a.slice(-1)) && CJK.test(l.text[0]))) lr.s += ' ';
        para.runs.push(...n); para.size = Math.max(para.size, l.size);
      }
      prev = l;
    }
    // 頁尾不強制斷段，讓跨頁句子接續
  }
  flush();
  // 標題層級：有編號看編號，沒編號看字級；第一頁最大的字當文件標題
  const hs = out.filter(b => b.t === 'h');
  const score = h => h.sz * Math.min(70, plain(h.runs).length + 15), top = hs.filter(h => h.pn === 1 && h.sz > body * 1.2 && !NUM.test(plain(h.runs))).sort((a, b) => score(b) - score(a))[0];
  if (top) { top.l = 1; top.title = 1; }
  const sizes = [...new Set(hs.filter(h => !h.title).map(h => Math.round(h.sz)))].sort((a, b) => b - a);
  for (const h of hs) { if (!h.l) h.l = Math.min(4, 2 + sizes.indexOf(Math.round(h.sz))); delete h.sz; delete h.pn; }
  return { blocks: out, pdf, warn: '' };
}
