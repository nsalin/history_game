export const LETTERS = ["A", "B", "C", "D"];
export const SHAPES = { A: "▲", B: "◆", C: "●", D: "■" };

export function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

// „1 jucător”, „5 jucători”, „20 de jucători” (în română, „de” apare de la 20 în sus).
export function plural(n, one, many) {
  if (n === 1) return `1 ${one}`;
  const de = n % 100 >= 20 || (n >= 100 && n % 100 === 0) ? "de " : "";
  return `${n} ${de}${many}`;
}

// Codul jocului, ușor de citit de pe proiector: „482 913”.
export function spaced(code) {
  const c = String(code || "");
  return `${c.slice(0, 3)} ${c.slice(3)}`;
}

// Pozele se descarcă dinainte, ca întrebarea să apară deodată cu poza ei.
const preloaded = new Map();
export function preload(...urls) {
  for (const url of urls) {
    if (!url || preloaded.has(url)) continue;
    const img = new Image();
    img.src = url;
    preloaded.set(url, img);
  }
}
