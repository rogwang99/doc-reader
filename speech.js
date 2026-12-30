/* 朗讀：用裝置內建的語音。優先選不需連網的聲音，內容就不會離開裝置 */
const speech = (() => {
  const S = window.speechSynthesis, ok = !!S && 'SpeechSynthesisUtterance' in window; let run = 0, hold = [], fast = 1, tell0 = () => { }, who0 = '', note = () => { };
  const tell = w => { who0 = w; tell0(w); };
  const lang = t => { const c = (t.match(/[\u3400-\u9fff]/g) || []).length, w = (t.match(/[A-Za-z]+/g) || []).length; return c > w ? 'zh' : 'en'; };
  const PREF = { en: [/^en[-_]US/i, /Samantha|Ava|Allison|Zoe|Aria|Jenny|Google US/i], zh: [/^(zh[-_]TW|cmn[-_]Hant)/i, /Mei-?Jia|美佳|HsiaoChen|HsiaoYu|Hanhan/i] };
  function voice(l) {
    const all = S.getVoices(), v = all.filter(x => (l === 'zh' ? /^(zh|cmn)/i : /^en/i).test(x.lang) && !/yue|HK/i.test(x.lang)), [r, n] = PREF[l], score = x => (x.localService ? 4 : 0) + (r.test(x.lang) ? 8 : 0) + (n.test(x.name) ? 2 : 0) + (x.default ? 1 : 0);
    return { any: !all.length || v.length > 0, v: v.sort((a, b) => score(b) - score(a))[0] };
  }
  // 太長的句子分段送出，避免部分瀏覽器唸到一半停住
  const cut = t => (t.match(/[^.!?;:\u3002\uff01\uff1f\uff1b\n]+[.!?;:\u3002\uff01\uff1f\uff1b\n]*["\u201d'\u2019)\]]*\s*/g) || [t]).reduce((o, s) => { if (o.length && (o[o.length - 1] + s).length < 160) o[o.length - 1] += s; else o.push(s); return o; }, []).flatMap(s => s.length < 220 ? [s] : s.match(/.{1,180}(?:[\s,\uff0c\u3001]|$)|.{1,180}/g)).map(s => s.trim()).filter(s => /[\p{L}\p{N}]/u.test(s));
  function stop() { run++; hold = []; if (ok) S.cancel(); tell(''); }
  function say(text, who) {
    stop(); const t = text.replace(/\u00ad/g, '').replace(/\s+/g, ' ').trim(); if (!ok || !t) return; const l = lang(t), { any, v } = voice(l); if (!any) return note(`這台裝置沒有${l === 'zh' ? '中文' : '英文'}語音，請到系統設定的「朗讀」或「語音」下載`);
    const me = run, list = cut(t); tell(who); list.forEach((s, i) => {
      const u = new SpeechSynthesisUtterance(s); u.lang = v?.lang.replace('_', '-') || (l === 'zh' ? 'zh-TW' : 'en-US'); if (v) u.voice = v; u.rate = fast; hold.push(u);
      u.onend = () => { if (me === run && i === list.length - 1) { hold = []; tell(''); } };
      u.onerror = e => { if (me !== run || /interrupted|canceled/.test(e.error)) return; stop(); note(e.error === 'not-allowed' ? '瀏覽器擋住了聲音，請再按一次' : '這台裝置無法播放語音，請確認音量和系統語音設定'); };
      S.speak(u);
    });
  }
  if (ok) { S.getVoices(); addEventListener('pagehide', stop); }
  return { ok, say, stop, get busy() { return who0; }, get rate() { return fast; }, set rate(r) { fast = r; }, on(f, n) { tell0 = f; note = n; } };
})();
/* 選取文字，或在對照模式點一句，就出現朗讀列 */
function readBar(root, { get, set, note, blocked }) {
  const $ = i => document.getElementById(i); let text = '', busy = '', shownFor = '';
  if (!speech.ok) return { update() { }, close() { } };
  speech.rate = get('rate') === 'slow' ? .75 : 1;
  let label = () => { $('rdgo').textContent = busy === 'bar' ? '停止' : '朗讀'; $('rdrate').textContent = speech.rate < 1 ? '慢速' : '正常速度'; $('wsay').textContent = busy === 'word' ? '停止' : '發音'; $('wsay').setAttribute('aria-label', busy === 'word' ? '停止發音' : '唸出這個單字'); };
  const old = label; label = () => { old(); const b = document.querySelector('#wb .say'); if (b) b.textContent = busy === 'sent' ? '停止' : '朗讀這句'; };
  speech.on(w => { busy = w; label(); if (!w) update(); }, note);
  function pick() {
    if (blocked()) return ''; const s = getSelection();
    if (s.rangeCount && !s.isCollapsed) { const r = s.getRangeAt(0), n = r.commonAncestorContainer; if (!root.contains(n)) return ''; const t = s.toString().replace(/\s+/g, ' ').trim(); return !$('wd').hidden && /^\S+$/.test(t) && /^[\x00-\u024f\u2019]+$/.test(t) ? '' : /[\p{L}\p{N}]/u.test(t) ? t : ''; }
    return [...root.querySelectorAll('.x.me')].map(x => x.textContent).join('').trim();
  }
  function update() { const t = pick(); if (t) text = t; else if (busy !== 'bar') text = ''; $('rd').hidden = !text || !!blocked(); if (!$('rd').hidden) place(); }
  const place = () => { const w = $('wd'), over = !w.hidden && innerWidth <= 640; $('rd').style.bottom = over ? innerHeight - w.getBoundingClientRect().top + 8 + 'px' : ''; };
  const close = () => { speech.stop(); text = ''; $('rd').hidden = true; };
  let t; document.addEventListener('selectionchange', () => { clearTimeout(t); t = setTimeout(update, 180); }); root.addEventListener('click', () => setTimeout(update)); document.addEventListener('keydown', e => { if (e.key === 'Escape') { if (busy) speech.stop(); setTimeout(update); } });
  for (const b of ['rdgo', 'rdrate', 'wsay']) $(b).addEventListener('pointerdown', e => e.preventDefault());      // 按按鈕時不要取消選取
  $('rdgo').onclick = () => busy === 'bar' ? speech.stop() : speech.say(text, 'bar');
  $('rdrate').onclick = () => { speech.rate = speech.rate < 1 ? 1 : .75; set('rate', speech.rate < 1 ? 'slow' : ''); label(); if (busy === 'bar') speech.say(text, 'bar'); };
  $('wsay').onclick = () => busy === 'word' ? speech.stop() : speech.say($('ww').textContent, 'word'); $('wsay').hidden = false; new MutationObserver(() => { if ($('wd').hidden && /^word|^sent/.test(busy)) speech.stop(); update(); }).observe($('wd'), { attributes: true, attributeFilter: ['hidden'] });
  label(); return { update, close };
}
