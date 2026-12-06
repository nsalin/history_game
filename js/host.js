// Ecranul host-ului (proiectorul): contul, întrebările, jocurile (fiecare cu codul lui), lobby-ul, jocul și rezultatele.
// Două moduri: „în ritmul fiecăruia” (fiecare telefon trece singur la întrebarea următoare, pe proiector e clasamentul live)
// și „toți odată” (întrebarea apare pe proiector, iar host-ul trece la următoarea cu Spațiu).
// Textele sunt în limba host-ului (RO/EN); limba jucătorilor se alege separat, pentru fiecare joc.
import { connect, serverNow, EMU } from "./fb.js";
import { signInWithEmailAndPassword, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import { ref, onValue, get, update, serverTimestamp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-database.js";
import { GAME } from "./config.js";
import { esc, spaced, preload, SHAPES } from "./ui.js";
import { t, setLang, getLang, locale, LANGS } from "./i18n.js";
import { points, ranking } from "./scoring.js";
import { rowsFromUrl, rowsFromFile, normalize } from "./questions.js";
import { exportResults } from "./results.js";
import { SelfEngine } from "./selfplay.js";

const root = document.getElementById("app");
const SHEET_KEY = "informa-quiz-host-foaie";
const QUIZ_KEY = "informa-quiz-host-intrebari"; // ultimele întrebări încărcate, cu răspunsuri: rămân doar pe laptopul host-ului
const EMAIL_KEY = "informa-quiz-host-email";
const MODE_KEY = "informa-quiz-host-mod";
const LANG_KEY = "informa-quiz-host-limba"; // limba ecranului host-ului
const PLANG_KEY = "informa-quiz-host-limba-jucatori"; // limba jucătorilor pentru jocurile noi
const OPEN_KEY = "informa-quiz-host-cod"; // în sessionStorage: jocul afișat în această filă, redeschis după o reîncărcare
const COLORS = ["#F08A24", "#E63946", "#1FA187", "#9B5DE5", "#3A86FF"];

let auth = null;
let db = null;
let user = null;
let isHost = false;
let access = ""; // "checking" | "host" | "not-host" | "no-rules"
let loaded = { questions: [], errors: [], settings: {}, source: "" };
let myGames = {};
let stopMyGames = null;
let reopenCode = sessionStorage.getItem(OPEN_KEY);
const engines = new Map(); // jocurile „în ritmul fiecăruia” punctate de această filă

let game = null; // jocul afișat: { code, mode, quiz, session, players, qIndex, unsubs }
let phase = "setup";
// modul „toți odată”
let timer = null;
let stopAnswers = null;
let live = {};
let ending = false;
let qStart = 0;

const gpath = (path) => `games/${game.code}/${path}`;
const total = () => game.quiz.questions.length;
const langOf = (value) => (LANGS.includes(value) ? value : "ro");
const modeName = (mode) => t(mode === "self" ? "modeSelf" : "modeSync");
const stateName = (state) => ({ lobby: t("stLobby"), live: t("stLive"), final: t("stFinal") })[state] || state || "";
const playersLang = () => langOf(localStorage.getItem(PLANG_KEY));
const fail = (key, err) => t(key, { msg: (err && (err.code || err.message)) || String(err) });

setLang(langOf(localStorage.getItem(LANG_KEY)));

function toast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { el.hidden = true; }, 6000);
}

function stopTimers() {
  clearInterval(timer);
  timer = null;
  if (stopAnswers) {
    stopAnswers();
    stopAnswers = null;
  }
}

function colorFor(id) {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return COLORS[h % COLORS.length];
}

function keepAwake() {
  if (navigator.wakeLock) navigator.wakeLock.request("screen").catch(() => {});
}

function qrSvg(text) {
  const qr = window.qrcode(0, "M");
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: 8, margin: 2, scalable: true });
}

function joinUrl(code) {
  const u = new URL(".", location.href);
  u.search = `?g=${code}${EMU ? "&emu" : ""}`;
  return u.href;
}

function siteLabel() {
  const u = new URL(".", location.href);
  return `${u.host}${u.pathname}`.replace(/\/$/, "");
}

function newCode() {
  const n = new Uint32Array(1);
  crypto.getRandomValues(n);
  return String(100000 + (n[0] % 900000));
}

// comutatorul RO | EN; attr deosebește comutatoarele (limba host-ului, limba jucătorilor)
function langSwitch(current, attr, label) {
  return `<span class="langs" role="group" aria-label="${esc(label)}">${LANGS.map((l) => `
    <button type="button" class="${l === current ? "on" : ""}" data-${attr}="${l}">${l.toUpperCase()}</button>`).join("")}</span>`;
}

function markLang(attr, value) {
  root.querySelectorAll(`[data-${attr}]`).forEach((b) => b.classList.toggle("on", b.dataset[attr] === value));
}

// ---------------------------------------------------------------- pregătirea

