// Exportul rezultatelor unui joc într-un .xlsx (SheetJS, global XLSX): clasament, răspunsuri, întrebări, sesiune.
// Datele vin din baza de date (games/{cod}), deci orice joc din „Jocurile mele” se poate exporta oricând.
import { ranking } from "./scoring.js";
import { LETTERS } from "./ui.js";

const MODES = { self: "În ritmul fiecăruia", sync: "Toți odată" };

function sheet(rows, widths) {
  const ws = window.XLSX.utils.json_to_sheet(rows);
  ws["!cols"] = widths.map((wch) => ({ wch }));
  return ws;
}

const seconds = (ms) => +(ms / 1000).toFixed(2);

export function exportResults({ code, mode, createdAt, source, questions, players, results }) {
  const XLSX = window.XLSX;
  const list = ranking(players);
  const res = (i, uid) => (results && results[i] && results[i][uid]) || null;

  const standings = list.map((p, k) => {
    let answered = 0;
    let time = 0;
    questions.forEach((_, i) => {
      const r = res(i, p.uid);
      if (r && r.c) {
        answered += 1;
        time += r.ms || 0;
      }
    });
    return {
      "Loc": k + 1,
      "Nume": p.name,
      "Scor": p.score,
      "Răspunsuri corecte": p.correct,
      "Întrebări la care a răspuns": answered,
      "Timp mediu de răspuns (s)": answered ? seconds(time / answered) : "",
    };
  });

  const answers = [];
  questions.forEach((q, i) => {
    for (const p of list) {
      const r = res(i, p.uid);
      if (!r) continue;
      answers.push({
        "Nr.": i + 1,
        "Întrebarea": q.text,
        "Jucător": p.name,
        "Răspuns": r.c ? `${r.c} · ${q.options[r.c] ?? ""}` : "—",
        "Corect": r.ok ? "da" : "nu",
        "Timp (s)": r.ms != null ? seconds(r.ms) : "",
        "Puncte": r.pts || 0,
      });
    }
  });

  const summary = questions.map((q, i) => {
    const rs = list.map((p) => res(i, p.uid)).filter(Boolean);
    const row = { "Nr.": i + 1, "Întrebarea": q.text, "Răspuns corect": `${q.correct} · ${q.options[q.correct]}` };
    for (const l of LETTERS) row[l] = q.options[l] != null && rs.length ? rs.filter((r) => r.c === l).length : "";
    row["Au răspuns"] = rs.length ? rs.filter((r) => r.c).length : "nejucată";
    row["Corecte (%)"] = rs.length ? Math.round((rs.filter((r) => r.ok).length / rs.length) * 100) : "";
    return row;
  });

  const played = questions.filter((_, i) => list.some((p) => res(i, p.uid))).length;
  const session = [
    { "Câmp": "Codul jocului", "Valoare": code },
    { "Câmp": "Mod", "Valoare": MODES[mode] || mode || "" },
    { "Câmp": "Creat", "Valoare": createdAt ? new Date(createdAt).toLocaleString("ro-RO") : "" },
    { "Câmp": "Exportat", "Valoare": new Date().toLocaleString("ro-RO") },
    { "Câmp": "Jucători", "Valoare": standings.length },
    { "Câmp": "Întrebări jucate", "Valoare": `${played} din ${questions.length}` },
    { "Câmp": "Sursa întrebărilor", "Valoare": source || "" },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet(standings, [6, 24, 9, 18, 26, 24]), "Clasament");
  XLSX.utils.book_append_sheet(wb, sheet(answers, [5, 60, 22, 34, 8, 9, 8]), "Răspunsuri");
  XLSX.utils.book_append_sheet(wb, sheet(summary, [5, 60, 34, 5, 5, 5, 5, 11, 12]), "Întrebări");
  XLSX.utils.book_append_sheet(wb, sheet(session, [20, 60]), "Sesiune");
  const stamp = new Date().toISOString().slice(0, 16).replace("T", "_").replace(":", "-");
  XLSX.writeFile(wb, `InForma_Quiz_${code}_${stamp}.xlsx`);
}
