// Exportul rezultatelor într-un .xlsx (SheetJS, global XLSX): clasament, răspunsuri, întrebări, sesiune.
import { ranking } from "./scoring.js";

function sheet(rows, widths) {
  const ws = window.XLSX.utils.json_to_sheet(rows);
  ws["!cols"] = widths.map((wch) => ({ wch }));
  return ws;
}

export function exportResults(game, players) {
  const XLSX = window.XLSX;
  const log = game.log.filter(Boolean);
  const total = game.questions.length;
  const stats = {};
  for (const entry of log) {
    for (const r of entry.rows) {
      const s = (stats[r.uid] ||= { answered: 0, time: 0 });
      if (r.c) { s.answered += 1; s.time += r.rt || 0; }
    }
  }

  const standings = ranking(players).map((p, i) => {
    const s = stats[p.uid] || { answered: 0, time: 0 };
    return {
      "Loc": i + 1,
      "Nume": p.name,
      "Scor": p.score,
      "Răspunsuri corecte": p.correct,
      "Întrebări la care a răspuns": s.answered,
      "Timp mediu de răspuns (s)": s.answered ? +(s.time / s.answered / 1000).toFixed(2) : "",
    };
  });

  const answers = [];
  for (const entry of log) {
    const q = game.questions[entry.index];
    for (const r of entry.rows) {
      answers.push({
        "Nr.": entry.index + 1,
        "Întrebarea": q.text,
        "Jucător": r.name,
        "Răspuns": r.c ? `${r.c} · ${q.options[r.c] ?? ""}` : "—",
        "Corect": r.ok ? "da" : "nu",
        "Timp (s)": r.rt != null ? +(r.rt / 1000).toFixed(2) : "",
        "Puncte": r.pts,
      });
    }
  }

  const questions = game.questions.map((q, i) => {
    const e = game.log[i];
    const n = e ? e.rows.filter((r) => r.c).length : 0;
    const ok = e ? e.rows.filter((r) => r.ok).length : 0;
    return {
      "Nr.": i + 1,
      "Întrebarea": q.text,
      "Răspuns corect": `${q.correct} · ${q.options[q.correct]}`,
      "A": e ? e.counts.A ?? "" : "",
      "B": e ? e.counts.B ?? "" : "",
      "C": e ? e.counts.C ?? "" : "",
      "D": e ? e.counts.D ?? "" : "",
      "Au răspuns": e ? n : "nejucată",
      "Corecte (%)": e && e.rows.length ? Math.round((ok / e.rows.length) * 100) : "",
    };
  });

  const session = [
    { "Câmp": "Joc", "Valoare": game.gameId },
    { "Câmp": "Început", "Valoare": new Date(game.startedAt).toLocaleString("ro-RO") },
    { "Câmp": "Exportat", "Valoare": new Date().toLocaleString("ro-RO") },
    { "Câmp": "Jucători", "Valoare": standings.length },
    { "Câmp": "Întrebări jucate", "Valoare": `${log.length} din ${total}` },
    { "Câmp": "Sursa întrebărilor", "Valoare": game.source },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet(standings, [6, 24, 9, 18, 26, 24]), "Clasament");
  XLSX.utils.book_append_sheet(wb, sheet(answers, [5, 60, 22, 34, 8, 9, 8]), "Răspunsuri");
  XLSX.utils.book_append_sheet(wb, sheet(questions, [5, 60, 34, 5, 5, 5, 5, 11, 12]), "Întrebări");
  XLSX.utils.book_append_sheet(wb, sheet(session, [20, 60]), "Sesiune");
  const stamp = new Date().toISOString().slice(0, 16).replace("T", "_").replace(":", "-");
  XLSX.writeFile(wb, `InForma_Quiz_rezultate_${stamp}.xlsx`);
}