function setupView() {
  closeGame();
  sessionStorage.removeItem(OPEN_KEY);
  phase = "setup";
  root.className = "setup";
  root.innerHTML = `
    <header class="top">
      <img src="img/logo.svg" alt="">
      <h1>${esc(GAME.title)}</h1>
      <span class="tag">${t("hostScreen")}${EMU ? " · emulator" : ""}</span>
      ${langSwitch(getLang(), "hlang", "Limba ecranului / Screen language")}
    </header>
    <section class="card">
      <h2><span class="num">1</span>${t("cardAccount")}</h2>
      <div id="auth"></div>
    </section>
    <section class="card">
      <h2><span class="num">2</span>${t("cardQuestions")}</h2>
      <form class="row" id="url-form">
        <input id="url" type="url" placeholder="${esc(t("sheetPlaceholder"))}" value="${esc(localStorage.getItem(SHEET_KEY) || "")}">
        <button class="btn" type="submit">${t("load")}</button>
      </form>
      <label class="file">${t("fileLabel")}<input id="file" type="file" accept=".xlsx,.xls,.csv"></label>
      <div id="qs"></div>
    </section>
    <section class="card">
      <h2><span class="num">3</span>${t("cardNew")}</h2>
      <div id="create"></div>
    </section>
    <section class="card">
      <h2><span class="num">4</span>${t("cardGames")}</h2>
      <div id="games"></div>
    </section>`;
  root.querySelectorAll("[data-hlang]").forEach((b) => { b.onclick = () => setHostLang(b.dataset.hlang); });
  document.getElementById("url-form").addEventListener("submit", (e) => {
    e.preventDefault();
    loadUrl(document.getElementById("url").value);
  });
  document.getElementById("file").addEventListener("change", (e) => {
    if (e.target.files[0]) loadFile(e.target.files[0]);
  });
  renderAuth();
  renderQuestions();
  renderCreate();
  renderGames();
}

// Limba ecranului host-ului: din comutator sau din foaie. Ecranul de pregătire se redesenează imediat.
function setHostLang(value) {
  const l = langOf(value);
  localStorage.setItem(LANG_KEY, l);
  if (l === getLang()) return;
  setLang(l);
  if (phase === "setup") setupView();
}

function renderAuth() {
  const el = document.getElementById("auth");
  if (!el) return;
  if (!user) {
    if (el.querySelector("#login")) return; // nu șterge ce s-a scris deja în formular
    el.innerHTML = `
      <form class="row" id="login">
        <input id="email" type="email" autocomplete="username" placeholder="${esc(t("emailPlaceholder"))}" required value="${esc(localStorage.getItem(EMAIL_KEY) || "")}">
        <input id="pass" type="password" autocomplete="current-password" placeholder="${esc(t("passPlaceholder"))}" required>
        <button class="btn" type="submit">${t("signIn")}</button>
      </form>
      <p class="muted">${t("authHint")}</p>`;
    el.querySelector("#login").addEventListener("submit", signIn);
    return;
  }
  const status = {
    checking: `<p class="muted">${t("checking")}</p>`,
    host: `<p class="ok">${t("isHost")}</p>`,
    "no-rules": `<div class="warn"><p>${t("noRules")}</p></div>`,
    "not-host": `
      <div class="warn">
        <p>${t("notHost")}</p>
        <p class="uid"><code>${esc(user.uid)}</code> <button class="btn small" id="copy">${t("copy")}</button></p>
      </div>`,
  }[access] || "";
  el.innerHTML = `<p>${t("signedIn")} <b>${esc(user.email || user.uid)}</b> <button class="link" id="out">${t("signOut")}</button></p>${status}`;
  el.querySelector("#out").onclick = () => signOut(auth);
  const copy = el.querySelector("#copy");
  if (copy) copy.onclick = () => navigator.clipboard && navigator.clipboard.writeText(user.uid).then(() => toast(t("uidCopied")));
}

async function signIn(e) {
  e.preventDefault();
  const form = e.currentTarget;
  const email = form.querySelector("#email").value.trim();
  const pass = form.querySelector("#pass").value;
  const btn = form.querySelector("button");
  btn.disabled = true;
  localStorage.setItem(EMAIL_KEY, email);
  try {
    await signInWithEmailAndPassword(auth, email, pass);
  } catch (err) {
    toast(t("authErrors")[err.code] || t("authFailed", { code: err.code || err.message }));
    btn.disabled = false;
  }
}

// Lista host-urilor stă în baza de date (hosts/{uid}) și se completează din Firebase Console; fiecare cont își vede doar intrarea lui.
async function checkAccess(u) {
  access = "checking";
  renderAuth();
  renderCreate();
  let result;
  try {
    result = (await get(ref(db, `hosts/${u.uid}`))).exists() ? "host" : "not-host";
  } catch {
    result = "no-rules";
  }
  if (user !== u) return;
  access = result;
  isHost = result === "host";
  renderAuth();
  renderCreate();
  renderGames();
  if (isHost) watchMyGames();
}

