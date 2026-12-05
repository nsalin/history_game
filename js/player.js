// Telefonul jucătorului: intră cu codul jocului și un nume (autentificare anonimă), răspunde, vede punctele.
// „În ritmul fiecăruia”: după fiecare răspuns vede dacă a fost corect (fără varianta corectă) și trece singur mai departe.
// „Toți odată”: urmează ecranul mare.
import { connect, serverNow } from "./fb.js";
import { signInAnonymously, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import { ref, onValue, update, set, serverTimestamp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-database.js";
import { GAME } from "./config.js";
import { esc, plural, spaced, SHAPES } from "./ui.js";
import { ranking } from "./scoring.js";

const app = document.getElementById("app");
const NAME_KEY = "informa-quiz-nume";
let db = null;
let uid = null;
let code = null;
let unsubs = [];
let me = null;
let meReady = false;
let session = null;
let sessionReady = false;
let players = {};
let turn = null;
let screen = "";
let timer = null;
let wake = null;
const passed = new Set();

const answerKey = (gameId, key) => `informa-quiz-raspuns:${gameId}:${key}`;
const cleanCode = (value) => String(value || "").replace(/\s+/g, "");
const validCode = (value) => /^\d{6}$/.test(cleanCode(value));
const spinner = `<div class="center fill"><div class="spinner"></div></div>`;

// Redesenează doar când se schimbă ce e pe ecran (semnătura), ca să nu se piardă un clic sau textul scris.
function show(sig, html, after) {
  if (sig === screen) return;
  screen = sig;
  clearInterval(timer);
  app.innerHTML = html;
  if (after) after();
}

// redesenează la momentul în care se schimbă ecranul fără date noi (sfârșitul rezultatului, al numărătorii)
function later(ms) {
  clearTimeout(wake);
  wake = setTimeout(render, Math.max(30, ms + 30));
}

function explain(err) {
  const c = String((err && err.code) || "");
  const msg = String((err && err.message) || err);
  if (c === "auth/admin-restricted-operation" || c === "auth/operation-not-allowed") {
    return "Jocul nu e pregătit: în Firebase trebuie activată autentificarea anonimă (Authentication → Sign-in method → Anonymous).";
  }
  if (c === "auth/network-request-failed") return "Nu e conexiune la internet.";
  if (/permission.denied/i.test(c) || /permission.denied/i.test(msg)) {
    return "Jocul nu e pregătit: baza de date nu are încă regulile jocului.";
  }
  return msg;
}

function fail(err) {
  console.error(err);
  show(`error:${explain(err)}`, `
    <div class="card center">
      <h2>Ceva n-a mers</h2>
      <p>${esc(explain(err))}</p>
      <button class="btn" id="reload">Reîncarcă pagina</button>
    </div>`, () => { document.getElementById("reload").onclick = () => location.reload(); });
}

function header() {
  return `<div class="brand small"><img src="img/logo.svg" alt=""><span>${esc(GAME.title)}</span></div>`;
}

// ---------------------------------------------------------------- codul jocului

function codeFromUrl() {
  const c = new URLSearchParams(location.search).get("g");
  return validCode(c) ? cleanCode(c) : null;
}

function setCode(c) {
  unsubs.forEach((u) => u());
  unsubs = [];
  code = c;
  me = null;
  meReady = false;
  session = null;
  sessionReady = false;
  players = {};
  turn = null;
  screen = "";
  const u = new URL(location.href);
  if (c) u.searchParams.set("g", c);
  else u.searchParams.delete("g");
  history.replaceState(null, "", u);
  if (c) {
    const base = `games/${c}`;
    unsubs.push(onValue(ref(db, `${base}/session`), (s) => { session = s.val(); sessionReady = true; render(); }, fail));
    unsubs.push(onValue(ref(db, `${base}/players/${uid}`), (s) => { me = s.val(); meReady = true; render(); }, fail));
    unsubs.push(onValue(ref(db, `${base}/players`), (s) => { players = s.val() || {}; render(); }, fail));
    unsubs.push(onValue(ref(db, `${base}/turn/${uid}`), (s) => { turn = s.val(); render(); }, fail));
  }
  render();
}

function renderCode(msg = "") {
  show(`code:${msg}`, `
    <div class="brand"><img src="img/logo.svg" alt=""><h1>${esc(GAME.title)}</h1></div>
    <form class="card join" id="codeform" autocomplete="off">
      <label for="code">Codul jocului</label>
      <input id="code" class="pin" inputmode="numeric" maxlength="7" required placeholder="123 456" enterkeyhint="go">
      <button class="btn big" type="submit">Mai departe</button>
      <p class="hint" id="code-msg">${esc(msg)}</p>
    </form>`, () => {
    const input = document.getElementById("code");
    document.getElementById("codeform").addEventListener("submit", (e) => {
      e.preventDefault();
      if (!validCode(input.value)) {
        document.getElementById("code-msg").textContent = "Codul are 6 cifre: e pe ecranul mare, sub codul QR.";
        return;
      }
      setCode(cleanCode(input.value));
    });
  });
}

// ---------------------------------------------------------------- ecranele

function render() {
  clearTimeout(wake);
  if (!uid) return show("loading", spinner);
  if (!code) return renderCode();
  if (!sessionReady || !meReady) return show(`loading:${code}`, spinner);
  if (!session) return renderCode(`Nu am găsit jocul ${spaced(code)}. Verifică codul de pe ecranul mare.`);
  if (!me || !me.name) {
    if (session.status === "final") return renderCode(`Jocul ${spaced(code)} s-a terminat.`);
    return renderJoin();
  }
  if (session.status === "final") return renderFinal();
  if (session.mode === "self") return renderSelf();
  const s = session;
  if (s.status === "question" && s.current_q) return renderQuestion(s);
  if (s.status === "locked") return renderLocked(s);
  if ((s.status === "reveal" || s.status === "leaderboard") && s.reveal) return renderResult(s);
  return renderWait(s);
}

function renderJoin() {
  const saved = localStorage.getItem(NAME_KEY) || "";
  show(`join:${code}`, `
    <div class="brand"><img src="img/logo.svg" alt=""><h1>${esc(GAME.title)}</h1></div>
    <form class="card join" id="join" autocomplete="off">
      <label for="name">Cum te cheamă?</label>
      <input id="name" maxlength="20" required value="${esc(saved)}" placeholder="Numele tău" enterkeyhint="go">
      <button class="btn big" type="submit">Intră în joc</button>
      <p class="hint" id="join-msg"></p>
    </form>
    <p class="hint">Jocul ${spaced(code)} · <button class="link" type="button" id="other">alt cod</button></p>`, () => {
    const form = document.getElementById("join");
    const input = document.getElementById("name");
    if (!saved) input.focus();
    document.getElementById("other").onclick = () => setCode(null);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = input.value.trim().replace(/\s+/g, " ").slice(0, 20);
      if (!name) return;
      const btn = form.querySelector("button");
      btn.disabled = true;
      localStorage.setItem(NAME_KEY, name);
      try {
        await update(ref(db, `games/${code}/players/${uid}`), { name, joinedAt: serverTimestamp() });
      } catch (err) {
        console.error(err);
        document.getElementById("join-msg").textContent = "Nu am putut intra în joc. Mai încearcă o dată.";
        btn.disabled = false;
      }
    });
  });
}

