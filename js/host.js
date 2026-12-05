// Ecranul host-ului (proiectorul): încarcă întrebările, conduce jocul, calculează scorurile, exportă rezultatele.
import { connect, serverNow, EMU } from "./fb.js";
import { signInWithEmailAndPassword, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import { ref, onValue, get, update, remove, serverTimestamp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-database.js";
import { GAME } from "./config.js";
import { esc, plural, SHAPES } from "./ui.js";
import { points, ranking } from "./scoring.js";
import { rowsFromUrl, rowsFromFile, normalize } from "./questions.js";
import { exportResults } from "./results.js";

const root = document.getElementById("app");
const GAME_KEY = "informa-quiz-host-joc"; // jocul curent, cu răspunsurile corecte: rămâne doar în acest browser
const SHEET_KEY = "informa-quiz-host-foaie";
const EMAIL_KEY = "informa-quiz-host-email";
const COLORS = ["#F08A24", "#E63946", "#1FA187", "#9B5DE5", "#3A86FF"];
const ACTIVE = ["question", "locked", "reveal", "leaderboard"];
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
let watching = false;
let loaded = { questions: [], errors: [], source: "" };
let game = readGame();
let session = null;
let players = {};
let phase = "setup";
let timer = null;
let stopAnswers = null;
let live = {};
let ending = false;
let qStart = 0;

function readGame() {
  try {
    return JSON.parse(localStorage.getItem(GAME_KEY)) || null;
  } catch {
    return null;
  }
}

function saveGame() {
  localStorage.setItem(GAME_KEY, JSON.stringify(game));
}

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

// ---------------------------------------------------------------- pregătirea

function setupView() {
  phase = "setup";
  stopTimers();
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
      <h2><span class="num">3</span>Jocul</h2>
      <div id="start"></div>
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
  renderStart();
}

function renderAuth() {
  const el = document.getElementById("auth");
  if (!el) return;
  if (!user) {
    el.innerHTML = `
      <form class="row" id="login">
        <input id="email" type="email" autocomplete="username" placeholder="Emailul contului de host" required value="${esc(localStorage.getItem(EMAIL_KEY) || "")}">
        <input id="pass" type="password" autocomplete="current-password" placeholder="Parola" required>
        <button class="btn" type="submit">Intră</button>
      </form>
      <p class="muted">Contul de host din Firebase (Authentication → Users). Doar UID-ul lui are drept de host în <code>database.rules.json</code>.</p>`;
    el.querySelector("#login").addEventListener("submit", signIn);
    return;
  }
  const status = {
    checking: `<p class="muted">Se verifică dreptul de host…</p>`,
    host: `<p class="ok">✓ Contul are drept de host.</p>`,
    "no-rules": `
      <div class="warn"><p><b>Baza de date nu are încă regulile jocului.</b> Firebase Console → Realtime Database → Rules:
      lipește conținutul fișierului <code>database.rules.json</code>, apasă Publish și reîncarcă pagina.</p></div>`,
    "not-host": `
      <div class="warn">
        <p><b>Regulile publicate în Firebase nu dau drept de host acestui cont.</b> Fie în Firebase sunt alte reguli decât
        cele din <code>database.rules.json</code>, fie UID-ul acestui cont nu este cel din reguli. UID-ul acestui cont:</p>
        <p class="uid"><code>${esc(user.uid)}</code> <button class="btn small" id="copy">Copiază</button></p>
        <p class="muted">Firebase Console → Realtime Database → Rules: lipește tot fișierul <code>database.rules.json</code>
        (cu acest UID), apasă Publish și reîncarcă pagina. Sau intră cu contul de host.</p>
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

// Dreptul de host se verifică direct pe reguli: doar host-ul poate citi /answers.
async function checkAccess(u) {
  access = "checking";
  renderAuth();
  renderStart();
  let result = "host";
  try {
    await get(ref(db, "answers"));
  } catch {
    result = await get(ref(db, "session")).then(() => "not-host", () => "no-rules");
  }
  if (user !== u) return;
  access = result;
  isHost = result === "host";
  if (isHost) watch();
  renderAuth();
  renderStart();
}

function renderQuestions() {
  const el = document.getElementById("qs");
  if (!el) return;
  const { questions, errors, source } = loaded;
  if (!questions.length && !errors.length) {
    el.innerHTML = `<p class="muted">Coloanele foii: question · A · B · C · D · correct · time · image. Răspunsurile corecte rămân doar în acest browser.</p>`;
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

async function loadUrl(url) {
  const value = String(url || "").trim();
  if (!value) return;
  localStorage.setItem(SHEET_KEY, value);
  const el = document.getElementById("qs");
  if (el) el.innerHTML = `<p class="muted">Se încarcă întrebările…</p>`;
  try {
    loaded = { ...normalize(await rowsFromUrl(value)), source: "foaia Google Sheets" };
  } catch (err) {
    loaded = { questions: [], errors: [err.message], source: "" };
  }
  renderQuestions();
  renderStart();
}

async function loadFile(file) {
  try {
    loaded = { ...normalize(await rowsFromFile(file)), source: file.name };
  } catch (err) {
    loaded = { questions: [], errors: [`Nu am putut citi fișierul: ${err.message}`], source: "" };
  }
  renderQuestions();
  renderStart();
}

function renderStart() {
  const el = document.getElementById("start");
  if (!el) return;
  const ours = Boolean(game && session && game.gameId === session.gameId);
  const active = ours && ACTIVE.includes(session.status);
  const finished = ours && session.status === "final";
  const ready = isHost && loaded.questions.length > 0;
  el.innerHTML = `
    ${active ? `<div class="warn"><p>Un joc e în desfășurare: întrebarea ${(session.qIndex ?? 0) + 1} din ${game.questions.length}.</p>
      <button class="btn" id="resume" ${isHost ? "" : "disabled"}>Continuă jocul</button></div>` : ""}
    ${finished ? `<p><button class="btn ghost" id="export">Descarcă rezultatele ultimului joc (.xlsx)</button></p>` : ""}
    <button class="btn big" id="lobby" ${ready ? "" : "disabled"}>${active ? "Începe un joc nou" : "Deschide lobby-ul"} ▶</button>
    ${!isHost ? `<p class="muted">Mai întâi contul de host (pasul 1).</p>` : !loaded.questions.length ? `<p class="muted">Apoi încarcă întrebările (pasul 2).</p>` : ""}`;
  el.querySelector("#lobby").onclick = () => {
    if (!active || confirm("Începi un joc nou? Jucătorii și scorurile de acum se șterg.")) openLobby();
  };
  const resumeBtn = el.querySelector("#resume");
  if (resumeBtn) resumeBtn.onclick = resume;
  const exportBtn = el.querySelector("#export");
  if (exportBtn) exportBtn.onclick = () => exportResults(game, players);
}

// ---------------------------------------------------------------- lobby

function joinUrl() {
  const u = new URL("index.html", location.href);
  u.search = EMU ? "?emu" : "";
  u.hash = "";
  return u.href;
}

function qrSvg(text) {
  const qr = window.qrcode(0, "M");
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: 8, margin: 2, scalable: true });
}

async function openLobby() {
  const now = new Date();
  const gameId = `joc-${now.toISOString().slice(0, 16).replace(/[-:T]/g, "")}`;
  game = { gameId, startedAt: now.getTime(), source: loaded.source, questions: loaded.questions, qIndex: -1, log: [] };
  saveGame();
  try {
    await update(ref(db), {
      session: { status: "lobby", gameId, total: game.questions.length },
      players: null,
      answers: null,
    });
  } catch (err) {
    toast(`Nu am putut deschide lobby-ul: ${err.code || err.message}`);
    return;
  }
  keepAwake();
  lobbyView();
}

function lobbyView() {
  phase = "lobby";
  stopTimers();
  root.className = "screen lobby";
  const url = joinUrl();
  root.innerHTML = `
    <div class="lobby-left">
      <div class="brand"><img src="img/logo.svg" alt=""><h1>${esc(GAME.title)}</h1></div>
      <p class="lead">Intrați de pe telefon:</p>
      <div class="qr">${qrSvg(url)}</div>
      <p class="url">${esc(url.replace(/^https?:\/\//, ""))}</p>
    </div>
    <div class="lobby-right">
      <h2 id="count"></h2>
      <ul class="names" id="names"></ul>
      <div class="actions"><button class="btn big" id="go">Pornește jocul ▶</button><span class="key">Spațiu</span></div>
    </div>`;
  root.querySelector("#go").onclick = () => startQuestion(0);
  renderNames();
}

function renderNames() {
  const names = document.getElementById("names");
  if (!names) return;
  const list = ranking(players).sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0));
  document.getElementById("count").textContent = list.length ? plural(list.length, "jucător", "jucători") : "Așteptăm jucătorii…";
  names.innerHTML = list.map((p) => `
    <li style="--c:${colorFor(p.uid)}">${esc(p.name)}<button class="kick" data-uid="${esc(p.uid)}" title="Scoate jucătorul">×</button></li>`).join("");
  names.querySelectorAll(".kick").forEach((b) => {
    b.onclick = () => remove(ref(db, `players/${b.dataset.uid}`)).catch((err) => toast(err.message));
  });
}

// ---------------------------------------------------------------- întrebarea

function tilesHtml(q) {
  return q.letters.map((l) => `
    <div class="tile c-${l}" data-l="${l}"><span class="shape">${SHAPES[l]}</span><span class="ttext">${esc(q.options[l])}</span><span class="count"></span></div>`).join("");
}

function questionView(q, i) {
  phase = "question";
  root.className = `screen question${q.image ? "" : " noimg"}`;
  root.innerHTML = `
    <header class="qtop">
      <span class="qnum">Întrebarea ${i + 1} / ${game.questions.length}</span>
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
  const total = ranking(players).length;
  const got = Object.keys(live).length;
  el.innerHTML = `<b>${got}</b> / ${total} au răspuns`;
  if (total > 0 && got >= total && !ending) {
    const at = game.qIndex;
    setTimeout(() => { if (game.qIndex === at) endQuestion(); }, 700);
  }
}

async function startQuestion(i) {
  if (!game || !isHost) return;
  if (i >= game.questions.length) {
    finish();
    return;
  }
  stopTimers();
  const q = game.questions[i];
  const key = String(i);
  qStart = serverNow();
  ending = false;
  live = {};
  game.qIndex = i;
  saveGame();
  questionView(q, i);
  try {
    await update(ref(db, "session"), {
      status: "question",
      qIndex: i,
      reveal: null,
      current_q: {
        key, index: i, text: q.text, letters: q.letters, options: q.options, time: q.time,
        startedAt: serverTimestamp(),
        endsAt: Math.round(qStart + q.time * 1000 + GAME.graceMs),
      },
    });
  } catch (err) {
    toast(`Nu am putut porni întrebarea: ${err.code || err.message}`);
    return;
  }
  stopAnswers = onValue(ref(db, `answers/${key}`), (s) => {
    live = s.val() || {};
    updateAnswerCount();
  });
  const tick = () => {
    const left = Math.max(0, qStart + q.time * 1000 - serverNow());
    const el = document.getElementById("secs");
    if (el) el.textContent = Math.ceil(left / 1000);
    if (left <= 0) endQuestion();
  };
  timer = setInterval(tick, 200);
}

async function endQuestion() {
  if (phase !== "question" || ending) return;
  ending = true;
  stopTimers();
  const i = game.qIndex;
  const key = String(i);
  const q = game.questions[i];
  const hint = document.getElementById("hint");
  if (hint) hint.textContent = "Se calculează punctele…";
  try {
    // „locked” oprește imediat, prin reguli, orice răspuns întârziat
    await update(ref(db, "session"), { status: "locked" });
    const [aSnap, tSnap, pSnap] = await Promise.all([
      get(ref(db, `answers/${key}`)),
      get(ref(db, "session/current_q/startedAt")),
      get(ref(db, "players")),
    ]);
    const answers = aSnap.val() || {};
    const startedAt = tSnap.val() || qStart;
    const counts = Object.fromEntries(q.letters.map((l) => [l, 0]));
    const changes = {};
    const rows = [];
    for (const p of ranking(pSnap.val())) {
      const a = answers[p.uid];
      const ok = Boolean(a) && a.c === q.correct;
      const rt = a ? Math.max(0, a.t - startedAt) : null;
      const pts = points(ok, rt, q.time);
      if (a && a.c in counts) counts[a.c] += 1;
      changes[`players/${p.uid}/score`] = p.score + pts;
      changes[`players/${p.uid}/correct`] = p.correct + (ok ? 1 : 0);
      changes[`players/${p.uid}/last`] = { key, c: a ? a.c : "", ok, pts };
      rows.push({ uid: p.uid, name: p.name, c: a ? a.c : "", ok, rt, pts });
    }
    changes["session/status"] = "reveal";
    changes["session/reveal"] = { key, correct: q.correct, counts };
    await update(ref(db), changes);
    game.log[i] = { index: i, counts, rows };
    saveGame();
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
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  root.querySelectorAll(".tile").forEach((t) => {
    const l = t.dataset.l;
    t.classList.add(l === q.correct ? "right" : "dim");
    t.querySelector(".count").textContent = counts[l] ?? 0;
  });
  document.getElementById("answers").innerHTML = `<b>${counts[q.correct] ?? 0}</b> / ${total} corecte`;
  document.getElementById("secs").textContent = "✓";
  document.getElementById("hint").textContent = "Spațiu = clasamentul";
}

// ---------------------------------------------------------------- clasament și final

async function leaderboardView() {
  phase = "leaderboard";
  renderLeaderboard();
  await update(ref(db, "session"), { status: "leaderboard" }).catch((err) => toast(err.message));
}

function renderLeaderboard() {
  const list = ranking(players);
  const key = String(game.qIndex);
  const last = game.qIndex + 1 >= game.questions.length;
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
  if (game.qIndex + 1 < game.questions.length) startQuestion(game.qIndex + 1);
  else finish();
}

async function finish() {
  stopTimers();
  phase = "final";
  renderFinal();
  await update(ref(db, "session"), { status: "final" }).catch((err) => toast(err.message));
}

function renderFinal() {
  const list = ranking(players);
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
      <button class="btn ghost" id="back">Înapoi la pregătire</button>
    </div>`;
  root.querySelector("#export").onclick = () => exportResults(game, players);
  root.querySelector("#back").onclick = setupView;
}

// ---------------------------------------------------------------- reluare după reîncărcarea paginii

async function resume() {
  if (!game || !session) return;
  const i = session.qIndex ?? game.qIndex;
  const q = game.questions[i];
  game.qIndex = i;
  keepAwake();
  if (session.status === "question" || session.status === "locked") {
    qStart = serverNow();
    questionView(q, i);
    ending = false;
    await endQuestion();
  } else if (session.status === "reveal") {
    const e = game.log[i];
    revealView(q, i, e ? e.counts : (session.reveal && session.reveal.counts) || {});
  } else if (session.status === "leaderboard") {
    phase = "leaderboard";
    renderLeaderboard();
  }
}

// ---------------------------------------------------------------- tastatura, conexiunea

function primary() {
  if (phase === "lobby") startQuestion(0);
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

function watch() {
  if (watching) return;
  watching = true;
  const lost = () => { watching = false; };
  onValue(ref(db, "session"), (s) => {
    session = s.val();
    if (phase === "setup") renderStart();
  }, lost);
  onValue(ref(db, "players"), (s) => {
    players = s.val() || {};
    if (phase === "lobby") renderNames();
    else if (phase === "question") updateAnswerCount();
    else if (phase === "leaderboard") renderLeaderboard();
    else if (phase === "final") renderFinal();
    else if (phase === "setup") renderStart();
  }, lost);
}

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
    if (u) checkAccess(u);
    renderAuth();
    renderStart();
  });
  const saved = localStorage.getItem(SHEET_KEY);
  if (saved) loadUrl(saved);
}

init();