function renderQuestions() {
  const el = document.getElementById("qs");
  if (!el) return;
  const { questions, errors, source } = loaded;
  if (!questions.length && !errors.length) {
    el.innerHTML = `<p class="muted">${t("columnsHint")}</p>`;
    return;
  }
  el.innerHTML = `
    ${errors.length ? `<div class="warn"><p><b>${t("problemsN", { n: errors.length })}:</b></p><ul>${errors.map((e) => `<li>${esc(e)}</li>`).join("")}</ul></div>` : ""}
    ${questions.length ? `
      <p class="ok">${esc(t("loadedFrom", { n: questions.length, source }))}</p>
      <table class="preview">
        <thead><tr><th>#</th><th>${t("thQuestion")}</th><th>${t("thCorrect")}</th><th>${t("thTime")}</th><th>${t("thImage")}</th></tr></thead>
        <tbody>${questions.map((q, i) => `
          <tr><td>${i + 1}</td><td>${esc(q.text)}</td>
          <td><span class="pill c-${q.correct}">${q.correct}</span> ${esc(q.options[q.correct])}</td>
          <td>${q.time} s</td><td>${q.image ? `<img class="thumb" src="${esc(q.image)}" alt="">` : "—"}</td></tr>`).join("")}
        </tbody>
      </table>` : ""}`;
}

function remember(kind) {
  if (loaded.questions.length) {
    localStorage.setItem(QUIZ_KEY, JSON.stringify({ kind, source: loaded.source, questions: loaded.questions }));
  }
}

// Limbile scrise în foaie se aplică la o încărcare făcută de host (nu la recitirea automată de la pornirea paginii).
function applySettings(settings) {
  if (settings && settings.playerLang) localStorage.setItem(PLANG_KEY, settings.playerLang);
  if (settings && settings.hostLang && settings.hostLang !== getLang()) {
    setHostLang(settings.hostLang);
    return true;
  }
  return false;
}

function showLoaded(quiet) {
  if (!quiet && applySettings(loaded.settings)) return;
  renderQuestions();
  renderCreate();
}

// quiet: la pornirea paginii, dacă foaia nu se poate reciti, rămân întrebările încărcate ultima dată
async function loadUrl(url, quiet = false) {
  const value = String(url || "").trim();
  if (!value) return;
  localStorage.setItem(SHEET_KEY, value);
  const el = document.getElementById("qs");
  if (el && !quiet) el.innerHTML = `<p class="muted">${t("loading")}</p>`;
  try {
    loaded = { ...normalize(await rowsFromUrl(value)), source: t("sheetSource") };
    remember("url");
  } catch (err) {
    if (quiet && loaded.questions.length) {
      toast(t("rereadFailed", { msg: err.message }));
      return;
    }
    loaded = { questions: [], errors: [err.message], settings: {}, source: "" };
  }
  showLoaded(quiet);
}

async function loadFile(file) {
  try {
    loaded = { ...normalize(await rowsFromFile(file)), source: file.name };
    remember("file");
  } catch (err) {
    loaded = { questions: [], errors: [t("fileFailed", { msg: err.message })], settings: {}, source: "" };
  }
  showLoaded(false);
}

function restoreQuestions() {
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(QUIZ_KEY));
  } catch {
    saved = null;
  }
  if (saved && Array.isArray(saved.questions) && saved.questions.length) {
    loaded = { questions: saved.questions, errors: [], settings: {}, source: saved.source || "" };
    renderQuestions();
    renderCreate();
  }
  const url = localStorage.getItem(SHEET_KEY);
  if (url && (!saved || saved.kind === "url")) loadUrl(url, true);
}

function renderCreate() {
  const el = document.getElementById("create");
  if (!el) return;
  const mode = localStorage.getItem(MODE_KEY) === "sync" ? "sync" : "self";
  const ready = isHost && loaded.questions.length > 0;
  el.innerHTML = `
    <div class="modes">
      <label class="mode"><input type="radio" name="mode" value="self" ${mode === "self" ? "checked" : ""}>
        <b>${t("modeSelf")}</b><span>${t("modeSelfDesc")}</span></label>
      <label class="mode"><input type="radio" name="mode" value="sync" ${mode === "sync" ? "checked" : ""}>
        <b>${t("modeSync")}</b><span>${t("modeSyncDesc")}</span></label>
    </div>
    <div class="plang"><span>${t("playersLang")}:</span>${langSwitch(playersLang(), "plang", t("playersLang"))}</div>
    <button class="btn big" id="new" ${ready ? "" : "disabled"}>${t("create")}</button>
    <p class="muted">${!isHost ? t("needAccount") : !loaded.questions.length ? t("needQuestions") : t("createHint")}</p>`;
  el.querySelectorAll("input[name=mode]").forEach((r) => {
    r.onchange = () => localStorage.setItem(MODE_KEY, r.value);
  });
  el.querySelectorAll("[data-plang]").forEach((b) => {
    b.onclick = () => {
      localStorage.setItem(PLANG_KEY, b.dataset.plang);
      markLang("plang", b.dataset.plang);
    };
  });
  el.querySelector("#new").onclick = () => createGame(el.querySelector("input[name=mode]:checked").value);
}