function renderWait(s) {
  const n = ranking(players).length;
  const text = s.status === "lobby" ? "Jocul începe imediat. Privește ecranul mare." : "Așteaptă să înceapă jocul.";
  show(`wait:${me.name}:${n}:${s.status || ""}`, `
    ${header()}
    <div class="card center grow">
      <div class="avatar">${esc(me.name.slice(0, 1).toUpperCase())}</div>
      <h2>Ești în joc, ${esc(me.name)}!</h2>
      <p>${text}</p>
      <p class="muted">${plural(n, "jucător", "jucători")} în joc</p>
    </div>`);
}

function lockButtons(chosen) {
  app.querySelectorAll(".opt").forEach((b) => {
    b.disabled = true;
    b.classList.add(b.dataset.l === chosen ? "chosen" : "dim");
  });
}

function optionsHtml(q, extra = "") {
  const letters = Object.values(q.letters || {});
  return `<div class="opts n${letters.length}${extra}">
      ${letters.map((l) => `<button class="opt c-${l}" data-l="${l}"><span class="shape">${SHAPES[l]}</span><span class="otext">${esc(q.options[l])}</span></button>`).join("")}
    </div>`;
}

// Cronometrul întrebării: secundele, bara și ce se întâmplă la zero.
function countdown(startedAt, timeSec, onEnd) {
  const secs = document.getElementById("secs");
  const bar = document.getElementById("tbar");
  const totalMs = timeSec * 1000;
  const end = startedAt + totalMs;
  const tick = () => {
    const left = Math.max(0, end - serverNow());
    secs.textContent = `${Math.ceil(left / 1000)} s`;
    bar.style.width = `${(left / totalMs) * 100}%`;
    if (left <= 0) {
      clearInterval(timer);
      lockButtons(null);
      onEnd();
    }
  };
  tick();
  timer = setInterval(tick, 200);
}

