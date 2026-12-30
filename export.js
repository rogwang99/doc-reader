/* 匯出：區塊模型 → PDF / Word / HTML / Markdown。lang：both 上下對照、lr 左右對照、zh 只有譯文、src 只有原文 */
// PDF 字型沒有的符號換成外觀相近的字；過長的網址或帳號切成可換行的小段
const SUBST = { '∗': '*', '⋆': '*', '‐': '-', '‑': '-', 'ﬁ': 'fi', 'ﬂ': 'fl', 'ﬀ': 'ff', 'ﬃ': 'ffi', 'ﬄ': 'ffl', '∼': '~', '˜': '~', '∣': '|', '⟨': '〈', '⟩': '〉', '\u00ad': '', '\u200b': '' };
const pdfText = (s, max) => s.replace(/[∗⋆‐‑ﬁﬂﬀﬃﬄ∼˜∣⟨⟩\u00ad\u200b]/g, c => SUBST[c]).replace(/[!-~]+/g, w => w.length > max ? w.match(new RegExp(`.{1,${max}}`, 'g')).join(' ') : w);
const flat = runs => tidy(runs.map(({ q, ...r }) => r));       // 匯出時不需要句子編號
const layers = (b, lang) => layers0(b, lang).map(([r, s]) => [flat(r), s]);
const layers0 = (b, lang) => !b.tr ? [[b.runs, 0]] : lang === 'zh' ? [[b.tr, 0]] : lang === 'src' ? [[b.runs, 0]] : layers.zh ? [[b.runs, 0], [b.tr, 1]] : [[b.tr, 0], [b.runs, 1]];
const gridW = rows => Math.max(...rows.map(r => r.reduce((n, c) => n + c.cs, 0)));