function renderGames() {
  const el = document.getElementById("games");
  if (!el) return;
  if (!isHost) {
    el.innerHTML = `<p class="muted">${t("gamesNeedHost")}</p>`;
    return;
  }
  const list = Object.entries(myGames).sort((a, b) => (b[1].createdAt || 0) - (a[1].createdAt || 0));
  if (!list.length) {
    el.innerHTML = `<p class="muted">${t("noGames")}</p>`;
    return;
  }
  const when = (ms) => (ms ? new Date(ms).toLocaleString(locale(), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
  el.innerHTML = `<ul class="games">${list.map(([code, g]) => {
    const e = engines.get(code);
    const here = e && e !== "loading" && !e.stopped;
    return `
      <li data-code="${esc(code)}">
        <span class="gcode">${esc(spaced(code))}</span>
        <span class="ginfo">${esc(modeName(g.mode))} · ${t("questionsN", { n: g.total || 0 })} · ${esc(String(g.lang || "ro").toUpperCase())}
          <span class="muted">· ${esc(when(g.createdAt))}${here ? ` · ${t("scoredHere")}` : ""}</span></span>
        <span class="st st-${esc(g.status || "")}">${esc(stateName(g.status))}</span>
        <span class="gact">
          <button class="btn small" data-open="${esc(code)}">${t("open")}</button>
          <button class="btn small ghost" data-export="${esc(code)}">${t("results")}</button>
          <button class="btn small ghost" data-del="${esc(code)}">${t("remove")}</button>
        </span>
      </li>`;
  }).join("")}</ul>`;
  el.querySelectorAll("[data-open]").forEach((b) => { b.onclick = () => openGame(b.dataset.open); });
  el.querySelectorAll("[data-export]").forEach((b) => { b.onclick = () => exportGame(b.dataset.export); });
  el.querySelectorAll("[data-del]").forEach((b) => { b.onclick = () => deleteGame(b.dataset.del); });
}

function watchMyGames() {
  if (stopMyGames || !user) return;
  stopMyGames = onValue(ref(db, `hostGames/${user.uid}`), (s) => {
    myGames = s.val() || {};
    renderGames();
    resumeEngines();
    if (reopenCode) {
      const code = reopenCode;
      reopenCode = null;
      if (myGames[code] && myGames[code].status !== "final" && phase === "setup") openGame(code);
    }
  }, (err) => {
    stopMyGames = null;
    toast(fail("gamesReadFailed", err));
  });
}

function signedOut() {
  if (stopMyGames) stopMyGames();
  stopMyGames = null;
  myGames = {};
  for (const e of engines.values()) if (e !== "loading") e.stop();
  engines.clear();
  if (phase !== "setup") setupView();
}

// Jocurile „în ritmul fiecăruia” au nevoie de o pagină de host deschisă: ea punctează răspunsurile și trimite întrebările.
function resumeEngines() {
  for (const [code, g] of Object.entries(myGames)) {
    if (g.mode === "self" && g.status === "live") ensureEngine(code);
  }
}

async function ensureEngine(code, quiz) {
  const current = engines.get(code);
  if (current && (current === "loading" || !current.stopped)) return;
  engines.set(code, "loading");
  try {
    const q = quiz || (await get(ref(db, `games/${code}/quiz`))).val();
    if (!q || !user) {
      engines.delete(code);
      return;
    }
    engines.set(code, new SelfEngine(db, code, q).start());
  } catch (err) {
    engines.delete(code);
    console.error(err);
  }
}

// ---------------------------------------------------------------- jocurile

async function createGame(mode) {
  const btn = document.getElementById("new");
  if (btn) btn.disabled = true;
  const questions = loaded.questions;
  const lang = playersLang();
  try {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const code = newCode();
      if ((await get(ref(db, `games/${code}/session`))).exists()) continue;
      await update(ref(db), {
        [`games/${code}`]: {
          host: user.uid,
          createdAt: serverTimestamp(),
          mode,
          quiz: { source: loaded.source, questions },
          session: { status: "lobby", mode, lang, total: questions.length, gameId: `${code}-${Date.now().toString(36)}` },
        },
        [`hostGames/${user.uid}/${code}`]: { createdAt: serverTimestamp(), mode, lang, total: questions.length, source: loaded.source, status: "lobby" },
      });
      await openGame(code);
      return;
    }
    toast(t("noFreeCode"));
  } catch (err) {
    toast(fail("createFailed", err));
  }
  if (btn) btn.disabled = false;
}

async function openGame(code) {
  closeGame();
  phase = "opening";
  root.className = "setup";
  root.innerHTML = `<div class="center fill"><div class="spinner"></div></div>`;
  let data = null;
  try {
    data = (await get(ref(db, `games/${code}`))).val();
  } catch (err) {
    toast(fail("openFailed", err));
    setupView();
    return;
  }
  if (!data || !data.quiz || !data.session) {
    toast(t("gameGone", { code: spaced(code) }));
    setupView();
    return;
  }
  const g = {
    code, mode: data.mode || data.session.mode || "sync", quiz: data.quiz, session: data.session,
    players: data.players || {}, qIndex: data.session.qIndex ?? 0, unsubs: [],
  };
  game = g;
  sessionStorage.setItem(OPEN_KEY, code);
  if (g.mode === "self" && data.session.status !== "final") await ensureEngine(code, data.quiz);
  else if (data.session.status !== "final") preload(...Object.values(data.quiz.questions || {}).map((q) => q && q.image));
  if (game !== g) return;
  g.unsubs.push(onValue(ref(db, `games/${code}/session`), (s) => { if (game === g) onSession(s.val()); }));
  g.unsubs.push(onValue(ref(db, `games/${code}/players`), (s) => { if (game === g) onPlayers(s.val() || {}); }));
  keepAwake();
  route();
}

function closeGame() {
  stopTimers();
  if (game) game.unsubs.forEach((u) => u());
  game = null;
}

function route() {
  const s = game.session;
  if (s.status === "lobby") lobbyView();
  else if (s.status === "final") finalView();
  else if (game.mode === "self") boardView();
  else resumeSync();
}

function onSession(s) {
  if (!s) {
    toast(t("gameDeleted"));
    setupView();
    return;
  }
  game.session = s;
  if (phase === "lobby") markLang("glang", langOf(s.lang));
  if (game.mode !== "self") return;
  if (s.status === "final" && phase !== "final") finalView();
  else if (s.status === "playing" && phase === "lobby") boardView();
}

function onPlayers(players) {
  game.players = players;
  if (phase === "lobby") renderNames();
  else if (phase === "board") renderBoard();
  else if (phase === "question") updateAnswerCount();
  else if (phase === "leaderboard") renderLeaderboard();
  else if (phase === "final") renderFinal();
}

async function exportGame(code) {
  try {
    const v = (await get(ref(db, `games/${code}`))).val();
    if (!v || !v.quiz) {
      toast(t("gameMissing"));
      return;
    }
    exportResults({
      code, mode: v.mode, lang: v.session && v.session.lang, createdAt: v.createdAt, source: v.quiz.source || "",
      questions: v.quiz.questions || [], players: v.players || {}, results: v.results || {}, history: v.history || {},
    });
  } catch (err) {
    toast(fail("exportFailed", err));
  }
}

async function deleteGame(code) {
  if (!confirm(t("confirmDelete", { code: spaced(code) }))) return;
  const e = engines.get(code);
  if (e && e !== "loading") e.stop();
  engines.delete(code);
  try {
    await update(ref(db), { [`games/${code}`]: null, [`hostGames/${user.uid}/${code}`]: null });
  } catch (err) {
    toast(fail("deleteFailed", err));
  }
}

// ---------------------------------------------------------------- lobby

function lobbyView() {
  phase = "lobby";
  stopTimers();
  root.className = "screen lobby";
  root.innerHTML = `
    <div class="lobby-left">
      <div class="brand"><img src="img/logo.svg" alt=""><h1>${esc(GAME.title)}</h1></div>
      <p class="lead">${t("joinFromPhone")}</p>
      <div class="qr">${qrSvg(joinUrl(game.code))}</div>
      <p class="url">${esc(siteLabel())}</p>
      <p class="lead">${t("gameCode")}</p>
      <p class="gpin">${spaced(game.code)}</p>
    </div>
    <div class="lobby-right">
      <div class="lobby-top">
        <p class="modetag">${esc(modeName(game.mode))} · ${t("questionsN", { n: total() })}</p>
        <div class="plang-lobby"><span>${t("playersLang")}:</span>${langSwitch(langOf(game.session.lang), "glang", t("playersLang"))}</div>
      </div>
      <h2 id="count"></h2>
      <ul class="names" id="names"></ul>
      <div class="actions">
        <button class="btn ghost" id="back">${t("back")}</button>
        <button class="btn big" id="go">${t("start")}</button><span class="key">${t("spaceKey")}</span>
      </div>
    </div>`;
  root.querySelector("#go").onclick = startGame;
  root.querySelector("#back").onclick = setupView;
  root.querySelectorAll("[data-glang]").forEach((b) => { b.onclick = () => setGameLang(b.dataset.glang); });
  renderNames();
}

// Limba jucătorilor se poate schimba din lobby: telefoanele trec pe loc pe noua limbă.
async function setGameLang(value) {
  const lang = langOf(value);
  markLang("glang", lang);
  try {
    await update(ref(db), { [gpath("session/lang")]: lang, [`hostGames/${user.uid}/${game.code}/lang`]: lang });
  } catch (err) {
    toast(fail("langFailed", err));
  }
}

function renderNames() {
  const names = document.getElementById("names");
  if (!names) return;
  const list = ranking(game.players).sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0));
  document.getElementById("count").textContent = list.length ? t("playersN", { n: list.length }) : t("waitingPlayers");
  names.innerHTML = list.map((p) => `
    <li style="--c:${colorFor(p.uid)}">${esc(p.name)}<button class="kick" data-uid="${esc(p.uid)}" title="${esc(t("kick"))}">×</button></li>`).join("");
  names.querySelectorAll(".kick").forEach((b) => {
    b.onclick = () => update(ref(db, gpath("players")), { [b.dataset.uid]: null }).catch((err) => toast(err.message));
  });
}