// ---------------------------------------------------------------- „toți odată”

function renderQuestion(s) {
  const q = s.current_q;
  const mine = localStorage.getItem(answerKey(s.gameId, q.key));
  if (mine) return renderSent(s, mine);
  show(`q:${s.gameId}:${q.key}`, `
    <div class="qhead"><span>Întrebarea ${q.index + 1} din ${s.total}</span><span class="secs" id="secs"></span></div>
    <div class="tbar"><i id="tbar"></i></div>
    <p class="qtext">${esc(q.text)}</p>
    ${optionsHtml(q)}
    <p class="hint" id="qmsg"></p>`, () => {
    countdown(q.startedAt || serverNow(), q.time, () => { document.getElementById("qmsg").textContent = "Timpul a expirat."; });
    app.querySelectorAll(".opt").forEach((b) => b.addEventListener("click", () => answer(s, q, b.dataset.l)));
  });
}

async function answer(s, q, letter) {
  lockButtons(letter);
  if (navigator.vibrate) navigator.vibrate(30);
  try {
    await set(ref(db, `games/${code}/answers/${q.key}/${uid}`), { c: letter, t: serverTimestamp() });
    localStorage.setItem(answerKey(s.gameId, q.key), letter);
    renderSent(s, letter);
  } catch (err) {
    console.warn(err);
    const msg = document.getElementById("qmsg");
    if (msg) msg.textContent = "Prea târziu: răspunsul n-a mai fost primit.";
  }
}

function renderSent(s, letter) {
  show(`sent:${s.gameId}:${s.current_q.key}`, `
    ${header()}
    <div class="card center grow">
      <div class="badge c-${esc(letter)}">${SHAPES[letter] || ""}</div>
      <h2>Răspuns trimis!</h2>
      <p class="muted">Așteaptă să expire timpul…</p>
    </div>`);
}

function renderLocked(s) {
  const key = s.current_q ? s.current_q.key : "";
  const mine = localStorage.getItem(answerKey(s.gameId, key));
  show(`locked:${key}:${mine ? 1 : 0}`, `
    ${header()}
    <div class="card center grow">
      <div class="spinner"></div>
      <h2>Timpul a expirat!</h2>
      <p class="muted">${mine ? "Se calculează punctele…" : "N-ai răspuns la întrebarea asta."}</p>
    </div>`);
}