let fontP;
function fonts(tick) {
  return fontP ||= (async () => {
    const out = {}; let got = 0;
    await Promise.all(['r', 'b'].map(async k => {
      const parts = [];
      for (const u of window.PWA ? [1, 2].map(i => `noto-tc-${k}.${i}.bin`) : [`noto-tc-${k}.ttf`]) {      // PWA 版把字型切成兩半，方便用網頁上傳
        const res = await fetch(u);
        if (!res.ok) throw new Error('中文字型載入失敗，請再試一次');
        const rd = res.body.getReader();
        for (; ;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; tick(`載入中文字型 ${(got / 1e6).toFixed(1)} MB`, Math.min(.5, got / 13.7e6 * .5)); }
      }
      out[k + '.ttf'] = await new Promise(ok => { const f = new FileReader(); f.onload = () => ok(f.result.split(',')[1]); f.readAsDataURL(new Blob(parts)); });
    }));
    return out;
  })().catch(e => { fontP = null; throw e; });
}
async function toPdf(doc, lang, tick) {
  const [pm, vfs] = await Promise.all([lib('pdfmake'), fonts(tick)]);
  tick('排版中，長文件約需半分鐘', .6);
  await new Promise(r => setTimeout(r, 60));
  const W = 483, col = { teal: '#0b4f6c', soft: '#555249' };
  const txt = (runs, o) => ({ text: runs.map(r => ({ text: pdfText(r.s, o.cell ? 30 : o.half ? 40 : 70), bold: r.b ? true : undefined, sup: r.sup ? true : undefined, sub: r.sub ? true : undefined, decoration: r.u ? 'underline' : r.x ? 'lineThrough' : undefined, link: r.href, color: r.href ? col.teal : undefined })), ...o });
  const bi = (b, lang, o, small) => {
    const L = layers(b, lang);
    if (lang === 'lr' && L.length > 1 && !o.cell) return { columns: L.map(([r]) => ({ width: 232, ...txt(r, { half: 1 }) })), columnGap: 18, ...o };
    return L.length === 1 ? txt(L[0][0], o) : { stack: L.map(([r, s]) => txt(r, s ? { fontSize: small, color: col.soft, bold: false, margin: [0, 2, 0, 0] } : {})), ...o };
  };
  const conv = (bs, w, cell) => {
    const out = [], f = cell || 10.5;
    for (const b of bs) {
      if (b.t === 'h') out.push(bi(b, lang, { ...(b.al ? { alignment: b.al } : {}), ...(b.title ? { fontSize: lang === 'lr' ? 15 : 19, bold: true, margin: [0, 0, 0, 10], lineHeight: 1.15 } : { fontSize: [0, 16, 15, 13, 11.5, 11, 11][b.l] || 11, bold: true, color: col.teal, margin: cell ? [0, 0, 0, 2] : [0, 12, 0, 6], cell, headlineLevel: b.l }) }, b.title ? 12 : 10));
      else if (b.t === 'p') out.push(bi(b, lang, { margin: [0, 0, 0, cell ? 2 : 8], cell, ...(b.al ? { alignment: b.al } : {}), ...(b.k === 'sub' ? { color: col.soft } : {}) }, f - 1.2));
      else if (b.t === 'q') out.push(bi(b, lang, { margin: [18, 0, 0, 8] }, f - 1.2));
      else if (b.t === 'li') out.push({ columns: [{ width: 18, text: b.mk, color: col.teal }, { width: '*', ...bi(b, lang, { cell }, f - 1.2) }], margin: [cell ? 0 : b.d * 14, 0, 0, 4] });
      else if (b.t === 'hr') out.push({ canvas: [{ type: 'line', x1: 0, y1: 0, x2: w, y2: 0, lineWidth: 1, lineColor: '#b9b19d' }], margin: [0, 8, 0, 14] });
      else if (b.t === 'code') out.push({ text: b.s, fontSize: 8.5, preserveLeadingSpaces: true, margin: [8, 0, 0, 8] });
      else if (b.t === 'img') { const k = Math.min(w / b.w, 640 / b.h, .75); out.push({ image: b.src, width: b.w * k, margin: [0, 4, 0, 8], alignment: b.al || (cell ? 'left' : 'center') }); }
      else if (b.t === 'table') {
        const n = gridW(b.rows), size = n > 9 ? 6 : n > 6 ? 7 : n > 4 ? 8 : 9, cw = Math.max(16, w / n - 9), g = b.rows.map(() => Array(n));
        b.rows.forEach((r, i) => { let j = 0; for (const c of r) { while (j < n && g[i][j]) j++; if (j >= n) break; const cs = Math.min(c.cs, n - j), rs = Math.min(c.rs, b.rows.length - i);
          for (let y = 0; y < rs; y++) for (let x = 0; x < cs; x++) g[i + y][j + x] = {};
          g[i][j] = { stack: conv(c.blocks, cw * cs, size), colSpan: cs, rowSpan: rs, fontSize: size, ...(c.al ? { alignment: c.al } : {}), ...(c.th ? { bold: true, fillColor: '#e7f0f2' } : {}) }; } });
        // 欄寬依內容多寡分配
        const wt = Array(n).fill(4); b.rows.forEach(r => { let j = 0; for (const c of r) { const len = Math.min(120, c.blocks.reduce((m, x) => m + (x.runs ? plain(x.runs).length : 20), 0)); if (c.cs === 1 && j < n) wt[j] = Math.max(wt[j], Math.sqrt(len) * 2); j += c.cs; } });
        const sum = wt.reduce((a, x) => a + x, 0), room = w - n * 9;
        out.push({ table: { widths: wt.map(x => Math.max(14, room * x / sum)), body: g.map(r => Array.from(r, c => c || {})) }, layout: { hLineWidth: () => .5, vLineWidth: () => .5, hLineColor: () => '#b9b19d', vLineColor: () => '#b9b19d' }, margin: [0, 4, 0, 10] });
      }
    }
    return out;
  };
  const dd = {
    pageSize: 'A4', pageMargins: [56, 56, 56, 56], info: { title: doc.title },
    defaultStyle: { font: 'Noto', fontSize: 10.5, lineHeight: 1.35 },
    content: conv(doc.blocks, W),
    footer: (a, n) => ({ text: `${a} / ${n}`, alignment: 'center', fontSize: 8.5, color: '#777', margin: [0, 18, 0, 0] }),
    pageBreakBefore: (cur, next) => !!cur.headlineLevel && next.length === 0 && cur.startPosition.top > 700
  };
  const F = { Noto: { normal: 'r.ttf', bold: 'b.ttf', italics: 'r.ttf', bolditalics: 'b.ttf' } };
  return new Promise((ok, no) => { try { pm.createPdf(dd, null, F, vfs).getBlob(ok); } catch (e) { no(e); } });
}