function startGame() {
  if (!game || phase !== "lobby") return;
  if (game.mode === "self") startSelf();
  else startQuestion(0);
}

// ---------------------------------------------------------------- „în ritmul fiecăruia”

async function startSelf() {
  phase = "starting";
  try {
    await ensureEngine(game.code, game.quiz);
    await update(ref(db), {
      [gpath("session/status")]: "playing",
      [gpath("session/startedAt")]: serverTimestamp(),
      [`hostGames/${user.uid}/${game.code}/status`]: "live",
    });
  } catch (err) {
    phase = "lobby";
    toast(fail("startFailed", err));
    return;
  }
  boardView();
}

function boardView() {
  phase = "board";
  stopTimers();
  root.className = "screen board live";
  root.innerHTML = `
    <header class="qtop">
      <span class="qnum">${esc(modeName("self"))} · ${t("questionsN", { n: total() })}</span>
      <span class="answers" id="done"></span>
      <span class="join-mini"><span>${t("lateJoin", { code: spaced(game.code) })}</span><span class="qr mini">${qrSvg(joinUrl(game.code))}</span></span>
    </header>
    <h1 class="board-title">${t("liveBoard")}</h1>
    <ol class="board-list" id="live"></ol>
    <p class="muted center" id="more"></p>
    <p class="bhint" id="bhint"></p>
    <footer class="actions">
      <button class="btn ghost" id="back">${t("back")}</button>
      <button class="btn ghost" id="end">${t("endGame")}</button>
    </footer>`;
  root.querySelector("#back").onclick = setupView;
  root.querySelector("#end").onclick = () => {
    if (allFinished() || confirm(t("confirmEnd"))) endSelf();
  };
  renderBoard();
}

