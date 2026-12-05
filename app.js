/* =====================================================================
   تصحيح الفاتحة — منطق التطبيق
   ===================================================================== */

const AR = n => String(n).replace(/\d/g, d => "٠١٢٣٤٥٦٧٨٩"[d]);

/* ---------- الحالة (تُحفظ في متصفح المستخدم) ---------- */
const KEY = "tashih-fatiha-v2";
const fresh = () => ({ tab: "l1", engine: "browser", voice: true, l1: {}, l2: { rec: {}, answers: {}, score: null }, l3: { checks: {} } });
let S = fresh();
try { const s = JSON.parse(localStorage.getItem(KEY) || "null"); if (s) S = Object.assign(fresh(), s); } catch (e) {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} };

const ayahOk = (store, n) => store[n] === "ok" || store[n] === "self";
const l1Done = () => AYAT.every(a => ayahOk(S.l1, a.n));
const l2Done = () => S.l2.score !== null && S.l2.score >= CONFIG.passQuiz && AYAT.every(a => ayahOk(S.l2.rec, a.n));
const l3Done = () => (S.l3.words === "ok" || S.l3.words === "self") && L3_CHECKS.every((_, i) => S.l3.checks[i]);

/* ---------- المطابقة ---------- */
function norm(s) {
  return s.replace(/[ً-ٰٟۖ-ۭـ]/g, "")
    .replace(/[ٱأإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/ؤ/g, "و").replace(/ئ/g, "ي")
    .replace(/[^ء-ي\s]/g, " ").trim().split(/\s+/).filter(Boolean);
}
const UTH_KEY = {}; AYAT.forEach(a => a.w.forEach(([u, k]) => { UTH_KEY[norm(u)[0]] = k; }));
const ERR_INDEX = ERRORS.map(e => ({ e, keys: new Set(norm(e.words).map(k => UTH_KEY[k] || k)) }));
function findError(expected, said) {
  const hit = ERR_INDEX.find(x => x.e.heard.includes(said) && (x.keys.has(expected) || [...x.keys].some(k => k.endsWith(expected) || expected.endsWith(k))));
  return hit ? hit.e : null;
}
/* محاذاة الكلمات المتوقعة مع المسموعة (أطول تسلسل مشترك) */
function grade(expected, heardText) {
  const h = norm(heardText), x = expected, m = x.length, n = h.length;
  const L = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--)
    L[i][j] = x[i] === h[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const res = []; let i = 0, j = 0, pend = [];
  while (i < m) {
    if (j < n && x[i] === h[j]) { res.push({ s: "ok" }); i++; j++; pend = []; }
    else if (j < n && L[i][j + 1] >= L[i + 1][j]) { pend.push(h[j]); j++; }
    else {
      const said = pend.shift();
      res.push(said ? { s: "bad", said, err: findError(x[i], said) } : { s: "miss" });
      i++;
    }
  }
  return res;
}

/* ---------- رسائل التصحيح ---------- */
const MISSING = ERRORS.find(e => e.id === "missing");
function messagesFor(res, words, maxSpoken = 3) {
  const list = [];
  res.forEach((r, i) => {
    if (r.s === "ok") return;
    const word = words[i][0];
    let text, clip = null, e = r.err;
    if (r.s === "bad" && e) text = e.simple;
    else if (r.s === "bad") text = `سمعتك تقول «${r.said}». استمع للكلمة وأعدها بتأنٍّ.`;
    else { e = MISSING; text = MISSING.simple; }
    if (e && CONFIG.useErrorClips) clip = CONFIG.errorClipsBase + e.id + ".mp3";
    list.push({ word, text, clip, e });
  });
  const spoken = [];
  const missing = res.filter(r => r.s === "miss").length;
  if (!list.length) spoken.push({ text: "أحسنت، قراءتك صحيحة." });
  else if (missing > res.length / 2) spoken.push({ text: "لم أسمع أغلب الكلمات. اقترب من الميكروفون واقرأ الآية كاملة بصوت واضح." });
  else {
    list.slice(0, maxSpoken).forEach(m => { spoken.push({ text: "انتبه في كلمة " + m.word }); spoken.push({ text: m.text, clip: m.clip }); });
    spoken.push({ text: "استمع للآية ثم أعد قراءتها." });
  }
  return { list, spoken };
}
function speak(items) { if (S.voice) Voice.sequence(items); }

/* ---------- التسجيل ---------- */
let listening = null, liveText = "";
function engine() { return Engines[S.engine]; }
async function toggleListen(target, onDone) {
  const eng = engine();
  if (listening === target) {
    listening = null; render();
    setHeard(target, "… جارٍ التحليل");
    let text = "";
    try { text = await eng.stop(); } catch (e) { setHeard(target, "تعذّر تحليل الصوت: " + e.message); return; }
    onDone(text); return;
  }
  if (listening) return;
  Voice.stop();
  if (S.engine === "whisper" && !Engines.whisper.loaded()) {
    try { await loadWhisper(); } catch (e) { setHeard(target, "تعذّر تحميل الموديل. تأكد من الإنترنت أو اختر «سريع»."); return; }
  }
  listening = target; liveText = ""; render();
  try {
    await eng.start(t => { liveText = t; setHeard(target, t); });
  } catch (e) {
    listening = null; render();
    const msg = /not-allowed|NotAllowed|denied/i.test(e.message || e.name) ? "اسمح للموقع باستخدام الميكروفون من إعدادات المتصفح."
      : /network/i.test(e.message) ? "الوضع السريع يحتاج اتصالاً بالإنترنت."
      : "تعذّر تشغيل الميكروفون: " + (e.message || e.name);
    setHeard(target, msg);
  }
}
function setHeard(target, t) {
  const el = document.getElementById("heard-" + target); if (!el) return;
  el.textContent = ""; el.append("سُمِع: "); const b = document.createElement("b"); b.textContent = t || "…"; el.append(b);
}
async function loadWhisper() {
  const box = document.getElementById("load"), bar = document.getElementById("load-bar"), t = document.getElementById("load-t");
  box.hidden = false; t.textContent = "تحميل الموديل لأول مرة…";
  try {
    await Engines.whisper.load((l, tot) => {
      if (tot) { bar.style.width = Math.round(100 * l / tot) + "%"; t.textContent = `تحميل الموديل ${AR(Math.round(l / 1048576))} من ${AR(Math.round(tot / 1048576))} ميغا`; }
    });
    t.textContent = "الموديل جاهز"; setTimeout(() => box.hidden = true, 1500);
  } catch (e) { box.hidden = true; throw e; }
}

/* ---------- عناصر الواجهة ---------- */
const $ = (t, c, txt) => { const e = document.createElement(t); if (c) e.className = c; if (txt != null) e.textContent = txt; return e; };
let refAudio = null;
function playRef(n, btn) {
  Voice.stop();
  if (refAudio) { refAudio.pause(); }
  refAudio = new Audio(CONFIG.refAudio(n));
  btn.textContent = "… يُشغَّل";
  refAudio.onended = refAudio.onerror = () => { btn.textContent = "استمع"; };
  refAudio.play().catch(() => { btn.textContent = "استمع"; });
}
function ayahText(a, res, opt = {}) {
  const p = $("p", "atext");
  a.w.forEach((w, i) => {
    const r = res && res[i], key = a.n + ":" + (i + 1);
    const sp = $("span", "w" + (r ? " " + r.s : ""), w[0]);
    if (opt.rules && RULES[key] && (!opt.filter || RULES[key].some(x => x[0] === opt.filter))) {
      sp.classList.add("tag"); sp.tabIndex = 0; sp.setAttribute("role", "button");
      if (opt.sel === key) sp.classList.add("sel");
      const go = () => opt.onPick(key);
      sp.onclick = go; sp.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } };
    }
    p.append(sp, " ");
  });
  p.append($("span", "num", "﴿" + AR(a.n) + "﴾"));
  return p;
}
function feedbackBox(list) {
  const box = $("div", "fb");
  if (!list.length) { box.append($("div", "fbi good", "أحسنت، كل الكلمات صحيحة.")); return box; }
  list.forEach(m => { const d = $("div", "fbi"); d.append($("span", "k", m.word), " — ", m.text); box.append(d); });
  return box;
}
function micBtn(target, onDone) {
  const b = $("button", "btn" + (listening === target ? " rec" : ""));
  b.append($("span", "dot"), listening === target ? "انتهيت" : "اقرأ");
  b.disabled = !!listening && listening !== target;
  b.onclick = () => toggleListen(target, onDone);
  return b;
}
function canListen() { return engine() && engine().available; }
function noMicNote() {
  const n = $("div", "note");
  n.innerHTML = "<b>متصفحك لا يدعم السماع.</b> استخدم Chrome على الأندرويد أو الكمبيوتر، أو Safari على آيفون حديث، أو جرّب وضع «دقيق». وحتى ذلك: استمع، اقرأ بصوت مسموع، ثم اضغط «قرأتها صحيحة».";
  return n;
}

