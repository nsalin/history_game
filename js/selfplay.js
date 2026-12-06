// Modul „în ritmul fiecăruia”: pagina host-ului punctează fiecare răspuns imediat și îi trimite jucătorului întrebarea următoare.
// Telefonul vede doar întrebarea lui curentă (games/{cod}/turn/{uid}) și dacă a răspuns bine la cea dinainte, niciodată varianta corectă.
// Scrierile sunt deterministe, așa că două file de host deschise pe același joc ajung la aceleași scoruri.
import { ref, onValue, update, serverTimestamp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-database.js";
import { serverNow } from "./fb.js";
import { GAME } from "./config.js";
import { points } from "./scoring.js";

const NODES = ["session", "players", "turn", "answers", "results"];

export class SelfEngine {
  constructor(db, code, quiz, hostUid) {
    this.db = db;
    this.code = code;
    this.questions = quiz.questions;
    this.hostUid = hostUid;
    this.data = {};
    this.unsubs = [];
    this.pending = new Set();
    this.timer = null;
    this.queued = false;
    this.stopped = false;
    this.finishing = false;
    this.pauseUntil = 0;
  }

  start() {
    for (const node of NODES) {
      this.unsubs.push(onValue(ref(this.db, `games/${this.code}/${node}`), (s) => {
        this.data[node] = s.val();
        this.schedule();
      }, (err) => console.error(err)));
    }
    return this;
  }

  stop() {
    this.stopped = true;
    this.unsubs.forEach((u) => u());
    this.unsubs = [];
    clearTimeout(this.timer);
  }

  schedule() {
    if (this.queued || this.stopped) return;
    this.queued = true;
    queueMicrotask(() => {
      this.queued = false;
      this.pump();
    });
  }

  wakeAt(at) {
    clearTimeout(this.timer);
    if (at < Infinity) this.timer = setTimeout(() => this.pump(), Math.max(100, at - serverNow()));
  }

  result(i, uid) {
    const r = this.data.results;
    return (r && r[i] && r[i][uid]) || null;
  }

  // câte întrebări are jucătorul încheiate (punctate), în ordine
  progress(uid) {
    let n = 0;
    while (n < this.questions.length && this.result(n, uid)) n += 1;
    return n;
  }

  // Ultima „întrebare” e ecranul de final: cheia ei, „again”, primește cererea „Joacă din nou”
  // (jucătorul scrie answers/again/{uid}, la fel ca un „fără răspuns”, deci regulile nu se schimbă).
  turnFor(index, showAt, prev, attempt) {
    if (index >= this.questions.length) return { done: true, key: "again", index, showAt, prev, attempt };
    const q = this.questions[index];
    return {
      index, key: String(index), text: q.text, letters: q.letters, options: q.options, image: q.image || null, time: q.time,
      showAt, startedAt: showAt, endsAt: showAt + q.time * 1000 + GAME.graceMs, prev, attempt,
    };
  }

  pump() {
    const d = this.data;
    if (this.stopped || !NODES.every((n) => n in d)) return;
    if (!d.session || d.session.status === "final") {
      this.stop();
      return;
    }
    if (d.session.status !== "playing") return;
    const now = serverNow();
    if (now < this.pauseUntil) {
      this.wakeAt(this.pauseUntil);
      return;
    }
    const total = this.questions.length;
    let wake = Infinity;
    let active = 0;
    let allDone = true;
    let lastShow = 0;
    for (const [uid, p] of Object.entries(d.players || {})) {
      if (!p || !p.name) continue;
      active += 1;
      const attempt = p.attempt || 1;
      const done = this.progress(uid);
      const turn = (d.turn || {})[uid];
      const stale = !turn || (turn.attempt || 1) !== attempt;
      if (done < total) allDone = false;
      if (this.pending.has(uid)) continue;
      if (done >= total) {
        if (stale || !turn.done) this.deliver(uid, done, now + 500, attempt);
        else if (d.answers && d.answers.again && d.answers.again[uid]) this.replay(uid, p, attempt);
        else lastShow = Math.max(lastShow, turn.showAt || 0);
        continue;
      }
      if (stale || turn.done || turn.index !== done) {
        // prima întrebare (și pentru cine intră după start) sau o reparație după o scriere întreruptă
        this.deliver(uid, done, now + (!turn && done === 0 ? GAME.leadMs : 500), attempt);
        continue;
      }
      const a = d.answers && d.answers[turn.key] && d.answers[turn.key][uid];
      if (a) {
        this.resolve(uid, turn, a);
        continue;
      }
      // rezervă: telefonul anunță singur expirarea timpului, dar poate fi închis sau fără semnal
      const deadline = turn.endsAt + 1000;
      if (now >= deadline) this.resolve(uid, turn, null);
      else wake = Math.min(wake, deadline);
    }
    if (active > 0 && allDone && this.pending.size === 0) {
      // jocul se încheie după ce ultimul jucător și-a văzut rezultatul la ultima întrebare
      if (now >= lastShow) this.finish();
      else wake = Math.min(wake, lastShow);
    }
    this.wakeAt(wake);
  }

  deliver(uid, index, showAt, attempt) {
    const r = index > 0 ? this.result(index - 1, uid) : null;
    const prev = r ? { key: String(index - 1), ok: Boolean(r.ok), pts: r.pts || 0, none: !r.c } : null;
    this.write(uid, { [`turn/${uid}`]: this.turnFor(index, Math.round(showAt), prev, attempt) });
  }

  resolve(uid, turn, a) {
    const q = this.questions[turn.index];
    const answered = Boolean(a && /^[ABCD]$/.test(a.c));
    const ok = answered && a.c === q.correct;
    const ms = answered ? Math.max(0, a.t - turn.startedAt) : null;
    const pts = points(ok, ms, q.time);
    let score = pts;
    let correct = ok ? 1 : 0;
    for (let i = 0; i < turn.index; i += 1) {
      const r = this.result(i, uid);
      score += (r && r.pts) || 0;
      correct += r && r.ok ? 1 : 0;
    }
    const next = turn.index + 1;
    const prev = { key: turn.key, ok, pts, none: !answered };
    const changes = {
      [`results/${turn.key}/${uid}`]: { c: answered ? a.c : "", ok, pts, ms },
      [`players/${uid}/score`]: score,
      [`players/${uid}/correct`]: correct,
      [`players/${uid}/progress`]: next,
      [`turn/${uid}`]: this.turnFor(next, Math.round(serverNow() + GAME.feedbackMs), prev, turn.attempt || 1),
    };
    if (next >= this.questions.length) changes[`players/${uid}/finishedAt`] = serverTimestamp();
    this.write(uid, changes);
  }

  // „Joacă din nou”: încercarea terminată trece în istoric (games/{cod}/history, citit doar de host),
  // iar jucătorul o ia de la capăt. În clasament contează ultima încercare.
  replay(uid, p, attempt) {
    const total = this.questions.length;
    const answers = {};
    let score = 0;
    let correct = 0;
    for (let i = 0; i < total; i += 1) {
      const r = this.result(i, uid);
      if (!r) continue;
      answers[i] = r;
      score += r.pts || 0;
      correct += r.ok ? 1 : 0;
    }
    const tries = Array.isArray(p.tries) ? p.tries : Object.values(p.tries || {});
    const changes = {
      [`history/${uid}/${attempt}`]: { score, correct, finishedAt: p.finishedAt || null, answers },
      [`players/${uid}/score`]: 0,
      [`players/${uid}/correct`]: 0,
      [`players/${uid}/progress`]: 0,
      [`players/${uid}/finishedAt`]: null,
      [`players/${uid}/attempt`]: attempt + 1,
      [`players/${uid}/tries`]: [...tries, score],
      [`answers/again/${uid}`]: null,
      [`turn/${uid}`]: this.turnFor(0, Math.round(serverNow() + GAME.leadMs), null, attempt + 1),
    };
    for (let i = 0; i < total; i += 1) {
      changes[`results/${i}/${uid}`] = null;
      changes[`answers/${i}/${uid}`] = null;
    }
    this.write(uid, changes);
  }

  write(uid, changes) {
    this.pending.add(uid);
    update(ref(this.db, `games/${this.code}`), changes)
      .catch((err) => {
        console.error(err);
        this.pauseUntil = serverNow() + 3000; // fără bucle de scrieri refuzate
      })
      .finally(() => {
        this.pending.delete(uid);
        this.schedule();
      });
  }

  finish() {
    if (this.finishing) return;
    this.finishing = true;
    update(ref(this.db), {
      [`games/${this.code}/session/status`]: "final",
      [`games/${this.code}/session/finishedAt`]: serverTimestamp(),
      [`hostGames/${this.hostUid}/${this.code}/status`]: "final",
    }).catch((err) => {
      console.error(err);
      this.finishing = false;
      this.pauseUntil = serverNow() + 3000;
      this.schedule();
    });
  }
}