// Toți jucătorii au ajuns la final (cine apasă „Joacă din nou” redevine „în joc” până termină iar).
function allFinished() {
  const list = ranking(game.players);
  return list.length > 0 && list.every((p) => (p.progress || 0) >= total());
}

function renderBoard() {
  const el = document.getElementById("live");
  if (!el) return;
  const list = ranking(game.players);
  const n = total();
  const step = (p) => Math.min(p.progress || 0, n);
  const before = (p) => (Array.isArray(p.tries) ? p.tries : Object.values(p.tries || {})).join(", ");
  const finished = list.filter((p) => step(p) >= n).length;
  const ready = allFinished();
  document.getElementById("done").innerHTML = list.length ? t("finishedOf", { done: finished, n: list.length }) : t("waitingPlayers");
  const hint = document.getElementById("bhint");
  hint.classList.toggle("go", ready);
  hint.innerHTML = ready ? t("allDoneHint", { key: `<span class="key">${t("spaceKey")}</span>` }) : t("boardHint");
  document.getElementById("end").className = ready ? "btn" : "btn ghost";
  el.innerHTML = list.slice(0, 8).map((p, k) => `
    <li><span class="pos">${k + 1}</span>
      <span class="name">${esc(p.name)}${(p.attempt || 1) > 1 ? `<small class="tries">${esc(t("attemptInfo", { n: p.attempt, before: before(p) }))}</small>` : ""}</span>
      <span class="prog"><i style="width:${Math.round((100 * step(p)) / n)}%"></i></span>
      <span class="qn">${step(p)}/${n}</span><span class="score">${p.score}</span></li>`).join("");
  document.getElementById("more").textContent = list.length > 8 ? t("andMore", { n: list.length - 8 }) : "";
}

async function endSelf() {
  try {
    await update(ref(db), {
      [gpath("session/status")]: "final",
      [gpath("session/finishedAt")]: serverTimestamp(),
      [`hostGames/${user.uid}/${game.code}/status`]: "final",
    });
  } catch (err) {
    toast(fail("endFailed", err));
  }
}

// ---------------------------------------------------------------- „toți odată”

function tilesHtml(q) {
  return q.letters.map((l) => `
    <div class="tile c-${l}" data-l="${l}"><span class="shape">${SHAPES[l]}</span><span class="ttext">${esc(q.options[l])}</span><span class="count"></span></div>`).join("");
}

function questionView(q, i) {
  phase = "question";
  root.className = `screen question${q.image ? "" : " noimg"}`;
  root.innerHTML = `
    <header class="qtop">
      <span class="qnum">${t("hostQuestionOf", { i: i + 1, n: total() })}</span>
      <span class="answers" id="answers"></span>
      <span class="timer" id="secs">${q.time}</span>
    </header>
    <h1 class="qtitle">${esc(q.text)}</h1>
    <div class="qmedia">${q.image ? `<img src="${esc(q.image)}" alt="" onerror="this.remove()">` : ""}</div>
    <div class="tiles n${q.letters.length}">${tilesHtml(q)}</div>
    <footer class="hint" id="hint">${t("spaceStop")}</footer>`;
  updateAnswerCount();
}