function renderResult(s) {
  const r = s.reveal;
  const mine = localStorage.getItem(answerKey(s.gameId, r.key));
  const last = me.last && me.last.key === r.key ? me.last : null;
  const answered = Boolean(mine || (last && last.c));
  const ok = last ? Boolean(last.ok) : mine === r.correct;
  const pts = last ? last.pts || 0 : 0;
  const state = !answered ? "none" : ok ? "ok" : "bad";
  const list = ranking(players);
  const pos = list.findIndex((p) => p.uid === uid) + 1;
  const options = (s.current_q && s.current_q.options) || {};
  const title = { ok: "Corect!", bad: "Greșit", none: "N-ai răspuns" }[state];
  show(`res:${r.key}:${state}:${pts}:${me.score || 0}:${pos}:${list.length}`, `
    ${header()}
    <div class="card center grow result ${state}">
      <div class="big-icon">${state === "ok" ? "✓" : state === "bad" ? "✗" : "…"}</div>
      <h2>${title}</h2>
      ${state === "ok" ? `<p class="pts">+${plural(pts, "punct", "puncte")}</p>` : `<p>Răspunsul corect: <b>${esc(r.correct)} · ${esc(options[r.correct] || "")}</b></p>`}
      <div class="stats">
        <div><b>${me.score || 0}</b><span>puncte</span></div>
        <div><b>${pos || "–"}</b><span>locul din ${list.length}</span></div>
      </div>
    </div>`);
}

// ---------------------------------------------------------------- „în ritmul fiecăruia”

function renderSelf() {
  const s = session;
  if (s.status === "lobby") return renderWait(s);
  const t = turn;
  if (!t) {
    return show("self-wait", `
      ${header()}
      <div class="card center grow"><div class="spinner"></div><h2>Pregătește-te!</h2><p class="muted">Vine prima întrebare…</p></div>`);
  }
  const now = serverNow();
  if (now < t.showAt) {
    later(t.showAt - now);
    return t.prev ? renderFeedback(t) : renderGetReady(t);
  }
  if (t.done) return renderDone();
  const mine = localStorage.getItem(answerKey(s.gameId, t.key));
  if (mine) return renderChecking(t, mine);
  return renderSelfQuestion(t);
}

function renderGetReady(t) {
  show(`ready:${session.gameId}:${t.key}`, `
    ${header()}
    <div class="card center grow">
      <p class="muted">${t.index ? `Întrebarea ${t.index + 1} în` : "Prima întrebare în"}</p>
      <div class="countdown" id="cd"></div>
      <p class="muted">${plural(session.total, "întrebare", "întrebări")} · fiecare în ritmul lui</p>
    </div>`, () => {
    const el = document.getElementById("cd");
    const tick = () => { el.textContent = Math.max(1, Math.ceil((t.showAt - serverNow()) / 1000)); };
    tick();
    timer = setInterval(tick, 200);
  });
}

function renderSelfQuestion(t) {
  show(`sq:${session.gameId}:${t.key}`, `
    <div class="qhead"><span>Întrebarea ${t.index + 1} din ${session.total}</span><span class="secs" id="secs"></span></div>
    <div class="tbar"><i id="tbar"></i></div>
    <p class="qtext">${esc(t.text)}</p>
    ${t.image ? `<img class="qimg" src="${esc(t.image)}" alt="" onerror="this.remove()">` : ""}
    ${optionsHtml(t, t.image ? " withimg" : "")}
    <p class="hint" id="qmsg"></p>`, () => {
    countdown(t.startedAt, t.time, () => pass(t));
    app.querySelectorAll(".opt").forEach((b) => b.addEventListener("click", () => answerSelf(t, b.dataset.l)));
  });
}

async function answerSelf(t, letter) {
  clearInterval(timer);
  lockButtons(letter);
  if (navigator.vibrate) navigator.vibrate(30);
  const gameId = session.gameId;
  try {
    await set(ref(db, `games/${code}/answers/${t.key}/${uid}`), { c: letter, t: serverTimestamp() });
    localStorage.setItem(answerKey(gameId, t.key), letter);
    render();
  } catch (err) {
    console.warn(err);
    const msg = document.getElementById("qmsg");
    if (msg) msg.textContent = "Prea târziu: răspunsul n-a mai fost primit.";
  }
}

