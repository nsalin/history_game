// Telefonul jucătorului: intră cu codul jocului și un nume (autentificare anonimă), răspunde, vede punctele.
// „În ritmul fiecăruia”: după fiecare răspuns vede dacă a fost corect (fără varianta corectă) și trece singur mai departe;
// la final poate juca din nou (în clasament contează ultima încercare). „Toți odată”: urmează ecranul mare.
// Limba ecranului (RO/EN) o alege host-ul pentru fiecare joc.
import { connect, serverNow } from "./fb.js";
import { signInAnonymously, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import { ref, onValue, update, set, serverTimestamp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-database.js";
import { GAME } from "./config.js";
import { esc, spaced, preload, SHAPES } from "./ui.js";
import { t, setLang, getLang } from "./i18n.js";
import { ranking } from "./scoring.js";

const app = document.getElementById("app");
const NAME_KEY = "informa-quiz-nume";
const LANG_KEY = "informa-quiz-limba";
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
let replayAsked = "";
const passed = new Set();

const answerKey = (gameId, attempt, key) => `informa-quiz-raspuns:${gameId}:${attempt}:${key}`;
const cleanCode = (value) => String(value || "").replace(/\s+/g, "");
const validCode = (value) => /^\d{6}$/.test(cleanCode(value));
const spinner = `<div class="center fill"><div class="spinner"></div></div>`;
const tries = (p) => (Array.isArray(p && p.tries) ? p.tries : Object.values((p && p.tries) || {}));

setLang(localStorage.getItem(LANG_KEY) === "en" ? "en" : "ro");

// Redesenează doar când se schimbă ce e pe ecran (semnătura), ca să nu se piardă un clic sau textul scris.
function show(sig, html, after) {
  const key = `${getLang()}|${sig}`;
  if (key === screen) return;
  screen = key;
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
  if (c === "auth/admin-restricted-operation" || c === "auth/operation-not-allowed") return t("explainAnon");
  if (c === "auth/network-request-failed") return t("explainNetwork");
  if (/permission.denied/i.test(c) || /permission.denied/i.test(msg)) return t("explainRules");
  return msg;
}

function fail(err) {
  console.error(err);
  show(`error:${explain(err)}`, `
    <div class="card center">
      <h2>${t("oops")}</h2>
      <p>${esc(explain(err))}</p>
      <button class="btn" id="reload">${t("reload")}</button>
    </div>`, () => { document.getElementById("reload").onclick = () => location.reload(); });
}

function header() {
  return `<div class="brand small"><img src="img/logo.svg" alt=""><span>${esc(GAME.title)}</span></div>`;
}

// limba aleasă de host pentru jucători; rămâne și pentru ecranul de cod al următorului joc
function applyLang() {
  const l = session && (session.lang === "en" || session.lang === "ro") ? session.lang : null;
  if (l && l !== getLang()) {
    setLang(l);
    localStorage.setItem(LANG_KEY, l);
  }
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
    unsubs.push(onValue(ref(db, `${base}/session`), (s) => { session = s.val(); sessionReady = true; applyLang(); render(); }, fail));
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
      <label for="code">${t("codeLabel")}</label>
      <input id="code" class="pin" inputmode="numeric" maxlength="7" required placeholder="123 456" enterkeyhint="go">
      <button class="btn big" type="submit">${t("next")}</button>
      <p class="hint" id="code-msg">${esc(msg)}</p>
    </form>`, () => {
    const input = document.getElementById("code");
    document.getElementById("codeform").addEventListener("submit", (e) => {
      e.preventDefault();
      if (!validCode(input.value)) {
        document.getElementById("code-msg").textContent = t("codeHelp");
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
  if (!session) return renderCode(t("codeNotFound", { code: spaced(code) }));
  if (!me || !me.name) {
    if (session.status === "final") return renderCode(t("codeOver", { code: spaced(code) }));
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
      <label for="name">${t("nameLabel")}</label>
      <input id="name" maxlength="20" required value="${esc(saved)}" placeholder="${esc(t("namePlaceholder"))}" enterkeyhint="go">
      <button class="btn big" type="submit">${t("join")}</button>
      <p class="hint" id="join-msg"></p>
    </form>
    <p class="hint">${t("gameLine", { code: spaced(code) })} · <button class="link" type="button" id="other">${t("otherCode")}</button></p>`, () => {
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
        document.getElementById("join-msg").textContent = t("joinFailed");
        btn.disabled = false;
      }
    });
  });
}