async function toDocx(doc, lang) {
  const D = await lib('docx'), W = 9026;
  const run = (r, o) => { const t = r.s.split('\n').map((s, i) => new D.TextRun({ text: s, break: i ? 1 : undefined, bold: !!r.b || undefined, italics: !!r.i || undefined, superScript: !!r.sup || undefined, subScript: !!r.sub || undefined, underline: r.u ? {} : undefined, strike: !!r.x || undefined, ...(r.href ? { style: 'Hyperlink' } : {}), ...o })); return r.href ? [new D.ExternalHyperlink({ link: r.href, children: t })] : t; };
  const conv = (bs, w, cell) => {
    const out = [], H = [0, D.HeadingLevel.HEADING_1, D.HeadingLevel.HEADING_1, D.HeadingLevel.HEADING_2, D.HeadingLevel.HEADING_3, D.HeadingLevel.HEADING_4, D.HeadingLevel.HEADING_4];
    for (const b of bs) {
      if (b.runs) { const L = layers(b, lang), two = lang === 'lr' && L.length > 1 && !cell, cells = []; L.forEach(([r, s], i) => {
        if (two) s = 0;
        const o = s ? { color: '555249', size: b.t === 'h' ? 22 : cell ? 17 : 19, bold: b.t === 'h' ? false : undefined } : cell ? { size: 19 } : {};
        const kids = r.flatMap(x => run(x, o.bold === undefined ? { ...o, bold: !!x.b || undefined } : o));
        const p = { children: kids, spacing: { after: cell ? 40 : 140, line: cell ? 270 : 320, lineRule: 'auto' }, ...(b.al ? { alignment: b.al } : {}) };
        if (b.t === 'h' && (!i || two)) { if (b.title) p.heading = D.HeadingLevel.TITLE; else p.heading = H[b.l]; }
        if (b.t === 'li') { p.indent = { left: 360 * (b.d + 1), hanging: i && !two ? 0 : 360 }; if (!i || two) p.children = [new D.TextRun({ text: b.mk + '\t' }), ...kids]; p.tabStops = [{ type: D.TabStopType.LEFT, position: 360 * (b.d + 1) }]; }
        if (b.t === 'q') p.indent = { left: 480 };
        (two ? cells : out).push(new D.Paragraph(p));
      });
      if (two) { const no = { style: D.BorderStyle.NONE, size: 0, color: 'FFFFFF' }, half = Math.floor(w / 2); out.push(new D.Table({ width: { size: w, type: D.WidthType.DXA }, columnWidths: [half, half], borders: { top: no, bottom: no, left: no, right: no, insideHorizontal: no, insideVertical: no }, rows: [new D.TableRow({ children: cells.map(c => new D.TableCell({ width: { size: half, type: D.WidthType.DXA }, margins: { left: 100, right: 100 }, children: [c] })) })] })); } }
      else if (b.t === 'hr') out.push(new D.Paragraph({ children: [], border: { bottom: { style: D.BorderStyle.SINGLE, size: 8, space: 1, color: 'B9B19D' } }, spacing: { after: 240 } }));
      else if (b.t === 'code') out.push(new D.Paragraph({ children: b.s.split('\n').map((s, i) => new D.TextRun({ text: s, break: i ? 1 : undefined, font: 'Consolas', size: 18 })) }));
      else if (b.t === 'img') { const k = Math.min(w / 15 / b.w, 820 / b.h, 1); out.push(new D.Paragraph({ alignment: b.al || (cell ? undefined : D.AlignmentType.CENTER), children: [new D.ImageRun({ data: Uint8Array.from(atob(b.src.split(',')[1]), c => c.charCodeAt(0)), transformation: { width: Math.round(b.w * k), height: Math.round(b.h * k) } })] })); }
      else if (b.t === 'table') {
        const n = gridW(b.rows), cw = Math.floor(w / n);
        out.push(new D.Table({ width: { size: w, type: D.WidthType.DXA }, columnWidths: Array(n).fill(cw), rows: b.rows.map(r => new D.TableRow({ children: r.map(c => { const k = conv(c.al ? c.blocks.map(b => ({ al: c.al, ...b })) : c.blocks, cw * c.cs - 200, 1); return new D.TableCell({ columnSpan: c.cs, rowSpan: c.rs, width: { size: cw * c.cs, type: D.WidthType.DXA }, margins: { left: 90, right: 90, top: 50, bottom: 50 }, shading: c.th ? { fill: 'E7F0F2' } : undefined, children: k.length && !(k[k.length - 1] instanceof D.Table) ? k : [...k, new D.Paragraph('')] }); }) })) }), ...(cell ? [] : [new D.Paragraph('')]));
      }
    }
    return out;
  };
  const font = { ascii: 'Calibri', hAnsi: 'Calibri', cs: 'Calibri', eastAsia: 'Microsoft JhengHei' }, hd = s => ({ run: { font, size: s, bold: true, color: '0B4F6C' }, paragraph: { spacing: { before: 280, after: 120 } } });
  return D.Packer.toBlob(new D.Document({
    title: doc.title, creator: '中英對照文件閱讀器',
    styles: { default: { document: { run: { font, size: 22 }, paragraph: { spacing: { line: 320, lineRule: 'auto' } } }, title: { run: { font, size: 38, bold: true }, paragraph: { spacing: { after: 200, line: 300, lineRule: 'auto' } } }, heading1: hd(30), heading2: hd(26), heading3: hd(23), heading4: hd(22) } },
    sections: [{ properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1440, bottom: 1440, left: 1440, right: 1440 } } }, children: conv(doc.blocks, W) }]
  }));
}