/* تمرين آية: مشترك بين المستوى الأول والثاني */
function ayahPractice(store, a, extraSpoken) {
  const box = $("div", "ayah");
  const res = store["r" + a.n];
  box.append(ayahText(a, listening === "a" + a.n ? null : res));
  const row = $("div", "row");
  const lb = $("button", "btn ghost", "استمع"); lb.onclick = () => playRef(a.n, lb); row.append(lb);
  if (canListen()) {
    row.append(micBtn("a" + a.n, text => {
      const r = grade(a.w.map(w => w[1]), text);
      store["r" + a.n] = r; store["h" + a.n] = text; store[a.n] = r.every(x => x.s === "ok") ? "ok" : "bad";
      save(); render();
      const { spoken } = messagesFor(r, a.w);
      if (store[a.n] === "ok" && extraSpoken) spoken.push(...extraSpoken(a));
      speak(spoken);
    }));
  } else {
    const sb = $("button", "btn ghost", store[a.n] === "self" ? "✓ قرأتها صحيحة" : "قرأتها صحيحة");
    sb.onclick = () => { store[a.n] = store[a.n] === "self" ? undefined : "self"; save(); render(); };
    row.append(sb);
  }
  const h = $("div", "heard"); h.id = "heard-a" + a.n;
  if (store["h" + a.n] && listening !== "a" + a.n) { h.append("سُمِع: "); h.append($("b", null, store["h" + a.n])); }
  row.append(h);
  box.append(row);
  if (res && listening !== "a" + a.n) box.append(feedbackBox(messagesFor(res, a.w).list));
  return box;
}

