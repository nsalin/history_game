// Conexiunea la Firebase, comună pentru host și jucători. Cu ?emu în URL se folosesc emulatoarele locale.
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import { getAuth, connectAuthEmulator } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import { getDatabase, connectDatabaseEmulator, ref, onValue } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-database.js";
import { firebaseConfig } from "./config.js";

export const EMU = new URLSearchParams(location.search).has("emu");

const EMU_CONFIG = {
  apiKey: "demo-key",
  authDomain: "demo-informa.firebaseapp.com",
  databaseURL: "https://demo-informa-default-rtdb.firebaseio.com",
  projectId: "demo-informa",
  appId: "demo-app",
};

export function isConfigured() {
  return EMU || !Object.values(firebaseConfig).some((v) => String(v).includes("PUNE_AICI"));
}

let offset = 0;
// Ora serverului Firebase, estimată local (pentru cronometru).
export function serverNow() {
  return Date.now() + offset;
}

export function connect() {
  if (!isConfigured()) {
    throw new Error("Firebase nu este configurat încă: completează js/config.js (pașii sunt în README.md).");
  }
  const app = initializeApp(EMU ? EMU_CONFIG : firebaseConfig);
  const auth = getAuth(app);
  const db = getDatabase(app);
  if (EMU) {
    connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
    connectDatabaseEmulator(db, "127.0.0.1", 9000);
    window.__quiz = { auth, db }; // doar pentru testele automate, pe emulator
  }
  onValue(ref(db, ".info/serverTimeOffset"), (s) => { offset = s.val() || 0; });
  return { app, auth, db };
}
