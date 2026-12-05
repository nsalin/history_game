import { GAME } from "./config.js";

// Ca la Kahoot: răspunsul corect dat imediat ia punctajul maxim, cel dat în ultima clipă ia jumătate.
export function points(ok, responseMs, timeSec) {
  if (!ok) return 0;
  const total = timeSec * 1000;
  const used = Math.min(Math.max(responseMs ?? total, 0), total) / total;
  return Math.round(GAME.maxPoints * (1 - used / 2));
}

// Clasamentul: scor, apoi numărul de răspunsuri corecte, apoi cine a intrat primul.
export function ranking(players) {
  return Object.entries(players || {})
    .filter(([, p]) => p && p.name)
    .map(([uid, p]) => ({ uid, ...p, score: p.score || 0, correct: p.correct || 0 }))
    .sort((a, b) => b.score - a.score || b.correct - a.correct || (a.joinedAt || 0) - (b.joinedAt || 0));
}
