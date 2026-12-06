// Ecranul host-ului (proiectorul): contul, întrebările, jocurile (fiecare cu codul lui), lobby-ul, jocul și rezultatele.
// Două moduri: „în ritmul fiecăruia” (fiecare telefon trece singur la întrebarea următoare, pe proiector e clasamentul live)
// și „toți odată” (întrebarea apare pe proiector, iar host-ul trece la următoarea cu Spațiu).
import { connect, serverNow, EMU } from "./fb.js";
import { signInWithEmailAndPassword, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import { ref, onValue, get, update, serverTimestamp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-database.js";
import { GAME } from "./config.js";
import { esc, plural, spaced, SHAPES } from "./ui.js";
import { points, ranking } from "./scoring.js";
import { rowsFromUrl, rowsFromFile, normalize } from "./questions.js";
import { exportResults } from "./results.js";
import { SelfEngine } from "./selfplay.js";

const root = document.getElementById("app");
const SHEET_KEY = "informa-quiz-host-foaie";
const QUIZ_KEY = "informa-quiz-host-intrebari"; // ultimele întrebări încărcate, cu răspunsuri: rămân doar pe laptopul host-ului
const EMAIL_KEY = "informa-quiz-host-email";
const MODE_KEY = "informa-quiz-host-mod";
const OPEN_KEY = "informa-quiz-host-cod"; // în sessionStorage: jocul afișat în această filă, redeschis după o reîncărcare
const COLORS = ["#F08A24", "#E63946", "#1FA187", "#9B5DE5", "#3A86FF"];
const MODES = { self: "În ritmul fiecăruia", sync: "Toți odată" };
const STATES = { lobby: "în lobby", live: "în desfășurare", final: "terminat" };
const AUTH_ERRORS = {
  "auth/invalid-credential": "Email sau parolă greșită.",
  "auth/invalid-login-credentials": "Email sau parolă greșită.",
  "auth/wrong-password": "Email sau parolă greșită.",
  "auth/user-not-found": "Email sau parolă greșită.",
  "auth/invalid-email": "Adresa de email nu e validă.",
  "auth/user-disabled": "Contul este dezactivat în Firebase.",
  "auth/too-many-requests": "Prea multe încercări. Așteaptă puțin și încearcă din nou.",
  "auth/operation-not-allowed": "Autentificarea cu email și parolă nu e activată: Firebase Console → Authentication → Sign-in method → Email/Password.",
  "auth/network-request-failed": "Nu e conexiune la internet.",
};

let auth = null;
let db = null;
let user = null;
let isHost = false;
let access = ""; // "checking" | "host" | "not-host" | "no-rules"
let loaded = { questions: [], errors: [], source: "" };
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
      <span class="tag">ecranul host-ului${EMU ? " · emulator" : ""}</span>
    </header>
    <section class="card">
      <h2><span class="num">1</span>Contul de host</h2>
      <div id="auth"></div>
    </section>
    <section class="card">
      <h2><span class="num">2</span>Întrebările</h2>
      <form class="row" id="url-form">
        <input id="url" type="url" placeholder="Linkul foii Google Sheets (sau al unui fișier CSV)" value="${esc(localStorage.getItem(SHEET_KEY) || "")}">
        <button class="btn" type="submit">Încarcă</button>
      </form>
      <label class="file">sau un fișier de pe laptop (.xlsx sau .csv)<input id="file" type="file" accept=".xlsx,.xls,.csv"></label>
      <div id="qs"></div>
    </section>
    <section class="card">
      <h2><span class="num">3</span>Joc nou</h2>
      <div id="create"></div>
    </section>
    <section class="card">
      <h2><span class="num">4</span>Jocurile mele</h2>
      <div id="games"></div>
    </section>`;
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

function renderAuth() {
  const el = document.getElementById("auth");
  if (!el) return;
  if (!user) {
    if (el.querySelector("#login")) return; // nu șterge ce s-a scris deja în formular
    el.innerHTML = `
      <form class="row" id="login">
        <input id="email" type="email" autocomplete="username" placeholder="Emailul contului de host" required value="${esc(localStorage.getItem(EMAIL_KEY) || "")}">
        <input id="pass" type="password" autocomplete="current-password" placeholder="Parola" required>
        <button class="btn" type="submit">Intră</button>
      </form>
      <p class="muted">Contul de host din Firebase (Authentication → Users). Drept de host au conturile din lista <code>hosts</code> a bazei de date.</p>`;
    el.querySelector("#login").addEventListener("submit", signIn);
    return;
  }
  const status = {
    checking: `<p class="muted">Se verifică dreptul de host…</p>`,
    host: `<p class="ok">✓ Contul are drept de host.</p>`,
    "no-rules": `
      <div class="warn"><p><b>Regulile publicate în Firebase nu sunt cele ale jocului.</b> Firebase Console → Realtime Database → Rules:
      lipește tot fișierul <code>database.rules.json</code>, apasă Publish și reîncarcă pagina.</p></div>`,
    "not-host": `
      <div class="warn">
        <p><b>Contul acesta nu e în lista de host-uri.</b> Firebase Console → Realtime Database → Data: sub nodul <code>hosts</code>
        adaugă o cheie cu UID-ul de mai jos și valoarea <code>true</code>, apoi reîncarcă pagina.</p>
        <p class="uid"><code>${esc(user.uid)}</code> <button class="btn small" id="copy">Copiază</button></p>
      </div>`,
  }[access] || "";
  el.innerHTML = `<p>Conectat: <b>${esc(user.email || user.uid)}</b> <button class="link" id="out">ieși</button></p>${status}`;
  el.querySelector("#out").onclick = () => signOut(auth);
  const copy = el.querySelector("#copy");
  if (copy) copy.onclick = () => navigator.clipboard && navigator.clipboard.writeText(user.uid).then(() => toast("UID copiat."));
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
    toast(AUTH_ERRORS[err.code] || `Autentificarea n-a mers: ${err.code || err.message}`);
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
    el.innerHTML = `<p class="muted">Coloanele foii: Întrebare · Varianta A–D · Răspuns corect · Timp (secunde) · Imagine (link Google Drive, opțional). Răspunsurile corecte se salvează în joc, unde le poate citi doar host-ul.</p>`;
    return;
  }
  el.innerHTML = `
    ${errors.length ? `<div class="warn"><p><b>${plural(errors.length, "problemă", "probleme")}:</b></p><ul>${errors.map((e) => `<li>${esc(e)}</li>`).join("")}</ul></div>` : ""}
    ${questions.length ? `
      <p class="ok">✓ ${plural(questions.length, "întrebare", "întrebări")} din ${esc(source)}</p>
      <table class="preview">
        <thead><tr><th>#</th><th>Întrebarea</th><th>Răspuns corect</th><th>Timp</th><th>Imagine</th></tr></thead>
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

// quiet: la pornirea paginii, dacă foaia nu se poate reciti, rămân întrebările încărcate ultima dată
async function loadUrl(url, quiet = false) {
  const value = String(url || "").trim();
  if (!value) return;
  localStorage.setItem(SHEET_KEY, value);
  const el = document.getElementById("qs");
  if (el && !quiet) el.innerHTML = `<p class="muted">Se încarcă întrebările…</p>`;
  try {
    loaded = { ...normalize(await rowsFromUrl(value)), source: "foaia Google Sheets" };
    remember("url");
  } catch (err) {
    if (quiet && loaded.questions.length) {
      toast(`Foaia nu s-a putut reciti, așa că rămân întrebările încărcate ultima dată. ${err.message}`);
      return;
    }
    loaded = { questions: [], errors: [err.message], source: "" };
  }
  renderQuestions();
  renderCreate();
}

async function loadFile(file) {
  try {
    loaded = { ...normalize(await rowsFromFile(file)), source: file.name };
    remember("file");
  } catch (err) {
    loaded = { questions: [], errors: [`Nu am putut citi fișierul: ${err.message}`], source: "" };
  }
  renderQuestions();
  renderCreate();
}

function restoreQuestions() {
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(QUIZ_KEY));
  } catch {
    saved = null;
  }
  if (saved && Array.isArray(saved.questions) && saved.questions.length) {
    loaded = { questions: saved.questions, errors: [], source: saved.source || "" };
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
        <b>${MODES.self}</b><span>Cine a răspuns trece imediat la întrebarea următoare. Pe proiector apare clasamentul live.</span></label>
      <label class="mode"><input type="radio" name="mode" value="sync" ${mode === "sync" ? "checked" : ""}>
        <b>${MODES.sync}</b><span>Întrebarea apare pe proiector și toți răspund odată. Treci la următoarea cu Spațiu.</span></label>
    </div>
    <button class="btn big" id="new" ${ready ? "" : "disabled"}>Creează jocul ▶</button>
    <p class="muted">${!isHost ? "Mai întâi contul de host (pasul 1)." : !loaded.questions.length ? "Apoi încarcă întrebările (pasul 2)."
      : "Fiecare joc are codul lui, așa că poți rula mai multe jocuri deodată (de exemplu, în file diferite)."}</p>`;
  el.querySelectorAll("input[name=mode]").forEach((r) => {
    r.onchange = () => localStorage.setItem(MODE_KEY, r.value);
  });
  el.querySelector("#new").onclick = () => createGame(el.querySelector("input[name=mode]:checked").value);
}

function renderGames() {
  const el = document.getElementById("games");
  if (!el) return;
  if (!isHost) {
    el.innerHTML = `<p class="muted">Apar după ce intri cu un cont de host.</p>`;
    return;
  }
  const list = Object.entries(myGames).sort((a, b) => (b[1].createdAt || 0) - (a[1].createdAt || 0));
  if (!list.length) {
    el.innerHTML = `<p class="muted">Niciun joc încă. Creează unul la pasul 3.</p>`;
    return;
  }
  const when = (t) => (t ? new Date(t).toLocaleString("ro-RO", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
  el.innerHTML = `<ul class="games">${list.map(([code, g]) => {
    const e = engines.get(code);
    const here = e && e !== "loading" && !e.stopped;
    return `
      <li data-code="${esc(code)}">
        <span class="gcode">${esc(spaced(code))}</span>
        <span class="ginfo">${esc(MODES[g.mode] || "")} · ${plural(g.total || 0, "întrebare", "întrebări")}
          <span class="muted">· ${esc(when(g.createdAt))}${here ? " · punctat de această filă" : ""}</span></span>
        <span class="st st-${esc(g.status || "")}">${esc(STATES[g.status] || g.status || "")}</span>
        <span class="gact">
          <button class="btn small" data-open="${esc(code)}">Deschide</button>
          <button class="btn small ghost" data-export="${esc(code)}">Rezultate</button>
          <button class="btn small ghost" data-del="${esc(code)}">Șterge</button>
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
    toast(`Nu am putut citi jocurile: ${err.code || err.message}`);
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
    engines.set(code, new SelfEngine(db, code, q, user.uid).start());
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
          session: { status: "lobby", mode, total: questions.length, gameId: `${code}-${Date.now().toString(36)}` },
        },
        [`hostGames/${user.uid}/${code}`]: { createdAt: serverTimestamp(), mode, total: questions.length, source: loaded.source, status: "lobby" },
      });
      await openGame(code);
      return;
    }
    toast("Nu am găsit un cod liber. Mai încearcă o dată.");
  } catch (err) {
    toast(`Nu am putut crea jocul: ${err.code || err.message}`);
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
    toast(`Nu am putut deschide jocul: ${err.code || err.message}`);
    setupView();
    return;
  }
  if (!data || !data.quiz || !data.session) {
    toast(`Jocul ${spaced(code)} nu mai există.`);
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
    toast("Jocul a fost șters.");
    setupView();
    return;
  }
  game.session = s;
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
      toast("Jocul nu mai există.");
      return;
    }
    exportResults({
      code, mode: v.mode, createdAt: v.createdAt, source: v.quiz.source || "", questions: v.quiz.questions || [],
      players: v.players || {}, results: v.results || {},
    });
  } catch (err) {
    toast(`Nu am putut exporta rezultatele: ${err.code || err.message}`);
  }
}