/* ---------- المستويات ---------- */
function renderLevels() {
  const nav = document.getElementById("levels"); nav.innerHTML = "";
  const c1 = AYAT.filter(a => ayahOk(S.l1, a.n)).length;
  const items = [
    ["l1", "المستوى الأول", "اقرأها صحيحة", l1Done() ? "done" : "open", AR(c1) + " من ٧ آيات"],
    ["l2", "المستوى الثاني", "أحكام التجويد", !l1Done() ? "lock" : l2Done() ? "done" : "open", ""],
    ["l3", "المستوى الثالث", "التلاوة المتقنة", !l2Done() ? "lock" : l3Done() ? "done" : "open", ""],
    ["db", "قاعدة الأخطاء", AR(ERRORS.length) + " خطأ", "ref", ""]
  ];
  items.forEach(([id, n, t, st, extra]) => {
    const b = $("button"); b.setAttribute("role", "tab"); b.setAttribute("aria-selected", S.tab === id); b.id = "tab-" + id;
    if (st === "lock") b.classList.add("locked");
    const lab = st === "done" ? "✓ ناجح" : st === "lock" ? "يُفتح بعد السابق" : st === "ref" ? "للمعلّمين" : "قيد التعلّم";
    b.append($("span", "n", n), $("span", "t", t), $("span", "s " + (st === "ref" ? "open" : st), lab + (extra && st !== "lock" ? " · " + extra : "")));
    b.onclick = () => { if (listening) return; S.tab = id; save(); render(); window.scrollTo({ top: 0 }); };
    nav.append(b);
  });
}
function lockedNote(t) { const n = $("div", "note"); n.innerHTML = "<b>مقفل.</b> "; n.append(t); return n; }
function goBtn(label, tab) { const b = $("button", "btn", label); b.onclick = () => { S.tab = tab; save(); render(); window.scrollTo({ top: 0 }); }; return b; }