function toMd(doc, lang) {
  const inl = r => mdRuns(r, '  \n').replace(/\|/g, '\\|');
  const one = (b, pre = '') => layers(b, lang).map(([r], i) => (i ? pre.replace(/\S/g, ' ') : pre) + inl(r)).join('\n\n');
  return doc.blocks.map(b => {
    if (b.t === 'h' && b.al) { const n = b.title ? 1 : Math.min(6, Math.max(2, b.l)); return `<h${n} align="${b.al}">${layers(b, lang).map(([r]) => plain(r).replace(/\n/g, ' ')).join(' / ')}</h${n}>`; }
    if (b.t === 'p' && b.al) return layers(b, lang).map(([r]) => wrapAl(b, mdRuns(r))).join('\n\n');
    if (b.t === 'h') return '#'.repeat(b.title ? 1 : Math.min(6, Math.max(2, b.l))) + ' ' + layers(b, lang).map(([r]) => plain(r).replace(/\n/g, ' ')).join(' / ');
    if (b.t === 'li') return one(b, '  '.repeat(b.d) + (b.mk === '•' ? '- ' : b.mk + ' '));
    if (b.t === 'q') return one(b).split('\n').map(s => '> ' + s).join('\n');
    if (b.t === 'hr') return '---';
    if (b.t === 'code') return '```\n' + b.s + '\n```';
    if (b.t === 'img') return '（圖片）';
    if (b.t === 'table') { const n = gridW(b.rows), one1 = b.rows[0].length === n, row = r => '| ' + r.flatMap(c => [c.blocks.map(x => x.runs ? layers(x, lang).map(([q]) => inl(q)).join('<br>') : x.t === 'img' ? '（圖片）' : '').join('<br>').replace(/ *\n/g, '<br>'), ...Array(c.cs - 1).fill('')]).join(' | ') + ' |'; return [row(b.rows[0]), one1 ? sepRow(b.rows[0]) : '|' + ' --- |'.repeat(n), ...b.rows.slice(1).map(row)].join('\n'); }
    return b.runs ? one(b) : '';
  }).filter(Boolean).join('\n\n') + '\n';
}