function renderWait(s) {
  const n = ranking(players).length;
  show(`wait:${me.name}:${n}:${s.status || ""}`, `
    ${header()}
    <div class="card center grow">
      <div class="avatar">${esc(me.name.slice(0, 1).toUpperCase())}</div>
      <h2>${esc(t("youreIn", { name: me.name }))}</h2>
      <p>${s.status === "lobby" ? t("startsSoon") : t("waitStart")}</p>
      <p class="muted">${t("inGame", { n })}</p>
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
  const mine = localStorage.getItem(answerKey(s.gameId, 1, q.key));
  if (mine) return renderSent(s, mine);
  show(`q:${s.gameId}:${q.key}`, `
    <div class="qhead"><span>${t("questionOf", { i: q.index + 1, n: s.total })}</span><span class="secs" id="secs"></span></div>
    <div class="tbar"><i id="tbar"></i></div>
    <p class="qtext">${esc(q.text)}</p>
    ${optionsHtml(q)}
    <p class="hint" id="qmsg"></p>`, () => {
    countdown(q.startedAt || serverNow(), q.time, () => { document.getElementById("qmsg").textContent = t("timeUp"); });
    app.querySelectorAll(".opt").forEach((b) => b.addEventListener("click", () => answer(s, q, b.dataset.l)));
  });
}

async function answer(s, q, letter) {
  lockButtons(letter);
  if (navigator.vibrate) navigator.vibrate(30);
  try {
    await set(ref(db, `games/${code}/answers/${q.key}/${uid}`), { c: letter, t: serverTimestamp() });
    localStorage.setItem(answerKey(s.gameId, 1, q.key), letter);
    renderSent(s, letter);
  } catch (err) {
    console.warn(err);
    const msg = document.getElementById("qmsg");
    if (msg) msg.textContent = t("tooLate");
  }
}

function renderSent(s, letter) {
  show(`sent:${s.gameId}:${s.current_q.key}`, `
    ${header()}
    <div class="card center grow">
      <div class="badge c-${esc(letter)}">${SHAPES[letter] || ""}</div>
      <h2>${t("sent")}</h2>
      <p class="muted">${t("waitTime")}</p>
    </div>`);
}

function renderLocked(s) {
  const key = s.current_q ? s.current_q.key : "";
  const mine = localStorage.getItem(answerKey(s.gameId, 1, key));
  show(`locked:${key}:${mine ? 1 : 0}`, `
    ${header()}
    <div class="card center grow">
      <div class="spinner"></div>
      <h2>${t("timeUpTitle")}</h2>
      <p class="muted">${mine ? t("calculating") : t("noAnswerHere")}</p>
    </div>`);
}

function renderResult(s) {
  const r = s.reveal;
  const mine = localStorage.getItem(answerKey(s.gameId, 1, r.key));
  const last = me.last && me.last.key === r.key ? me.last : null;
  const answered = Boolean(mine || (last && last.c));
  const ok = last ? Boolean(last.ok) : mine === r.correct;
  const pts = last ? last.pts || 0 : 0;
  const state = !answered ? "none" : ok ? "ok" : "bad";
  const list = ranking(players);
  const pos = list.findIndex((p) => p.uid === uid) + 1;
  const options = (s.current_q && s.current_q.options) || {};
  const title = { ok: t("correct"), bad: t("wrong"), none: t("noAnswer") }[state];
  show(`res:${r.key}:${state}:${pts}:${me.score || 0}:${pos}:${list.length}`, `
    ${header()}
    <div class="card center grow result ${state}">
      <div class="big-icon">${state === "ok" ? "✓" : state === "bad" ? "✗" : "…"}</div>
      <h2>${title}</h2>
      ${state === "ok" ? `<p class="pts">${t("plusPoints", { n: pts })}</p>` : `<p>${t("correctWas", { l: esc(r.correct), text: esc(options[r.correct] || "") })}</p>`}
      <div class="stats">
        <div><b>${me.score || 0}</b><span>${t("points")}</span></div>
        <div><b>${pos || "–"}</b><span>${t("placeOf", { n: list.length })}</span></div>
      </div>
    </div>`);
}

// ---------------------------------------------------------------- „în ritmul fiecăruia”

function renderSelf() {
  const s = session;
  if (s.status === "lobby") return renderWait(s);
  const tn = turn;
  if (!tn) {
    return show("self-wait", `
      ${header()}
      <div class="card center grow"><div class="spinner"></div><h2>${t("getReady")}</h2><p class="muted">${t("firstComing")}</p></div>`);
  }
  const attempt = tn.attempt || 1;
  const now = serverNow();
  preload(tn.image); // întrebarea următoare sosește cu 2-3 secunde înainte, cât e afișat rezultatul sau numărătoarea
  if (now < tn.showAt) {
    later(tn.showAt - now);
    return tn.prev ? renderFeedback(tn) : renderGetReady(tn);
  }
  if (tn.done) {
    return replayAsked === `${s.gameId}:${attempt}` ? renderPreparing() : renderDone(tn);
  }
  const mine = localStorage.getItem(answerKey(s.gameId, attempt, tn.key));
  if (mine) return renderChecking(tn, mine);
  return renderSelfQuestion(tn);
}

function renderGetReady(tn) {
  show(`ready:${session.gameId}:${tn.attempt || 1}:${tn.key}`, `
    ${header()}
    <div class="card center grow">
      <p class="muted">${tn.index ? t("questionIn", { i: tn.index + 1 }) : t("firstIn")}</p>
      <div class="countdown" id="cd"></div>
      <p class="muted">${t("selfSub", { n: session.total })}</p>
    </div>`, () => {
    const el = document.getElementById("cd");
    const tick = () => { el.textContent = Math.max(1, Math.ceil((tn.showAt - serverNow()) / 1000)); };
    tick();
    timer = setInterval(tick, 200);
  });
}

function renderSelfQuestion(tn) {
  show(`sq:${session.gameId}:${tn.attempt || 1}:${tn.key}`, `
    <div class="qhead"><span>${t("questionOf", { i: tn.index + 1, n: session.total })}</span><span class="secs" id="secs"></span></div>
    <div class="tbar"><i id="tbar"></i></div>
    <p class="qtext">${esc(tn.text)}</p>
    ${tn.image ? `<div class="qbox"><img src="${esc(tn.image)}" alt="" onerror="this.parentNode.remove()"></div>` : ""}
    ${optionsHtml(tn, tn.image ? " withimg" : "")}
    <p class="hint" id="qmsg"></p>`, () => {
    countdown(tn.startedAt, tn.time, () => pass(tn));
    app.querySelectorAll(".opt").forEach((b) => b.addEventListener("click", () => answerSelf(tn, b.dataset.l)));
  });
}

async function answerSelf(tn, letter) {
  clearInterval(timer);
  lockButtons(letter);
  if (navigator.vibrate) navigator.vibrate(30);
  const gameId = session.gameId;
  try {
    await set(ref(db, `games/${code}/answers/${tn.key}/${uid}`), { c: letter, t: serverTimestamp() });
    localStorage.setItem(answerKey(gameId, tn.attempt || 1, tn.key), letter);
    render();
  } catch (err) {
    console.warn(err);
    const msg = document.getElementById("qmsg");
    if (msg) msg.textContent = t("tooLate");
  }
}

// La expirarea timpului telefonul anunță singur „fără răspuns”, ca să primească imediat întrebarea următoare.
async function pass(tn) {
  const gameId = session.gameId;
  const id = `${gameId}:${tn.attempt || 1}:${tn.key}`;
  if (passed.has(id)) return;
  passed.add(id);
  const msg = document.getElementById("qmsg");
  if (msg) msg.textContent = t("timeUp");
  try {
    await set(ref(db, `games/${code}/answers/${tn.key}/${uid}`), { c: "-", t: serverTimestamp() });
    localStorage.setItem(answerKey(gameId, tn.attempt || 1, tn.key), "-");
  } catch (err) {
    console.warn(err);
  }
  render();
}

function renderChecking(tn, mine) {
  const late = mine === "-";
  show(`chk:${session.gameId}:${tn.attempt || 1}:${tn.key}`, `
    ${header()}
    <div class="card center grow${late ? " result none" : ""}">
      ${late ? `<div class="big-icon">…</div><h2>${t("timeUpTitle")}</h2>` : `<div class="badge c-${esc(mine)}">${SHAPES[mine] || ""}</div><h2>${t("sent")}</h2>`}
      <div class="spinner"></div>
    </div>`);
}

function renderFeedback(tn) {
  const p = tn.prev;
  const state = p.none ? "none" : p.ok ? "ok" : "bad";
  const title = { ok: t("correct"), bad: t("wrong"), none: t("noAnswer") }[state];
  const detail = { ok: `<p class="pts">${t("plusPoints", { n: p.pts })}</p>`, bad: `<p>${t("zeroHere")}</p>`, none: `<p>${t("timeUp")}</p>` }[state];
  const after = tn.done ? t("allAnswered") : t("upNext", { i: tn.index + 1, n: session.total });
  show(`fb:${session.gameId}:${tn.attempt || 1}:${p.key}:${state}:${me.score || 0}`, `
    ${header()}
    <div class="card center grow result ${state}">
      <div class="big-icon">${state === "ok" ? "✓" : state === "bad" ? "✗" : "…"}</div>
      <h2>${title}</h2>
      ${detail}
      <div class="stats"><div><b>${me.score || 0}</b><span>${t("totalPoints")}</span></div></div>
      <p class="muted">${after}</p>
    </div>`);
}

function renderDone(tn) {
  const list = ranking(players);
  const pos = list.findIndex((p) => p.uid === uid) + 1;
  const left = list.filter((p) => (p.progress || 0) < session.total).length;
  const attempt = tn.attempt || 1;
  const before = tries(me);
  show(`done:${attempt}:${me.score || 0}:${pos}:${list.length}:${left}`, `
    ${header()}
    <div class="card center grow final">
      <div class="medal">🏁</div>
      <h2>${t("done")}</h2>
      <p class="pts">${t("pointsN", { n: me.score || 0 })}</p>
      <p>${t("correctOfTotal", { c: me.correct || 0, n: session.total })}</p>
      <p class="muted">${t("placeSoFar", { pos: pos || "–", n: list.length })} ${left ? t("othersPlaying", { n: left }) : t("podiumSoon")}</p>
      ${attempt > 1 ? `<p class="muted">${t("attemptLine", { n: attempt, before: before.join(", ") })}</p>` : ""}
      <button class="btn big again" id="again">${t("playAgain")} ↻</button>
      <p class="hint" id="again-msg"></p>
    </div>`, () => {
    document.getElementById("again").onclick = () => playAgain(tn);
  });
}

// „Joacă din nou”: telefonul răspunde la ecranul de final (cheia „again”), iar host-ul pornește o nouă încercare.
async function playAgain(tn) {
  const id = `${session.gameId}:${tn.attempt || 1}`;
  replayAsked = id;
  render();
  try {
    await set(ref(db, `games/${code}/answers/${tn.key}/${uid}`), { c: "-", t: serverTimestamp() });
  } catch (err) {
    console.warn(err);
    if (replayAsked === id) replayAsked = "";
    render();
    const msg = document.getElementById("again-msg");
    if (msg) msg.textContent = t("replayFailed");
  }
}

function renderPreparing() {
  show(`prep:${session.gameId}:${replayAsked}`, `
    ${header()}
    <div class="card center grow"><div class="spinner"></div><h2>${t("getReady")}</h2><p class="muted">${t("preparing")}</p></div>`);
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
      <h2>${pos ? t("placeOfN", { pos, n: list.length }) : t("gameOver")}</h2>
      <p class="pts">${t("pointsN", { n: me.score || 0 })}</p>
      <p>${t("correctN", { n: me.correct || 0 })}</p>
      <p class="muted">${t("thanks")}</p>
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