function viewL1() {
  const sec = $("section", "panel");
  const intro = $("div", "intro");
  intro.append($("h2", null, "المستوى الأول: اقرأ الفاتحة صحيحة"),
    $("p", null, "لكل آية: اضغط «استمع» واسمع القارئ، ثم اضغط «اقرأ» واقرأ الآية بصوتك، ثم «انتهيت». الكلمة الصحيحة تصير خضراء، والخطأ أحمر ويقول لك التطبيق كيف تصحّحه."));
  sec.append(intro);
  if (!canListen()) sec.append(noMicNote());
  const m = $("div", "mushaf"); AYAT.forEach(a => m.append(ayahPractice(S.l1, a))); sec.append(m);
  if (l1Done()) { const s = $("div", "score passed"); s.append($("span", "big", "✓"), $("div", null, "ما شاء الله! قرأت الفاتحة كلها صحيحة."), goBtn("المستوى الثاني", "l2")); sec.append(s); }
  const lh = $("div", "intro"); lh.append($("h2", null, "حروف انتبه لها"), $("p", null, "هذه الحروف يكثر فيها الخطأ. اقرأ الكلمات ببطء."));
  const g = $("div", "grid2");
  LETTERS.forEach(([a, b, where, tip]) => { const c = $("div", "card"), h = $("h3"); h.append($("span", "q", a), " لا ", $("span", "q", b)); c.append(h, $("div", "where", where), $("p", null, tip)); g.append(c); });
  sec.append(lh, g);
  return sec;
}

let l2filter = null, l2sel = null;
function viewL2() {
  const sec = $("section", "panel");
  if (!l1Done()) sec.append(lockedNote("أكمل المستوى الأول أولاً. يمكنك تصفّح الأحكام."));
  const intro = $("div", "intro");
  intro.append($("h2", null, "المستوى الثاني: أحكام التجويد"),
    $("p", null, "اضغط أي كلمة مسطّرة لترى حكمها. ثم اقرأ كل آية مرة أخرى، ويذكّرك التطبيق بأحكامها. ثم أجب على الاختبار."));
  sec.append(intro);
  const chips = $("div", "chips");
  const all = $("button", "chip", "الكل"); all.setAttribute("aria-pressed", !l2filter); all.onclick = () => { l2filter = null; render(); }; chips.append(all);
  Object.entries(CATS).forEach(([k, v]) => { const c = $("button", "chip", v); c.setAttribute("aria-pressed", l2filter === k); c.onclick = () => { l2filter = k; render(); }; chips.append(c); });
  sec.append(chips);
  const m = $("div", "mushaf");
  AYAT.forEach(a => {
    const box = $("div", "ayah");
    box.append(ayahText(a, null, { rules: true, filter: l2filter, sel: l2sel, onPick: k => { l2sel = k; render(); document.getElementById("rulebox").scrollIntoView({ block: "nearest", behavior: "smooth" }); } }));
    m.append(box);
  });
  sec.append(m);
  const rb = $("div", "rulebox"); rb.id = "rulebox";
  if (l2sel) {
    const [an, wi] = l2sel.split(":").map(Number);
    rb.append($("h3", null, AYAT[an - 1].w[wi - 1][0]));
    RULES[l2sel].filter(r => !l2filter || r[0] === l2filter).forEach(([c, t, b]) => {
      const r = $("div", "rule"), tt = $("div", "rt"); tt.append($("span", "pill lv", CATS[c]), t); r.append(tt); if (b) r.append($("div", "rb", b)); rb.append(r);
    });
    const say = $("button", "btn ghost", "اسمع الشرح"); say.onclick = () => Voice.sequence(RULES[l2sel].map(r => ({ text: r[1] + ". " + r[2] }))); rb.append(say);
  } else rb.append($("div", "rule", "اختر كلمة مسطّرة من الآيات لعرض أحكامها."));
  sec.append(rb);

  const ri = $("div", "intro"); ri.append($("h2", null, "اقرأ مع تطبيق الأحكام"), $("p", null, "بعد كل آية صحيحة يذكّرك التطبيق بصوته بأهم أحكامها لتتأكد أنك طبّقتها."));
  sec.append(ri);
  if (!canListen()) sec.append(noMicNote());
  const m2 = $("div", "mushaf");
  AYAT.forEach(a => m2.append(ayahPractice(S.l2.rec, a, ayah => {
    const tips = [];
    ayah.w.forEach((w, i) => (RULES[ayah.n + ":" + (i + 1)] || []).filter(r => r[0] !== "letter").slice(0, 1).forEach(r => tips.push({ text: "في " + w[0] + ": " + r[1] })));
    return tips.length ? [{ text: "تذكّر الأحكام:" }, ...tips.slice(0, 3)] : [];
  })));
  sec.append(m2);

  const qi = $("div", "intro"); qi.append($("h2", null, "اختبار المستوى الثاني"), $("p", null, `ثمانية أسئلة، وتنجح بـ${AR(CONFIG.passQuiz)} إجابات صحيحة.`));
  sec.append(qi);
  const qz = $("div", "quiz");
  QUIZ.forEach((q, i) => {
    const d = $("div", "qq"); d.append($("div", "p", AR(i + 1) + ". " + q.p));
    const o = $("div", "opts"), ans = S.l2.answers[i];
    q.o.forEach((t, j) => {
      const b = $("button", null, t);
      if (ans != null) { if (j === q.a) b.className = "right"; else if (j === ans) b.className = "wrong"; b.disabled = true; }
      b.onclick = () => {
        S.l2.answers[i] = j;
        if (Object.keys(S.l2.answers).length === QUIZ.length) S.l2.score = QUIZ.filter((q, k) => S.l2.answers[k] === q.a).length;
        save(); render();
      };
      o.append(b);
    });
    d.append(o); if (ans != null) d.append($("div", "ex", q.ex)); qz.append(d);
  });
  sec.append(qz);
  if (S.l2.score !== null) {
    const pass = S.l2.score >= CONFIG.passQuiz;
    const s = $("div", "score" + (l2Done() ? " passed" : ""));
    s.append($("span", "big", AR(S.l2.score) + "/٨"));
    s.append($("div", null, l2Done() ? "نجحت في المستوى الثاني." : pass ? "نجحت في الاختبار. أكمل قراءة الآيات أعلاه." : "راجع الأحكام وأعد المحاولة."));
    const r = $("button", "btn ghost", "إعادة الاختبار"); r.onclick = () => { S.l2.answers = {}; S.l2.score = null; save(); render(); }; s.append(r);
    if (l2Done() && l1Done()) s.append(goBtn("المستوى الثالث", "l3"));
    sec.append(s);
  }
  return sec;
}