/* 單一網頁檔：與閱讀器相同的版面，附目錄、字級、夜間、語言切換 */
function toHtml(doc, lang, main) {
    const m = main.cloneNode(true);
  m.querySelectorAll('.pg,[data-live]').forEach(e => e.remove());
  m.querySelectorAll('.me,.hl,.sel').forEach(e => e.classList.remove('me', 'hl', 'sel'));
  if (lang === 'zh') m.querySelectorAll('.has>.src').forEach(e => e.remove());
  if (lang === 'src') m.querySelectorAll('.tr').forEach(e => e.remove());
  const lr = lang === 'lr'; if (lr) lang = 'both';
  const both = lang === 'both' && doc.done, zh = doc.dir === 'zh';
  const js = `(()=>{const R=document.documentElement,B=document.body,$=i=>document.getElementById(i);let fs=18;const V=${JSON.stringify(zh ? { tb: ['both', '上下'], lr: ['both', '左右'], cn: ['src', '中文'], en: ['zh', '英文'] } : { tb: ['both', '上下'], lr: ['both', '左右'], cn: ['zh', '中文'], en: ['src', '英文'] })};
const g=k=>{try{return localStorage.getItem('doc-reader:'+k)}catch(e){}},s=(k,v)=>{try{localStorage.setItem('doc-reader:'+k,v)}catch(e){}};
const z=v=>{fs=Math.min(30,Math.max(14,v));R.style.setProperty('--fs',fs+'px');s('fs',fs)};z(+g('fs')||18);if(g('th'))R.dataset.theme=g('th');
$('m').onclick=()=>z(fs-2);$('p').onclick=()=>z(fs+2);const dk=()=>getComputedStyle(R).colorScheme.includes('dark'),nl=()=>{$('n').textContent=dk()?'日間':'夜間'};$('n').onclick=()=>{R.dataset.theme=dk()?'light':'dark';s('th',R.dataset.theme);nl()};nl();matchMedia('(prefers-color-scheme:dark)').addEventListener('change',nl);
$('t').onclick=()=>{const d=document.querySelector('.toc');if(d){d.open=true;d.scrollIntoView({behavior:'smooth'})}else scrollTo(0,0)};
const l=$('l'),M=$('lm');if(l){${pairing.toString()}
const clear=pairing($('doc')),open=v=>{M.hidden=!v;l.setAttribute('aria-expanded',v)},set=v=>{const k=[...document.querySelectorAll('#doc p,#doc h2,#doc h3')].find(e=>e.getBoundingClientRect().bottom>40);clear();B.dataset.lang=V[v][0];B.dataset.lay=v;l.textContent=V[v][1];M.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.v===v));if(scrollY>200&&k)k.scrollIntoView()};
l.onclick=e=>{e.stopPropagation();open(M.hidden)};M.onclick=e=>{const v=e.target.dataset.v;if(v)set(v);open(false)};document.addEventListener('click',e=>{if(!M.contains(e.target))open(false)});set('${lr ? 'lr' : 'tb'}')}})()`;
  return `<!DOCTYPE html>
<html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(doc.title)}</title>
<style>${document.getElementById('rcss').textContent}</style></head>
<body data-lang="${lang}">
<main id="doc">${m.innerHTML}</main>
<nav id="bar" aria-label="閱讀工具"><div><button id="t">目錄</button><button id="m">字小</button><button id="p">字大</button><button id="n">夜間</button>${both ? '<button id="l" class="on" aria-controls="lm">對照</button>' : ''}</div></nav>
${both ? '<div id="lm" role="group" aria-label="選擇語言與排列" hidden><button data-v="tb">上下對照</button><button data-v="lr">左右對照</button><button data-v="cn">中文</button><button data-v="en">英文</button></div>' : ''}
<script>${js}<\/script></body></html>`;
}
