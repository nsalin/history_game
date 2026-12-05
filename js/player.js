// Telefonul jucătorului: intră cu un nume (autentificare anonimă), răspunde, vede scorul.
import { connect, serverNow } from "./fb.js";
import { signInAnonymously, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import { ref, onValue, update, set, serverTimestamp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-database.js";
import { GAME } from "./config.js";
import { esc, plural, SHAPES } from "./ui.js";
import { ranking } from "./scoring.js";

const app = document.getElementById("app");
const NAME_KEY = "informa-quiz-nume";
let db = null;
let uid = null;
let me = null;
let meReady = false;
let session = null;
let sessionReady = false;
let players = {};
let screen = "";
let timer = null;

const answerKey = (gameId, key) => `informa-quiz-raspuns:${gameId}:${key}`;

// Redesenează doar când se schimbă ce e pe ecran (semnătura), ca să nu se piardă un clic sau textul scris.
function show(sig, html, after) {
  if (sig === screen) return;
  screen = sig;
  clearInterval(timer);
  app.innerHTML = html;
  if (after) after();
}

function explain(err) {
  const code = String((err && err.code) || "");
  const msg = String((err && err.message) || err);
  if (code === "auth/admin-restricted-operation" || code === "auth/operation-not-allowed") {
    return "Jocul nu e pregătit: în Firebase trebuie activată autentificarea anonimă (Authentication → Sign-in method → Anonymous).";
  }
  if (code === "auth/network-request-failed") return "Nu e conexiune la internet.";
  if (/permission.denied/i.test(code) || /permission.denied/i.test(msg)) {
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

function render() {
  if (!uid || !meReady || !sessionReady) {
    show("loading", `<div class="center fill"><div class="spinner"></div></div>`);
    return;
  }
  if (!me || !me.name) return renderJoin();
  const s = session || {};
  if (s.status === "question" && s.current_q) return renderQuestion(s);
  if (s.status === "locked") return renderLocked(s);
  if ((s.status === "reveal" || s.status === "leaderboard") && s.reveal) return renderResult(s);
  if (s.status === "final") return renderFinal();
  return renderWait(s);
}

function renderJoin() {
  const saved = localStorage.getItem(NAME_KEY) || "";
  show("join", `
    <div class="brand"><img src="img/logo.svg" alt=""><h1>${esc(GAME.title)}</h1></div>
    <form class="card join" id="join" autocomplete="off">
      <label for="name">Cum te cheamă?</label>
      <input id="name" maxlength="20" required value="${esc(saved)}" placeholder="Numele tău" enterkeyhint="go">
      <button class="btn big" type="submit">Intră în joc</button>
      <p class="hint" id="join-msg"></p>
    </form>`, () => {
    const form = document.getElementById("join");
    const input = document.getElementById("name");
    if (!saved) input.focus();
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = input.value.trim().replace(/\s+/g, " ").slice(0, 20);
      if (!name) return;
      const btn = form.querySelector("button");
      btn.disabled = true;
      localStorage.setItem(NAME_KEY, name);
      try {
        await update(ref(db, `players/${uid}`), { name, joinedAt: serverTimestamp() });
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

function renderQuestion(s) {
  const q = s.current_q;
  const mine = localStorage.getItem(answerKey(s.gameId, q.key));
  if (mine) return renderSent(s, mine);
  const letters = Object.values(q.letters || {});
  show(`q:${s.gameId}:${q.key}`, `
    <div class="qhead"><span>Întrebarea ${q.index + 1} din ${s.total}</span><span class="secs" id="secs"></span></div>
    <div class="tbar"><i id="tbar"></i></div>
    <p class="qtext">${esc(q.text)}</p>
    <div class="opts n${letters.length}">
      ${letters.map((l) => `<button class="opt c-${l}" data-l="${l}"><span class="shape">${SHAPES[l]}</span><span class="otext">${esc(q.options[l])}</span></button>`).join("")}
    </div>
    <p class="hint" id="qmsg"></p>`, () => {
    const secs = document.getElementById("secs");
    const bar = document.getElementById("tbar");
    const total = q.time * 1000;
    const end = (q.startedAt || serverNow()) + total;
    const tick = () => {
      const left = Math.max(0, end - serverNow());
      secs.textContent = `${Math.ceil(left / 1000)} s`;
      bar.style.width = `${(left / total) * 100}%`;
      if (left <= 0) {
        clearInterval(timer);
        lockButtons(null);
        document.getElementById("qmsg").textContent = "Timpul a expirat.";
      }
    };
    tick();
    timer = setInterval(tick, 200);
    app.querySelectorAll(".opt").forEach((b) => b.addEventListener("click", () => answer(s, q, b.dataset.l)));
  });
}

async function answer(s, q, letter) {
  lockButtons(letter);
  if (navigator.vibrate) navigator.vibrate(30);
  try {
    await set(ref(db, `answers/${q.key}/${uid}`), { c: letter, t: serverTimestamp() });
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
    onValue(ref(db, `players/${uid}`), (s) => { me = s.val(); meReady = true; render(); }, fail);
    onValue(ref(db, "session"), (s) => { session = s.val(); sessionReady = true; render(); }, fail);
    onValue(ref(db, "players"), (s) => { players = s.val() || {}; render(); }, fail);
  });
}

start();