function viewL3() {
  const sec = $("section", "panel");
  if (!l2Done() || !l1Done()) sec.append(lockedNote("أكمل المستويين الأول والثاني أولاً."));
  const intro = $("div", "intro");
  intro.append($("h2", null, "المستوى الثالث: التلاوة المتقنة"),
    $("p", null, "اقرأ الفاتحة كاملة من البسملة إلى «ٱلضَّآلِّينَ» مع الوقف على رؤوس الآيات. ثم راجع الأحكام التي تحتاج أذناً بشرية."));
  sec.append(intro);
  if (!canListen()) sec.append(noMicNote());
  const m = $("div", "mushaf"); const res = S.l3.result; let k = 0;
  AYAT.forEach(a => { const sub = res && listening !== "all" ? res.slice(k, k + a.w.length) : null; k += a.w.length; const b = $("div", "ayah"); b.append(ayahText(a, sub)); m.append(b); });
  sec.append(m);
  const row = $("div", "row");
  if (canListen()) {
    row.append(micBtn("all", text => {
      const words = AYAT.flatMap(a => a.w);
      const r = grade(words.map(w => w[1]), text);
      S.l3.result = r; S.l3.heard = text; S.l3.words = r.every(x => x.s === "ok") ? "ok" : "bad";
      save(); render();
      const { spoken } = messagesFor(r, words, 4);
      if (S.l3.words === "ok") spoken.push({ text: "الآن راجع قائمة الأحكام تحت الآيات." });
      speak(spoken);
    }));
  } else {
    const b = $("button", "btn ghost", S.l3.words === "self" ? "✓ قرأتها كاملة صحيحة" : "قرأتها كاملة صحيحة");
    b.onclick = () => { S.l3.words = S.l3.words === "self" ? null : "self"; save(); render(); }; row.append(b);
  }
  const h = $("div", "heard"); h.id = "heard-all";
  if (S.l3.heard && listening !== "all") { h.append("سُمِع: "); h.append($("b", null, S.l3.heard)); }
  row.append(h); sec.append(row);
  if (res && listening !== "all") sec.append(feedbackBox(messagesFor(res, AYAT.flatMap(a => a.w)).list));
  const ci = $("div", "intro"); ci.append($("h2", null, "أحكام تتأكد منها بنفسك"), $("p", null, "ضع علامة بعد أن تتأكد. والأفضل أن يسمعك معلّم."));
  sec.append(ci);
  const cl = $("div", "mushaf");
  L3_CHECKS.forEach((t, i) => {
    const l = $("label", "check"), c = $("input"); c.type = "checkbox"; c.id = "chk" + i; c.checked = !!S.l3.checks[i];
    c.onchange = () => { S.l3.checks[i] = c.checked; save(); render(); };
    l.append(c, $("span", null, t)); cl.append(l);
  });
  sec.append(cl);
  if (l3Done() && l2Done() && l1Done()) {
    const s = $("div", "score passed");
    s.append($("span", "big", "✓"), $("div", null, "أتممت المستويات الثلاثة. بارك الله فيك. تمام الإتقان يكون بالعرض على مُقرئ."));
    sec.append(s);
  }
  return sec;
}

