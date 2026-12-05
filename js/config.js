// Configurația Firebase a proiectului (Firebase Console → Project settings → Your apps → Web app).
// Valorile sunt publice prin design (ajung oricum în browser); securitatea vine din database.rules.json.
export const firebaseConfig = {
  apiKey: "AIzaSyAOhvwaLbNwDLlDiq_MIbYnUvGneTmhN0A",
  authDomain: "kahootgame-e3e34.firebaseapp.com",
  databaseURL: "https://kahootgame-e3e34-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "kahootgame-e3e34",
  storageBucket: "kahootgame-e3e34.firebasestorage.app",
  messagingSenderId: "644072560945",
  appId: "1:644072560945:web:456264f1ed527dc444b810",
};

export const GAME = {
  title: "ÎN FORMĂ! · Quiz",
  defaultTime: 20,     // secunde, când coloana „time” e goală
  maxPoints: 1000,     // răspuns corect dat instantaneu; scade până la jumătate la final de timp
  graceMs: 1500,       // răspunsurile aflate pe drum când expiră timpul mai sunt acceptate atât
  feedbackMs: 2000,    // „în ritmul fiecăruia”: cât stă rezultatul pe telefon înainte de întrebarea următoare
  leadMs: 3000,        // „în ritmul fiecăruia”: numărătoarea de dinaintea primei întrebări
};