function updateAnswerCount() {
  const el = document.getElementById("answers");
  if (!el || phase !== "question") return;
  const n = ranking(game.players).length;
  const got = Object.keys(live).length;
  el.innerHTML = t("answeredOf", { got, n });
  if (n > 0 && got >= n && !ending) {
    const g = game;
    const at = g.qIndex;
    setTimeout(() => { if (game === g && phase === "question" && g.qIndex === at) endQuestion(); }, 700);
  }
}

async function startQuestion(i) {
  if (!game || !isHost) return;
  if (i >= total()) {
    finishSync();
    return;
  }
  stopTimers();
  const q = game.quiz.questions[i];
  const key = String(i);
  qStart = serverNow();
  ending = false;
  live = {};
  game.qIndex = i;
  questionView(q, i);
  const changes = {
    [gpath("session/status")]: "question",
    [gpath("session/qIndex")]: i,
    [gpath("session/reveal")]: null,
    [gpath("session/current_q")]: {
      key, index: i, text: q.text, letters: q.letters, options: q.options, time: q.time,
      startedAt: serverTimestamp(),
      endsAt: Math.round(qStart + q.time * 1000 + GAME.graceMs),
    },
  };
  if (i === 0) changes[`hostGames/${user.uid}/${game.code}/status`] = "live";
  try {
    await update(ref(db), changes);
  } catch (err) {
    toast(fail("qStartFailed", err));
    return;
  }
  watchQuestion(q, key);
}

function watchQuestion(q, key) {
  stopAnswers = onValue(ref(db, gpath(`answers/${key}`)), (s) => {
    live = s.val() || {};
    updateAnswerCount();
  });
  const tick = () => {
    const left = Math.max(0, qStart + q.time * 1000 - serverNow());
    const el = document.getElementById("secs");
    if (el) el.textContent = Math.ceil(left / 1000);
    if (left <= 0) endQuestion();
  };
  tick();
  timer = setInterval(tick, 200);
}

async function endQuestion() {
  if (phase !== "question" || ending) return;
  ending = true;
  stopTimers();
  const i = game.qIndex;
  const key = String(i);
  const q = game.quiz.questions[i];
  const hint = document.getElementById("hint");
  if (hint) hint.textContent = t("scoring");
  try {
    // „locked” oprește imediat, prin reguli, orice răspuns întârziat
    await update(ref(db, gpath("session")), { status: "locked" });
    const [aSnap, tSnap, pSnap] = await Promise.all([
      get(ref(db, gpath(`answers/${key}`))),
      get(ref(db, gpath("session/current_q/startedAt"))),
      get(ref(db, gpath("players"))),
    ]);
    const answers = aSnap.val() || {};
    const startedAt = tSnap.val() || qStart;
    const counts = Object.fromEntries(q.letters.map((l) => [l, 0]));
    const changes = {};
    for (const p of ranking(pSnap.val())) {
      const a = answers[p.uid];
      const c = a && /^[ABCD]$/.test(a.c) ? a.c : "";
      const ok = c !== "" && c === q.correct;
      const ms = c ? Math.max(0, a.t - startedAt) : null;
      const pts = points(ok, ms, q.time);
      if (c in counts) counts[c] += 1;
      changes[`players/${p.uid}/score`] = p.score + pts;
      changes[`players/${p.uid}/correct`] = p.correct + (ok ? 1 : 0);
      changes[`players/${p.uid}/last`] = { key, c, ok, pts };
      changes[`results/${key}/${p.uid}`] = { c, ok, pts, ms };
    }
    changes["session/status"] = "reveal";
    changes["session/reveal"] = { key, correct: q.correct, counts };
    await update(ref(db, `games/${game.code}`), changes);
    revealView(q, i, counts);
  } catch (err) {
    ending = false;
    phase = "question";
    toast(fail("qEndFailed", err));
  }
}

function revealView(q, i, counts) {
  questionView(q, i);
  phase = "reveal";
  root.classList.add("reveal");
  const answered = Object.values(counts).reduce((a, b) => a + b, 0);
  root.querySelectorAll(".tile").forEach((tile) => {
    const l = tile.dataset.l;
    tile.classList.add(l === q.correct ? "right" : "dim");
    tile.querySelector(".count").textContent = counts[l] ?? 0;
  });
  document.getElementById("answers").innerHTML = t("correctOf", { ok: counts[q.correct] ?? 0, n: answered });
  document.getElementById("secs").textContent = "✓";
  document.getElementById("hint").textContent = t("spaceBoard");
}

async function leaderboardView() {
  phase = "leaderboard";
  renderLeaderboard();
  await update(ref(db, gpath("session")), { status: "leaderboard" }).catch((err) => toast(err.message));
}

