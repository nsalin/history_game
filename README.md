# ÎN FORMĂ! · Quiz

Un joc de tip Kahoot, făcut de noi pentru prezentarea despre psihologia Gestalt.
Proiectorul arată întrebarea, iar jucătorii răspund de pe telefon.

| Pagina | Pentru cine | Ce face |
|---|---|---|
| [`host.html`](host.html) | laptopul de la proiector | încarcă întrebările, deschide lobby-ul cu cod QR, conduce jocul, calculează punctele și exportă rezultatele |
| [`index.html`](index.html) | telefoanele | intrare cu nume, cele 4 butoane colorate, rezultatul după fiecare întrebare |

## Cum funcționează

Jocul are trei straturi, separate între ele:

1. **Întrebările** vin dintr-o foaie Google Sheets sau dintr-un fișier `.xlsx` / `.csv` de pe laptop. Se citesc cu PapaParse și SheetJS, direct în browserul host-ului.
2. **Sincronizarea în timp real** se face prin Firebase Realtime Database, cu autentificare Firebase:
   - jucătorii intră cu un cont anonim;
   - host-ul intră cu email și parolă.
3. **Paginile** sunt statice (HTML, CSS, JavaScript cu module ES), fără build. Sunt găzduite pe GitHub Pages.

Datele din baza de date:

| Nod | Cine scrie | Cine citește |
|---|---|---|
| `/session` | doar host-ul (starea jocului, întrebarea curentă **fără** răspunsul corect, iar după expirarea timpului răspunsul corect și statistica) | toți cei conectați |
| `/players/{uid}` | jucătorul își scrie numele; doar host-ul scrie scorul | toți cei conectați |
| `/answers/{întrebare}/{uid}` | jucătorul, **o singură dată**, doar cât întrebarea e deschisă și timpul nu a expirat | doar host-ul |

Răspunsurile corecte rămân în browserul host-ului până se închide întrebarea. Ce blochează regulile din [`database.rules.json`](database.rules.json):

- **Scorul:** un jucător nu își poate scrie singur scorul și nu poate schimba numele altcuiva.
- **Răspunsul:** nu poate răspunde de două ori, nu poate răspunde după oprirea timpului și nu poate răspunde la o întrebare care nu e cea curentă.
- **Răspunsurile celorlalți:** nu le poate citi.

## 1. Pregătirea Firebase (o singură dată)

Proiectul este `kahootgame-e3e34`. Configurația lui e deja în [`js/config.js`](js/config.js). Cheia `apiKey` e publică prin design; securitatea vine din reguli.

1. **Authentication → Sign-in method:**
   - activează **Anonymous**, pentru jucători;
   - activează **Email/Password**, pentru host.
2. **Authentication → Users:** contul de host există deja. UID-ul lui este scris în [`database.rules.json`](database.rules.json), în 4 locuri. Dacă schimbați contul de host, înlocuiți UID-ul în toate cele 4 locuri.
3. **Realtime Database → Rules:** lipește tot conținutul fișierului [`database.rules.json`](database.rules.json) și apasă **Publish**.
   - Variantă din terminal, din acest folder:

     ```powershell
     $env:NODE_OPTIONS = '--use-system-ca'   # doar în rețele cu proxy TLS (laptop de firmă)
     npx -y firebase-tools@15 login
     npx -y firebase-tools@15 deploy --only database --project kahootgame-e3e34
     ```

   - Verificare: în `host.html`, după autentificare, trebuie să apară **„✓ Contul are drept de host.”** Dacă apare avertismentul „Regulile publicate… nu dau drept de host”, înseamnă că în Firebase sunt alte reguli decât cele din fișier.
4. Opțional: **Google Cloud Console → APIs & Services → Credentials**. Poți restrânge cheia browserului la adresele site-ului (*HTTP referrers*), de exemplu `https://nsalin.github.io/*`.
   - Pentru autentificarea cu email/parolă și cea anonimă nu trebuie să adaugi domeniul la *Authorized domains*.

## 2. Întrebările

Primul rând al foii conține exact aceste coloane:

| question | A | B | C | D | correct | time | image |
|---|---|---|---|---|---|---|---|
| Ce protocol folosește Firebase? | HTTP | FTP | WebSockets | SMTP | C | 20 | img/q1.svg |

- **Variante:** `A`–`D`. Sunt necesare cel puțin 2 (de exemplu, pentru Adevărat/Fals).
- **`correct`:** litera variantei corecte.
- **`time`:** între 5 și 240 de secunde. Dacă e gol, se folosesc 20.
- **`image`:** opțională. Poate fi:
  - o cale din site (de exemplu `img/q1.svg`);
  - o adresă publică a unei imagini;
  - un link Google Drive spre o imagine partajată „Oricine are linkul”.
- **Nume de coloane în română:** sunt acceptate și `întrebare`, `corect`, `timp`, `imagine`.
- **Previzualizare:** după încărcare, host-ul arată un tabel cu întrebările și răspunsurile corecte. Verifică-l înainte de joc. Rândurile greșite sunt semnalate cu motivul.

Ai trei feluri de a încărca întrebările în `host.html`:

1. **Fișier `.xlsx` sau `.csv` de pe laptop.** E cel mai sigur: răspunsurile nu pleacă de pe laptop, iar jocul merge și dacă rețeaua blochează `docs.google.com`. Întrebările prezentării sunt în `private/intrebari.xlsx`. Acest fișier nu ajunge pe GitHub.
2. **Linkul obișnuit al foii Google Sheets.** Foaia trebuie partajată „Oricine are linkul · Vizualizator”.
   - Pagina citește întâi exportul CSV. Dacă browserul îl blochează, încearcă varianta `gviz`.
   - În varianta `gviz`, Google ghicește tipul fiecărei coloane. Celulele cu numere dintr-o coloană cu text pot ieși goale, așa că verifică tabelul.
3. **Linkul din „Fișier → Partajare → Publicați pe web”.** Merge atât linkul paginii, cât și cel de CSV.

Oricine are linkul foii poate vedea răspunsurile corecte, deci nu-l da jucătorilor. Linkul folosit ultima dată rămâne salvat în browserul host-ului.

## 3. Publicarea pe GitHub Pages

Site-ul stă în repository-ul public [`nsalin/history_game`](https://github.com/nsalin/history_game). E publicat cu GitHub Pages din ramura `main`, folderul rădăcină (**Settings → Pages → Deploy from a branch**).

- host: <https://nsalin.github.io/history_game/host.html>
- jucători: <https://nsalin.github.io/history_game/> (codul QR din lobby duce aici)

Pentru o modificare, urcă din nou fișierele schimbate:
- fie cu `relay.py push <fișier> --name <cale în repository>` (câte un commit pentru fiecare fișier);
- fie cu `git push`.

Pages republică site-ul în aproximativ un minut.

Tot ce e în repository e public. De aceea întrebările cu răspunsuri (`private/`) și parola (`firebase_info.txt`) nu se urcă niciodată. `.gitignore` le exclude doar când folosești `git`. Cu `relay.py` sau cu drag-and-drop pe github.com, trebuie să le lași deoparte de mână.

## 4. În ziua prezentării

1. Pe laptopul de la proiector deschide `host.html` și intră cu contul de host.
2. Încarcă întrebările (foaia sau fișierul `.xlsx`) și verifică tabelul.
3. Apasă **Deschide lobby-ul**. Jucătorii scanează codul QR și își scriu numele.
   - Cu **×** scoți un nume nepotrivit.
4. Apasă **Pornește jocul**. Tastele de pe host:
   - **Spațiu**, **Enter**, **→** sau **PageDown**: pasul următor (întrebare → răspunsul corect → clasament → …);
   - **F**: ecran complet.

   Întrebarea se închide singură când a expirat timpul sau când au răspuns toți.
5. La final apare podiumul. **Descarcă rezultatele (.xlsx)** salvează un fișier cu foile Clasament, Răspunsuri, Întrebări și Sesiune.

Dacă pagina host-ului se reîncarcă în timpul jocului, butonul **Continuă jocul** reia de unde a rămas.

Punctajul: un răspuns corect dat imediat primește 1000 de puncte. Valoarea scade liniar până la 500 la expirarea timpului. Un răspuns greșit primește 0. La egalitate de puncte, contează numărul de răspunsuri corecte, apoi cine a intrat primul.

Testează rețeaua laptopului de la proiector cu o zi înainte. Laptopurile de firmă pot bloca `docs.google.com`; în acest caz folosește fișierul `.xlsx`. Pe planul gratuit Spark sunt permise până la 100 de conexiuni simultane, suficient pentru o sală de curs.

## 5. Testare locală, cu emulatoarele Firebase

Ai nevoie de Node.js și Java 21. Pornește emulatoarele într-un terminal și site-ul în altul:

```powershell
npx -y firebase-tools@15 emulators:start --only auth,database --project demo-informa
python -m http.server 8765
```

Apoi creează în emulator un cont de host cu UID-ul din reguli:

```powershell
$body = @{ localId = 'dEZdXEQnb5h3kEwGNN0DRR6GH272'; email = 'host@test.local'; password = 'parola-de-test' } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/projects/demo-informa/accounts' `
  -Headers @{ Authorization = 'Bearer owner' } -ContentType 'application/json' -Body $body
```

Deschide `http://127.0.0.1:8765/host.html?emu` și `http://127.0.0.1:8765/index.html?emu`. Parametrul `?emu` conectează paginile la emulatoare, nu la proiectul real.

## Fișiere

| Fișier | Ce conține |
|---|---|
| [`js/config.js`](js/config.js) | configurația Firebase și setările jocului (timp implicit, puncte, toleranța de rețea) |
| [`js/host.js`](js/host.js), [`js/player.js`](js/player.js) | logica paginii host-ului și a telefonului |
| [`js/questions.js`](js/questions.js) | citirea întrebărilor din foaie sau fișier și validarea lor |
| [`js/scoring.js`](js/scoring.js), [`js/results.js`](js/results.js) | punctajul, clasamentul și exportul `.xlsx` |
| [`database.rules.json`](database.rules.json) | regulile de securitate ale bazei de date |
| [`img/`](img/) | ilustrațiile întrebărilor |
| [`lib/`](lib/) | PapaParse, SheetJS și qrcode-generator, cu licențele lor |
| `private/`, `firebase_info.txt` | întrebările cu răspunsuri și datele contului de host. Rămân doar pe laptop, nu ajung pe GitHub |