let dbLv = 0;
function viewDB() {
  const sec = $("section", "panel");
  const intro = $("div", "intro");
  intro.append($("h2", null, "قاعدة الأخطاء"), $("p", null, "كل خطأ يعرفه التطبيق. اللحن الجلي يخلّ بالحرف أو الحركة أو المعنى، واللحن الخفي يخلّ بكمال الأداء."));
  sec.append(intro);
  const chips = $("div", "chips");
  [[0, "الكل"], [1, "المستوى الأول"], [2, "المستوى الثاني"], [3, "المستوى الثالث"]].forEach(([v, t]) => {
    const c = $("button", "chip", t); c.setAttribute("aria-pressed", dbLv === v); c.onclick = () => { dbLv = v; render(); }; chips.append(c);
  });
  sec.append(chips);
  const w = $("div", "tablewrap"), t = $("table"), th = $("tr");
  ["المستوى", "النوع", "الباب", "الموضع", "الخطأ", "الصواب"].forEach(x => th.append($("th", null, x))); t.append(th);
  ERRORS.filter(e => !dbLv || e.lv === dbLv).forEach(e => {
    const r = $("tr"), c1 = $("td"), c2 = $("td");
    c1.append($("span", "pill lv", AR(e.lv))); c2.append($("span", "pill " + e.type, e.type === "jali" ? "جلي" : "خفي"));
    r.append(c1, c2, $("td", null, e.cat), $("td", "q", e.words), $("td", null, e.wrong), $("td", null, e.right)); t.append(r);
  });
  w.append(t); sec.append(w);
  return sec;
}

/* ---------- الرسم ---------- */
function renderSettings() {
  const b = document.getElementById("eng-browser"), w = document.getElementById("eng-whisper");
  b.setAttribute("aria-pressed", S.engine === "browser"); w.setAttribute("aria-pressed", S.engine === "whisper");
  b.disabled = !Engines.browser.available || !!listening; w.disabled = !Engines.whisper.available || !!listening;
  document.getElementById("voice-on").checked = S.voice;
}
function render() {
  if (!engine() || !engine().available) S.engine = Engines.browser.available ? "browser" : "whisper";
  renderSettings(); renderLevels();
  const v = document.getElementById("view"); v.innerHTML = "";
  v.append(({ l1: viewL1, l2: viewL2, l3: viewL3, db: viewDB }[S.tab] || viewL1)());
}
document.getElementById("eng-browser").onclick = () => { S.engine = "browser"; save(); render(); };
document.getElementById("eng-whisper").onclick = async () => {
  S.engine = "whisper"; save(); render();
  if (!Engines.whisper.loaded()) { try { await loadWhisper(); } catch (e) { alert("تعذّر تحميل الموديل. تأكد من الاتصال وحاول مرة ثانية."); } }
};
document.getElementById("voice-on").onchange = e => { S.voice = e.target.checked; if (!S.voice) Voice.stop(); save(); };
document.getElementById("reset").onclick = () => { if (confirm("هل تريد مسح تقدّمك والبدء من جديد؟")) { const eng = S.engine, voice = S.voice; S = fresh(); S.engine = eng; S.voice = voice; save(); render(); } };
render();