function renderLeaderboard() {
  const list = ranking(game.players);
  const key = String(game.qIndex);
  const last = game.qIndex + 1 >= total();
  root.className = "screen board";
  root.innerHTML = `
    <h1 class="board-title">${t("leaderboard")} <span class="muted">${t("afterN", { n: game.qIndex + 1 })}</span></h1>
    <ol class="board-list">${list.slice(0, 5).map((p, k) => `
      <li style="animation-delay:${k * 80}ms"><span class="pos">${k + 1}</span><span class="name">${esc(p.name)}</span>
      <span class="gain">${p.last && p.last.key === key && p.last.pts ? `+${p.last.pts}` : ""}</span><span class="score">${p.score}</span></li>`).join("")}
    </ol>
    ${list.length > 5 ? `<p class="muted center">${t("andMore", { n: list.length - 5 })}</p>` : ""}
    <footer class="hint">${last ? t("spaceFinal") : t("spaceNext")}</footer>`;
}

function next() {
  if (game.qIndex + 1 < total()) startQuestion(game.qIndex + 1);
  else finishSync();
}

async function finishSync() {
  stopTimers();
  finalView();
  await update(ref(db), {
    [gpath("session/status")]: "final",
    [gpath("session/finishedAt")]: serverTimestamp(),
    [`hostGames/${user.uid}/${game.code}/status`]: "final",
  }).catch((err) => toast(err.message));
}

// După o reîncărcare a paginii, jocul „toți odată” continuă de unde a rămas.
function resumeSync() {
  const s = game.session;
  const i = s.qIndex ?? 0;
  const q = game.quiz.questions[i];
  game.qIndex = i;
  ending = false;
  live = {};
  if (s.status === "question" && s.current_q) {
    qStart = (s.current_q.endsAt || 0) - GAME.graceMs - q.time * 1000;
    questionView(q, i);
    if (serverNow() < qStart + q.time * 1000) watchQuestion(q, String(i));
    else endQuestion();
  } else if (s.status === "question" || s.status === "locked") {
    questionView(q, i);
    endQuestion();
  } else if (s.status === "reveal") {
    revealView(q, i, (s.reveal && s.reveal.counts) || {});
  } else {
    phase = "leaderboard";
    renderLeaderboard();
  }
}

// ---------------------------------------------------------------- final

function finalView() {
  phase = "final";
  stopTimers();
  sessionStorage.removeItem(OPEN_KEY);
  renderFinal();
}

function renderFinal() {
  const list = ranking(game.players);
  const step = (p, k) => p ? `
    <div class="step p${k}"><div class="who">${esc(p.name)}</div><div class="sc">${t("pointsN", { n: p.score })}</div>
    <div class="bar">${k}</div></div>` : `<div class="step p${k} empty"></div>`;
  root.className = "screen final";
  root.innerHTML = `
    <h1 class="board-title">${t("congrats")}</h1>
    <div class="podium">${step(list[1], 2)}${step(list[0], 1)}${step(list[2], 3)}</div>
    ${list.length > 3 ? `<ol class="rest" start="4">${list.slice(3, 10).map((p) => `<li><span>${esc(p.name)}</span><b>${p.score}</b></li>`).join("")}</ol>` : ""}
    <div class="actions center">
      <button class="btn" id="export">${t("download")}</button>
      <button class="btn ghost" id="back">${t("back")}</button>
    </div>`;
  root.querySelector("#export").onclick = () => exportGame(game.code);
  root.querySelector("#back").onclick = setupView;
}

// ---------------------------------------------------------------- tastatura, pornirea

function primary() {
  if (phase === "lobby") startGame();
  else if (phase === "board") {
    if (allFinished()) endSelf();
  } else if (phase === "question") endQuestion();
  else if (phase === "reveal") leaderboardView();
  else if (phase === "leaderboard") next();
}

document.addEventListener("keydown", (e) => {
  if (e.target.closest("input, textarea, select")) return;
  if (e.key === "f" || e.key === "F") {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch(() => {});
    return;
  }
  if (![" ", "Enter", "ArrowRight", "PageDown"].includes(e.key)) return;
  e.preventDefault();
  if (!e.repeat) primary();
});

// după un clic, butonul nu mai păstrează focusul (altfel Spațiu l-ar apăsa din nou)
document.addEventListener("click", (e) => {
  if (e.target.closest("button")) setTimeout(() => document.activeElement && document.activeElement.blur(), 0);
});

function init() {
  try {
    ({ auth, db } = connect());
  } catch (err) {
    root.className = "setup";
    root.innerHTML = `<section class="card"><h2>${t("oneMoreStep")}</h2><p>${esc(err.message)}</p></section>`;
    return;
  }
  setupView();
  onAuthStateChanged(auth, (u) => {
    user = u;
    isHost = false;
    access = "";
    if (!u) signedOut();
    else checkAccess(u);
    renderAuth();
    renderCreate();
    renderGames();
  });
  restoreQuestions();
}

init();