// La expirarea timpului telefonul anunță singur „fără răspuns”, ca să primească imediat întrebarea următoare.
async function pass(t) {
  const gameId = session.gameId;
  const id = `${gameId}:${t.key}`;
  if (passed.has(id)) return;
  passed.add(id);
  const msg = document.getElementById("qmsg");
  if (msg) msg.textContent = "Timpul a expirat.";
  try {
    await set(ref(db, `games/${code}/answers/${t.key}/${uid}`), { c: "-", t: serverTimestamp() });
    localStorage.setItem(answerKey(gameId, t.key), "-");
  } catch (err) {
    console.warn(err);
  }
  render();
}

function renderChecking(t, mine) {
  const late = mine === "-";
  show(`chk:${session.gameId}:${t.key}`, `
    ${header()}
    <div class="card center grow${late ? " result none" : ""}">
      ${late ? `<div class="big-icon">…</div><h2>Timpul a expirat</h2>` : `<div class="badge c-${esc(mine)}">${SHAPES[mine] || ""}</div><h2>Răspuns trimis!</h2>`}
      <div class="spinner"></div>
    </div>`);
}

function renderFeedback(t) {
  const p = t.prev;
  const state = p.none ? "none" : p.ok ? "ok" : "bad";
  const title = { ok: "Corect!", bad: "Greșit", none: "N-ai răspuns" }[state];
  const detail = { ok: `<p class="pts">+${plural(p.pts, "punct", "puncte")}</p>`, bad: "<p>0 puncte la întrebarea asta.</p>", none: "<p>Timpul a expirat.</p>" }[state];
  const after = t.done ? "Ai răspuns la toate întrebările." : `Urmează întrebarea ${t.index + 1} din ${session.total}…`;
  show(`fb:${session.gameId}:${p.key}:${state}:${me.score || 0}`, `
    ${header()}
    <div class="card center grow result ${state}">
      <div class="big-icon">${state === "ok" ? "✓" : state === "bad" ? "✗" : "…"}</div>
      <h2>${title}</h2>
      ${detail}
      <div class="stats"><div><b>${me.score || 0}</b><span>puncte în total</span></div></div>
      <p class="muted">${after}</p>
    </div>`);
}

function renderDone() {
  const list = ranking(players);
  const pos = list.findIndex((p) => p.uid === uid) + 1;
  const left = list.filter((p) => (p.progress || 0) < session.total).length;
  show(`done:${me.score || 0}:${pos}:${list.length}:${left}`, `
    ${header()}
    <div class="card center grow final">
      <div class="medal">🏁</div>
      <h2>Ai terminat!</h2>
      <p class="pts">${plural(me.score || 0, "punct", "puncte")}</p>
      <p>${plural(me.correct || 0, "răspuns corect", "răspunsuri corecte")} din ${session.total}</p>
      <p class="muted">Deocamdată ești pe locul ${pos || "–"} din ${list.length}.${left ? ` Mai joacă ${plural(left, "coleg", "colegi")}.` : ""}</p>
    </div>`);
}

// ---------------------------------------------------------------- finalul (ambele moduri)

function renderFinal() {
  const list = ranking(players);
  const pos = list.findIndex((p) => p.uid === uid) + 1;
  const medal = ["", "🥇", "🥈", "🥉"][pos] || "🎉";
  show(`final:${me.score || 0}:${pos}:${list.length}`, `
    ${header()}
    <div class="card center grow final">
      <div class="medal">${medal}</div>
      <h2>${pos ? `Locul ${pos} din ${list.length}` : "Jocul s-a terminat"}</h2>
      <p class="pts">${plural(me.score || 0, "punct", "puncte")}</p>
      <p>${plural(me.correct || 0, "răspuns corect", "răspunsuri corecte")}</p>
      <p class="muted">Mulțumim că ai jucat! Cinci părți, un întreg.</p>
    </div>`);
}

function start() {
  let conn;
  try {
    conn = connect();
  } catch (err) {
    fail(err);
    return;
  }
  db = conn.db;
  onAuthStateChanged(conn.auth, (user) => {
    if (!user) {
      signInAnonymously(conn.auth).catch(fail);
      return;
    }
    if (uid === user.uid) return;
    uid = user.uid;
    setCode(codeFromUrl());
  });
}

start();
