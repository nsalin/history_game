// Întrebările: din Google Sheets (CSV) sau dintr-un fișier .xlsx / .csv de pe laptopul host-ului.
// Folosește bibliotecile globale Papa (PapaParse) și XLSX (SheetJS), încărcate în host.html.
import { GAME } from "./config.js";
import { LETTERS } from "./ui.js";

// Numele coloanelor se recunosc fără diacritice, majuscule sau ce e în paranteze:
// „Răspuns corect (A, B, C sau D)” → „raspuns corect”, „Varianta A” → „varianta a”. Merg și numele vechi (question, A, correct…).
function headerKey(header) {
  return String(header ?? "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const COLUMNS = [
  ["question", /^(question|intrebare|intrebarea)$/],
  ["correct", /^(correct|corect|corecta|raspuns|raspunsul|raspuns corect|raspunsul corect|varianta corecta)$/],
  ["time", /^(time|timp|timpul|secunde|durata)$/],
  ["image", /^(image|img|imagine|imaginea|poza|link imagine|url imagine|imagine link|imagine url)$/],
];

function column(header) {
  const h = headerKey(header);
  const option = h.match(/^(?:varianta|optiunea|raspunsul|raspuns|option|answer)?\s*([abcd])$/);
  if (option) return option[1].toUpperCase();
  const hit = COLUMNS.find(([, re]) => re.test(h));
  return hit ? hit[0] : null;
}

// Linkul obișnuit al foii (…/edit#gid=0) se citește prin „export” CSV, cu „gviz” ca rezervă dacă browserul îl blochează.
// Linkurile „Publicare pe web” (…/pubhtml sau …/pub?…) devin …/pub?output=csv, pentru aceeași filă.
export function csvUrls(input) {
  const url = String(input || "").trim();
  const gid = (url.match(/[#&?]gid=(\d+)/) || [])[1];
  const pub = url.match(/^(.*\/spreadsheets\/d\/e\/[\w-]+)\/pub(html)?\b/);
  if (pub) return [`${pub[1]}/pub?output=csv${gid ? `&gid=${gid}&single=true` : ""}`];
  const m = url.match(/docs\.google\.com\/spreadsheets\/d\/([\w-]{20,})/);
  if (m) {
    // fără gid, Google exportă prima filă a foii
    const base = `https://docs.google.com/spreadsheets/d/${m[1]}`;
    const tab = gid ? `&gid=${gid}` : "";
    return [`${base}/export?format=csv${tab}`, `${base}/gviz/tq?tqx=out:csv&headers=1${tab}`];
  }
  return [url];
}

// Imaginile din Google Drive (partajate „Oricine are linkul”) se afișează prin adresa lor publică de pe googleusercontent.com,
// care merge și în rețelele care blochează drive.google.com.
export function imageUrl(raw) {
  const s = String(raw || "").trim();
  if (!s) return null;
  if (/drive\.google\.com|docs\.google\.com/.test(s)) {
    const m = s.match(/\/d\/([\w-]{20,})/) || s.match(/[?&]id=([\w-]{20,})/);
    if (m) return `https://lh3.googleusercontent.com/d/${m[1]}=w1600`;
  }
  return s;
}

function fromCsv(text) {
  return window.Papa.parse(text, { header: true, skipEmptyLines: "greedy" }).data;
}

const UNREACHABLE = "Nu am putut citi foaia. Verifică dacă e partajată „Oricine are linkul · Vizualizator” (sau publicată pe web) "
  + "și dacă rețeaua nu blochează docs.google.com. Altfel, descarcă foaia ca .xlsx și încarc-o mai jos.";

async function readCsv(url) {
  let res;
  try {
    res = await fetch(url, { cache: "no-store" });
  } catch {
    throw Object.assign(new Error(UNREACHABLE), { unreachable: true });
  }
  if (!res.ok) throw new Error(`Nu am putut citi foaia (cod ${res.status}). Partajeaz-o „Oricine are linkul · Vizualizator” sau publică-o pe web.`);
  const text = await res.text();
  if (/^\s*<(!doctype|html)/i.test(text)) {
    throw new Error("Linkul a întors o pagină de autentificare, nu tabelul. Partajează foaia „Oricine are linkul · Vizualizator”.");
  }
  return text;
}

export async function rowsFromUrl(input) {
  const errors = [];
  for (const url of csvUrls(input)) {
    try {
      return fromCsv(await readCsv(url));
    } catch (err) {
      errors.push(err);
    }
  }
  // Un răspuns de la Google (cod, pagină de login) spune mai mult decât o cerere blocată.
  throw errors.find((e) => !e.unreachable) || errors[0];
}

export async function rowsFromFile(file) {
  if (/\.csv$/i.test(file.name)) return fromCsv(await file.text());
  const wb = window.XLSX.read(await file.arrayBuffer(), { type: "array" });
  return window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "", raw: false });
}

export function normalize(rows) {
  const questions = [];
  const errors = [];
  rows.forEach((row, i) => {
    const r = {};
    for (const [h, v] of Object.entries(row)) {
      const k = column(h);
      if (k) r[k] = String(v ?? "").trim();
    }
    if (!Object.values(r).some(Boolean)) return;
    const options = {};
    const letters = [];
    for (const l of LETTERS) {
      if (r[l]) { options[l] = r[l]; letters.push(l); }
    }
    const correct = (r.correct || "").toUpperCase().replace(/[^ABCD]/g, "").slice(0, 1);
    const time = r.time ? parseInt(r.time, 10) : GAME.defaultTime;
    const problems = [];
    if (!r.question) problems.push("lipsește întrebarea");
    if (letters.length < 2) problems.push("trebuie cel puțin două variante");
    if (!correct) problems.push("lipsește răspunsul corect (A, B, C sau D)");
    else if (!options[correct]) problems.push(`varianta corectă ${correct} este goală`);
    if (!Number.isFinite(time) || time < 5 || time > 240) problems.push("timpul trebuie să fie între 5 și 240 de secunde");
    if (problems.length) {
      errors.push(`Rândul ${i + 2}: ${problems.join("; ")}.`);
      return;
    }
    questions.push({ text: r.question, options, letters, correct, time, image: imageUrl(r.image) });
  });
  if (!questions.length && !errors.length) {
    errors.push("Nu am găsit întrebări. Primul rând trebuie să aibă titlurile coloanelor: Întrebare, Varianta A, Varianta B, Varianta C, Varianta D, Răspuns corect, Timp (secunde), Imagine.");
  }
  return { questions, errors };
}
