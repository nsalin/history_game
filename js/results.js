// Exportul rezultatelor unui joc într-un .xlsx (SheetJS, global XLSX), în limba host-ului:
// clasament (ultima încercare), răspunsuri (toate încercările), întrebări, încercări, sesiune.
// Datele vin din baza de date (games/{cod}), deci orice joc din „Jocurile mele” se poate exporta oricând.
import { ranking } from "./scoring.js";
import { LETTERS } from "./ui.js";
import { t, locale } from "./i18n.js";

function sheet(rows, widths) {
  const ws = window.XLSX.utils.json_to_sheet(rows);
  ws["!cols"] = widths.map((wch) => ({ wch }));
  return ws;
}

const seconds = (ms) => +(ms / 1000).toFixed(2);
const list = (value) => (Array.isArray(value) ? value : Object.values(value || {}));
const when = (ms) => (ms ? new Date(ms).toLocaleString(locale()) : "");

export function exportResults({ code, mode, lang, createdAt, source, questions, players, results, history }) {
  const XLSX = window.XLSX;
  const ranked = ranking(players);
  const current = (i, uid) => (results && results[i] && results[i][uid]) || null;

  // toate încercările fiecărui jucător: cele din istoric, apoi cea curentă (care contează în clasament)
  const attempts = new Map();
  for (const p of ranked) {
    const past = Object.entries((history && history[p.uid]) || {})
      .filter(([, a]) => a)
      .map(([n, a]) => ({ n: Number(n), score: a.score || 0, correct: a.correct || 0, finishedAt: a.finishedAt, answers: a.answers || {}, counts: false }))
      .sort((a, b) => a.n - b.n);
    const answers = {};
    questions.forEach((_, i) => {
      const r = current(i, p.uid);
      if (r) answers[i] = r;
    });
    past.push({ n: p.attempt || 1, score: p.score, correct: p.correct, finishedAt: p.finishedAt, answers, counts: true });
    attempts.set(p.uid, past);
  }
  const answered = (a) => questions.map((_, i) => a.answers[i]).filter((r) => r && r.c);

  const standings = ranked.map((p, k) => {
    const last = attempts.get(p.uid).at(-1);
    const done = answered(last);
    const time = done.reduce((s, r) => s + (r.ms || 0), 0);
    return {
      [t("xRank")]: k + 1,
      [t("xName")]: p.name,
      [t("xScore")]: p.score,
      [t("xCorrect")]: p.correct,
      [t("xAnswered")]: done.length,
      [t("xAvgTime")]: done.length ? seconds(time / done.length) : "",
      [t("xAttemptsN")]: attempts.get(p.uid).length,
      [t("xPrevScores")]: attempts.get(p.uid).slice(0, -1).map((a) => a.score).join(", "),
    };
  });

  const answerRows = [];
  questions.forEach((q, i) => {
    for (const p of ranked) {
      for (const a of attempts.get(p.uid)) {
        const r = a.answers[i];
        if (!r) continue;
        answerRows.push({
          [t("xNo")]: i + 1,
          [t("xQuestion")]: q.text,
          [t("xPlayer")]: p.name,
          [t("xAttempt")]: a.n,
          [t("xAnswer")]: r.c ? `${r.c} · ${q.options[r.c] ?? ""}` : "—",
          [t("xIsCorrect")]: r.ok ? t("yes") : t("no"),
          [t("xTime")]: r.ms != null ? seconds(r.ms) : "",
          [t("xPoints")]: r.pts || 0,
        });
      }
    }
  });

  // statistica pe întrebări folosește ultima încercare a fiecăruia, ca și clasamentul
  const summary = questions.map((q, i) => {
    const rs = ranked.map((p) => current(i, p.uid)).filter(Boolean);
    const row = { [t("xNo")]: i + 1, [t("xQuestion")]: q.text, [t("xCorrectAnswer")]: `${q.correct} · ${q.options[q.correct]}` };
    for (const l of LETTERS) row[l] = q.options[l] != null && rs.length ? rs.filter((r) => r.c === l).length : "";
    row[t("xHowMany")] = rs.length ? rs.filter((r) => r.c).length : t("xNotPlayed");
    row[t("xCorrectPct")] = rs.length ? Math.round((rs.filter((r) => r.ok).length / rs.length) * 100) : "";
    return row;
  });

  const attemptRows = [];
  for (const p of ranked) {
    for (const a of attempts.get(p.uid)) {
      attemptRows.push({
        [t("xPlayer")]: p.name,
        [t("xAttempt")]: a.n,
        [t("xScore")]: a.score,
        [t("xCorrect")]: a.correct,
        [t("xAnswered")]: answered(a).length,
        [t("xFinishedAt")]: a.finishedAt ? when(a.finishedAt) : t("xInProgress"),
        [t("xCounts")]: a.counts ? t("yes") : t("no"),
      });
    }
  }

  const played = questions.filter((_, i) => ranked.some((p) => current(i, p.uid))).length;
  const session = [
    { [t("xField")]: t("xCode"), [t("xValue")]: code },
    { [t("xField")]: t("xMode"), [t("xValue")]: mode === "self" ? t("modeSelf") : mode === "sync" ? t("modeSync") : mode || "" },
    { [t("xField")]: t("xPlayersLang"), [t("xValue")]: String(lang || "ro").toUpperCase() },
    { [t("xField")]: t("xCreated"), [t("xValue")]: when(createdAt) },
    { [t("xField")]: t("xExported"), [t("xValue")]: when(Date.now()) },
    { [t("xField")]: t("xPlayers"), [t("xValue")]: standings.length },
    { [t("xField")]: t("xPlayed"), [t("xValue")]: t("xPlayedOf", { played, n: questions.length }) },
    { [t("xField")]: t("xSource"), [t("xValue")]: source || "" },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet(standings, [6, 24, 9, 18, 26, 24, 10, 20]), t("xLeaderboard"));
  XLSX.utils.book_append_sheet(wb, sheet(answerRows, [5, 60, 22, 10, 34, 8, 9, 8]), t("xAnswers"));
  XLSX.utils.book_append_sheet(wb, sheet(summary, [5, 60, 34, 5, 5, 5, 5, 11, 12]), t("xQuestions"));
  XLSX.utils.book_append_sheet(wb, sheet(attemptRows, [24, 10, 9, 18, 26, 22, 14]), t("xAttempts"));
  XLSX.utils.book_append_sheet(wb, sheet(session, [22, 60]), t("xSession"));
  const stamp = new Date().toISOString().slice(0, 16).replace("T", "_").replace(":", "-");
  XLSX.writeFile(wb, `InForma_Quiz_${code}_${stamp}.xlsx`);
}