async function deleteGame(code) {
  if (!confirm(`Ștergi jocul ${spaced(code)}, cu jucătorii și răspunsurile lui?`)) return;
  const e = engines.get(code);
  if (e && e !== "loading") e.stop();
  engines.delete(code);
  try {
    await update(ref(db), { [`games/${code}`]: null, [`hostGames/${user.uid}/${code}`]: null });
  } catch (err) {
    toast(`Nu am putut șterge jocul: ${err.code || err.message}`);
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
      <p class="lead">Intrați de pe telefon:</p>
      <div class="qr">${qrSvg(joinUrl(game.code))}</div>
      <p class="url">${esc(siteLabel())}</p>
      <p class="lead">codul jocului</p>
      <p class="gpin">${spaced(game.code)}</p>
    </div>
    <div class="lobby-right">
      <p class="modetag">${esc(MODES[game.mode])} · ${plural(total(), "întrebare", "întrebări")}</p>
      <h2 id="count"></h2>
      <ul class="names" id="names"></ul>
      <div class="actions">
        <button class="btn ghost" id="back">← Jocurile mele</button>
        <button class="btn big" id="go">Pornește jocul ▶</button><span class="key">Spațiu</span>
      </div>
    </div>`;
  root.querySelector("#go").onclick = startGame;
  root.querySelector("#back").onclick = setupView;
  renderNames();
}

function renderNames() {
  const names = document.getElementById("names");
  if (!names) return;
  const list = ranking(game.players).sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0));
  document.getElementById("count").textContent = list.length ? plural(list.length, "jucător", "jucători") : "Așteptăm jucătorii…";
  names.innerHTML = list.map((p) => `
    <li style="--c:${colorFor(p.uid)}">${esc(p.name)}<button class="kick" data-uid="${esc(p.uid)}" title="Scoate jucătorul">×</button></li>`).join("");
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
    toast(`Nu am putut porni jocul: ${err.code || err.message}`);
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
      <span class="qnum">${esc(MODES.self)} · ${plural(total(), "întrebare", "întrebări")}</span>
      <span class="answers" id="done"></span>
      <span class="join-mini"><span>Se mai poate intra cu codul <b>${spaced(game.code)}</b></span><span class="qr mini">${qrSvg(joinUrl(game.code))}</span></span>
    </header>
    <h1 class="board-title">Clasament live</h1>
    <ol class="board-list" id="live"></ol>
    <p class="muted center" id="more"></p>
    <footer class="actions">
      <button class="btn ghost" id="back">← Jocurile mele</button>
      <button class="btn ghost" id="end">Încheie jocul</button>
    </footer>`;
  root.querySelector("#back").onclick = setupView;
  root.querySelector("#end").onclick = () => {
    if (confirm("Închei jocul pentru toți? Cine n-a terminat rămâne cu punctele de până acum.")) endSelf();
  };
  renderBoard();
}

function renderBoard() {
  const el = document.getElementById("live");
  if (!el) return;
  const list = ranking(game.players);
  const n = total();
  const step = (p) => Math.min(p.progress || 0, n);
  const finished = list.filter((p) => step(p) >= n).length;
  document.getElementById("done").innerHTML = list.length ? `<b>${finished}</b> / ${list.length} au terminat` : "Așteptăm jucătorii…";
  el.innerHTML = list.slice(0, 8).map((p, k) => `
    <li><span class="pos">${k + 1}</span><span class="name">${esc(p.name)}</span>
      <span class="prog"><i style="width:${Math.round((100 * step(p)) / n)}%"></i></span>
      <span class="qn">${step(p)}/${n}</span><span class="score">${p.score}</span></li>`).join("");
  document.getElementById("more").textContent = list.length > 8 ? `…și încă ${plural(list.length - 8, "jucător", "jucători")}` : "";
}

async function endSelf() {
  try {
    await update(ref(db), {
      [gpath("session/status")]: "final",
      [gpath("session/finishedAt")]: serverTimestamp(),
      [`hostGames/${user.uid}/${game.code}/status`]: "final",
    });
  } catch (err) {
    toast(`Nu am putut încheia jocul: ${err.code || err.message}`);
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
      <span class="qnum">Întrebarea ${i + 1} / ${total()}</span>
      <span class="answers" id="answers"></span>
      <span class="timer" id="secs">${q.time}</span>
    </header>
    <h1 class="qtitle">${esc(q.text)}</h1>
    <div class="qmedia">${q.image ? `<img src="${esc(q.image)}" alt="" onerror="this.remove()">` : ""}</div>
    <div class="tiles n${q.letters.length}">${tilesHtml(q)}</div>
    <footer class="hint" id="hint">Spațiu = oprește timpul</footer>`;
  updateAnswerCount();
}

function updateAnswerCount() {
  const el = document.getElementById("answers");
  if (!el || phase !== "question") return;
  const n = ranking(game.players).length;
  const got = Object.keys(live).length;
  el.innerHTML = `<b>${got}</b> / ${n} au răspuns`;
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
    toast(`Nu am putut porni întrebarea: ${err.code || err.message}`);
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
  if (hint) hint.textContent = "Se calculează punctele…";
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
    toast(`Nu am putut încheia întrebarea: ${err.code || err.message}. Apasă din nou Spațiu.`);
  }
}

function revealView(q, i, counts) {
  questionView(q, i);
  phase = "reveal";
  root.classList.add("reveal");
  const answered = Object.values(counts).reduce((a, b) => a + b, 0);
  root.querySelectorAll(".tile").forEach((t) => {
    const l = t.dataset.l;
    t.classList.add(l === q.correct ? "right" : "dim");
    t.querySelector(".count").textContent = counts[l] ?? 0;
  });
  document.getElementById("answers").innerHTML = `<b>${counts[q.correct] ?? 0}</b> / ${answered} corecte`;
  document.getElementById("secs").textContent = "✓";
  document.getElementById("hint").textContent = "Spațiu = clasamentul";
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
    <h1 class="board-title">Clasament <span class="muted">după ${plural(game.qIndex + 1, "întrebare", "întrebări")}</span></h1>
    <ol class="board-list">${list.slice(0, 5).map((p, k) => `
      <li style="animation-delay:${k * 80}ms"><span class="pos">${k + 1}</span><span class="name">${esc(p.name)}</span>
      <span class="gain">${p.last && p.last.key === key && p.last.pts ? `+${p.last.pts}` : ""}</span><span class="score">${p.score}</span></li>`).join("")}
    </ol>
    ${list.length > 5 ? `<p class="muted center">…și încă ${plural(list.length - 5, "jucător", "jucători")}</p>` : ""}
    <footer class="hint">${last ? "Spațiu = rezultatele finale" : "Spațiu = următoarea întrebare"}</footer>`;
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
    <div class="step p${k}"><div class="who">${esc(p.name)}</div><div class="sc">${plural(p.score, "punct", "puncte")}</div>
    <div class="bar">${k}</div></div>` : `<div class="step p${k} empty"></div>`;
  root.className = "screen final";
  root.innerHTML = `
    <h1 class="board-title">Felicitări!</h1>
    <div class="podium">${step(list[1], 2)}${step(list[0], 1)}${step(list[2], 3)}</div>
    ${list.length > 3 ? `<ol class="rest" start="4">${list.slice(3, 10).map((p) => `<li><span>${esc(p.name)}</span><b>${p.score}</b></li>`).join("")}</ol>` : ""}
    <div class="actions center">
      <button class="btn" id="export">Descarcă rezultatele (.xlsx)</button>
      <button class="btn ghost" id="back">← Jocurile mele</button>
    </div>`;
  root.querySelector("#export").onclick = () => exportGame(game.code);
  root.querySelector("#back").onclick = setupView;
}

// ---------------------------------------------------------------- tastatura, pornirea

function primary() {
  if (phase === "lobby") startGame();
  else if (phase === "question") endQuestion();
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
    root.innerHTML = `<section class="card"><h2>Mai e un pas</h2><p>${esc(err.message)}</p></section>`;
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
