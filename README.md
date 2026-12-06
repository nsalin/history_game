# ÎN FORMĂ! · Quiz

Un joc de tip Kahoot, făcut de noi pentru prezentarea despre psihologia Gestalt.
Proiectorul arată codul QR și clasamentul, iar jucătorii răspund de pe telefon. Fiecare joc are codul lui de 6 cifre, deci pot rula mai multe jocuri deodată. Interfața e în română sau engleză: host-ul își alege limba lui și, separat, limba jucătorilor.

| Pagina | Pentru cine | Ce face |
|---|---|---|
| [`host.html`](host.html) | laptopul de la proiector | încarcă întrebările, creează jocuri, arată lobby-ul cu cod QR, conduce jocul, calculează punctele și exportă rezultatele |
| [`index.html`](index.html) | telefoanele | intrare cu codul jocului și un nume, cele 4 butoane colorate, rezultatul după fiecare întrebare |

## Cele două moduri

Modul se alege la crearea fiecărui joc:

- **În ritmul fiecăruia** (implicit):
  - Fiecare jucător trece la întrebarea următoare imediat ce a răspuns, fără să-i aștepte pe ceilalți.
  - După fiecare răspuns, telefonul arată 2 secunde dacă a fost corect și câte puncte a primit. Nu arată varianta corectă, ca să nu se poată sufla în sală.
  - Pe proiector apare clasamentul live, cu progresul fiecăruia.
  - **Joacă din nou:** cine a terminat poate relua întrebările de la început, cât timp jocul e în desfășurare.
    - Scorul i se resetează, iar în clasament contează ultima încercare.
    - Host-ul vede pe proiector „încercarea 2 · înainte: …”. Toate încercările, cu toate răspunsurile, sunt în exportul `.xlsx`.
    - Jocul nu se încheie singur, ca butonul să rămână la îndemâna tuturor, inclusiv a ultimului care termină. Îl încheie host-ul, cu **Încheie jocul** sau cu Spațiu după ce au terminat toți. După aceea nu se mai poate relua.
- **Toți odată**: întrebarea apare pe proiector, toți răspund în același timp, iar host-ul trece mai departe cu Spațiu (întrebare → răspunsul corect → clasament).

## Cum funcționează

Jocul are trei straturi, separate între ele:

1. **Întrebările** vin dintr-o foaie Google Sheets sau dintr-un fișier `.xlsx` / `.csv` de pe laptop. Se citesc cu PapaParse și SheetJS, direct în browserul host-ului.
2. **Sincronizarea în timp real** se face prin Firebase Realtime Database, cu autentificare Firebase:
   - jucătorii intră cu un cont anonim;
   - host-ul intră cu email și parolă.
3. **Paginile** sunt statice (HTML, CSS, JavaScript cu module ES), fără build. Sunt găzduite pe GitHub Pages.

Pagina host-ului punctează răspunsurile. În modul „în ritmul fiecăruia”, ea trimite fiecărui jucător și întrebarea următoare. De aceea, cât durează jocul, trebuie să fie deschisă o pagină de host cu același cont.

Datele din baza de date:

| Nod | Cine scrie | Cine citește |
|---|---|---|
| `/hosts/{uid}` | nimeni din joc; se completează din Firebase Console (conturile care pot crea jocuri) | fiecare cont își vede doar intrarea lui |
| `/hostGames/{uid}/{cod}` | host-ul (lista „Jocurile mele”) | doar host-ul respectiv |
| `/games/{cod}/quiz` | host-ul: întrebările **cu** răspunsurile corecte | doar host-ul jocului |
| `/games/{cod}/session` | host-ul: starea jocului și limba jucătorilor; în modul „toți odată”, și întrebarea curentă, **fără** răspunsul corect | toți cei conectați |
| `/games/{cod}/players/{uid}` | jucătorul își scrie numele; doar host-ul scrie scorul, progresul și numărul încercării | toți cei conectați |
| `/games/{cod}/turn/{uid}` | host-ul: întrebarea curentă a jucătorului și dacă a răspuns bine la cea dinainte (modul „în ritmul fiecăruia”) | doar jucătorul respectiv |
| `/games/{cod}/answers/{întrebare}/{uid}` | jucătorul, **o singură dată**, doar la întrebarea lui curentă și doar cât timp e deschisă. Tot aici scrie și cererea „Joacă din nou” (`answers/again`), răspunzând la ecranul de final | doar host-ul |
| `/games/{cod}/results` | host-ul: punctele pentru fiecare răspuns din încercarea curentă, folosite la export | doar host-ul |
| `/games/{cod}/history/{uid}` | host-ul: încercările anterioare ale fiecărui jucător, cu toate răspunsurile | doar host-ul |

Ce blochează regulile din [`database.rules.json`](database.rules.json):

- **Scorul:** un jucător nu își poate scrie singur scorul și nu poate schimba numele altcuiva.
- **Răspunsul:** nu poate răspunde de două ori, nu poate răspunde după expirarea timpului și nu poate răspunde la o întrebare la care n-a ajuns.
- **Ce nu vede jucătorul:** răspunsurile corecte, răspunsurile celorlalți și întrebările lor curente.
- **Jocurile:** doar conturile din `/hosts` pot crea jocuri, iar fiecare host își vede și își modifică doar jocurile lui.

## 1. Pregătirea Firebase (o singură dată)

Proiectul este `kahootgame-e3e34`. Configurația lui e deja în [`js/config.js`](js/config.js). Cheia `apiKey` e publică prin design; securitatea vine din reguli.

1. **Authentication → Sign-in method:**
   - activează **Anonymous**, pentru jucători;
   - activează **Email/Password**, pentru host-uri.
2. **Realtime Database → Rules:** lipește tot conținutul fișierului [`database.rules.json`](database.rules.json) și apasă **Publish**.
   - Variantă din terminal, din acest folder:

     ```powershell
     $env:NODE_OPTIONS = '--use-system-ca'   # doar în rețele cu proxy TLS (laptop de firmă)
     npx -y firebase-tools@15 login
     npx -y firebase-tools@15 deploy --only database --project kahootgame-e3e34
     ```

3. **Realtime Database → Data:** adaugă contul de host în lista `hosts`.
   - UID-ul contului e în **Authentication → Users**, coloana *User UID*. Îl arată și `host.html`, după autentificare, cu butonul **Copiază**.
   - Lângă numele bazei de date apasă **+**. La *Key* scrie `hosts`, apoi apasă **+** lângă el și adaugă un copil: *Key* = UID-ul, *Value* = `true`. Apasă **Add**.
   - Pentru încă un host: creează-i cont în **Authentication → Users** și adaugă-i UID-ul tot sub `hosts`. Ca să scoți un host, șterge-i cheia.
4. Verificare: în `host.html`, după autentificare, trebuie să apară **„✓ Contul are drept de host.”**
   - „Regulile publicate în Firebase nu sunt cele ale jocului”: publică din nou `database.rules.json` (pasul 2).
   - „Contul acesta nu e în lista de host-uri”: adaugă UID-ul afișat sub `hosts` (pasul 3).
5. Opțional: **Google Cloud Console → APIs & Services → Credentials**. Poți restrânge cheia browserului la adresele site-ului (*HTTP referrers*), de exemplu `https://nsalin.github.io/*`.
   - Pentru autentificarea cu email/parolă și cea anonimă nu trebuie să adaugi domeniul la *Authorized domains*.

## 2. Întrebările

Întrebările prezentării sunt în foaia Google **„InForma Quiz – întrebări”** din folderul Drive `game`. Același conținut e și în `private/intrebari.xlsx`. Fila „Cum se completează” din foaie explică pe scurt fiecare coloană.

Primul rând al foii conține titlurile coloanelor:

| Întrebare | Varianta A | Varianta B | Varianta C | Varianta D | Răspuns corect (A, B, C sau D) | Timp (secunde) | Imagine (link Google Drive, opțional) |
|---|---|---|---|---|---|---|---|
| Ce protocol folosește Firebase? | HTTP | FTP | WebSockets | SMTP | C | 20 | https://drive.google.com/file/d/…/view?usp=sharing |

- **Variante:** sunt necesare cel puțin A și B (de exemplu, pentru Adevărat/Fals). C și D pot rămâne goale.
- **Răspuns corect:** litera variantei corecte. În foaie, celula are o listă cu A, B, C, D.
- **Timp:** între 5 și 240 de secunde. Dacă e gol, se folosesc 20.
- **Imagine:** opțională. Apare pe proiector, iar în modul „în ritmul fiecăruia” și pe telefon.
  - Din Google Drive: urcă poza (PNG sau JPG) în folderul `game/imagini`, apoi pe poză **Partajează → Copiază linkul** și lipește linkul în coloană.
  - Poza trebuie să fie partajată „Oricine are linkul”. Folderul `game` e deja partajat așa, deci pozele urcate acolo se văd în joc.
  - Pagina afișează poza de la adresa ei publică de pe `lh3.googleusercontent.com`. Adresa asta merge și în rețelele care blochează `drive.google.com`.
  - Merge și o cale din site (de exemplu `img/q1.svg`) sau adresa publică a oricărei imagini de pe internet.
  - Ca să schimbi o poză, urci alta în Drive și îi pui linkul în foaie. Jocurile create după aceea o folosesc, fără nicio modificare pe site.
  - Pozele se descarcă dinainte: telefonul o ia pe cea a întrebării următoare cât arată rezultatul sau numărătoarea, iar proiectorul le ia pe toate din lobby. Locul pozei e rezervat pe ecran, așa că butoanele nu se mișcă dacă poza întârzie.
- **Titlurile coloanelor:** se recunosc și fără diacritice și fără ce e în paranteze (de exemplu `Raspuns corect`, `Timp`, `Imagine`). Merg și numele vechi: `question`, `A`–`D`, `correct`, `time`, `image`.
- **Limbile:** lângă întrebări (coloanele J și K) sunt două setări, **Limba host-ului (RO/EN)** și **Limba jucătorilor (RO/EN)**, completate pe primul rând, din listă.
  - Pot fi diferite: de exemplu host-ul în română și jucătorii în engleză.
  - Când host-ul încarcă foaia, pagina lui trece pe limba host-ului din foaie. Limba jucătorilor devine valoarea implicită pentru jocurile noi.
  - Se recunosc și `Host language` / `Players' language`, iar valorile pot fi scrise și întreg (`Română`, `English`).
  - Dacă cele două coloane lipsesc, nu se schimbă nimic.
- **Previzualizare:** după încărcare, host-ul arată un tabel cu întrebările, răspunsurile corecte și pozele. Verifică-l înainte de joc. Rândurile greșite sunt semnalate cu motivul.

Ai trei feluri de a încărca întrebările în `host.html`:

1. **Linkul obișnuit al foii Google Sheets.** Foaia trebuie partajată „Oricine are linkul”.
   - Se citește prima filă a foii. Dacă linkul are `#gid=…`, se citește fila respectivă.
   - Pagina citește întâi exportul CSV. Dacă browserul îl blochează, încearcă varianta `gviz`.
   - În varianta `gviz`, Google ghicește tipul fiecărei coloane. Celulele cu numere dintr-o coloană cu text pot ieși goale, așa că verifică tabelul.
2. **Fișier `.xlsx` sau `.csv` de pe laptop.** Merge și dacă rețeaua blochează `docs.google.com`: în foaie, **Fișier → Descarcă → Microsoft Excel (.xlsx)**, apoi alege fișierul descărcat. Fișierul `private/intrebari.xlsx` nu ajunge pe GitHub.
3. **Linkul din „Fișier → Partajare → Publicați pe web”.** Merge atât linkul paginii, cât și cel de CSV.

Oricine are linkul foii poate vedea răspunsurile corecte, deci nu-l da jucătorilor.

Ultimele întrebări încărcate rămân salvate în browserul host-ului, și după o reîncărcare a paginii. La crearea unui joc, întrebările se copiază în joc. Acolo le poate citi doar host-ul.

## 3. Publicarea pe GitHub Pages

Site-ul stă în repository-ul public [`nsalin/history_game`](https://github.com/nsalin/history_game). E publicat cu GitHub Pages din ramura `main`, folderul rădăcină (**Settings → Pages → Deploy from a branch**).

- host: <https://nsalin.github.io/history_game/host.html>
- jucători: <https://nsalin.github.io/history_game/> (codul QR din lobby duce aici, cu codul jocului inclus)

Pentru o modificare, urcă din nou fișierele schimbate:
- fie cu `relay.py push <fișier> --name <cale în repository>` (câte un commit pentru fiecare fișier);
- fie cu `git push`.

Pages republică site-ul în aproximativ un minut.

Tot ce e în repository e public. De aceea întrebările cu răspunsuri (`private/`) și parola (`firebase_info.txt`) nu se urcă niciodată. `.gitignore` le exclude doar când folosești `git`. Cu `relay.py` sau cu drag-and-drop pe github.com, trebuie să le lași deoparte de mână.

## 4. Un joc, pas cu pas

1. Pe laptopul de la proiector deschide `host.html` și intră cu contul de host.
   - Limba ecranului se schimbă din comutatorul **RO | EN** din dreapta sus. Pagina o ține minte.
2. Încarcă întrebările (foaia sau fișierul `.xlsx`) și verifică tabelul.
3. La **Joc nou**, alege modul și **Limba jucătorilor** (RO sau EN), apoi apasă **Creează jocul**. Lobby-ul arată codul QR, adresa site-ului și codul jocului.
   - Jucătorii scanează codul QR, sau deschid adresa și scriu codul. Apoi își scriu numele.
   - Cu **×** scoți un nume nepotrivit.
   - Limba jucătorilor se poate schimba și din lobby (**RO | EN**, sus în dreapta). Telefoanele trec pe loc pe noua limbă.
4. Apasă **Pornește jocul** (sau Spațiu).
   - **În ritmul fiecăruia:**
     - Pe telefoane apare o numărătoare de 3 secunde, apoi prima întrebare. Fiecare merge mai departe în ritmul lui.
     - Dacă timpul expiră, telefonul arată „N-ai răspuns” și trece la întrebarea următoare.
     - Pe proiector apare clasamentul live. Cine întârzie poate intra și după start, cu același cod.
     - Cine a terminat poate apăsa **Joacă din nou** și reia întrebările de la început. În clasament contează ultima încercare, iar pe proiector apare „încercarea 2 · înainte: …”.
     - Jocul nu se încheie singur. Când au terminat toți, pe proiector apare „Toți au terminat. Apasă Spațiu pentru podium.”, iar **Încheie jocul** devine butonul principal. Îl poți încheia și mai devreme, cu **Încheie jocul** (cere confirmare; cine n-a terminat rămâne cu punctele de până atunci).
   - **Toți odată:**
     - **Spațiu**, **Enter**, **→** sau **PageDown** trec la pasul următor.
     - Întrebarea se închide singură când a expirat timpul sau când au răspuns toți.
   - **F**: ecran complet.
5. La final apare podiumul. **Descarcă rezultatele (.xlsx)** salvează un fișier, în limba host-ului, cu foile:
   - **Clasament:** ultima încercare a fiecăruia, plus numărul de încercări și scorurile anterioare;
   - **Răspunsuri:** toate răspunsurile, din toate încercările, cu numărul încercării;
   - **Întrebări:** câți au ales fiecare variantă;
   - **Încercări:** fiecare încercare a fiecărui jucător, cu scorul ei;
   - **Sesiune:** codul, modul, limba jucătorilor și data jocului.

**Jocurile mele** păstrează toate jocurile host-ului, cu codul, modul și starea lor:

- **Deschide** reia jocul: lobby-ul, jocul în desfășurare sau podiumul.
- **Rezultate** descarcă oricând fișierul `.xlsx`.
- **Șterge** elimină jocul, cu jucătorii și răspunsurile lui.

**Mai multe jocuri deodată:** fiecare joc are codul lui, iar jucătorii și scorurile nu se amestecă.

- Un joc nou se poate crea din aceeași pagină (**← Jocurile mele** → **Joc nou**), din altă filă sau de pe alt laptop, cu un cont de host.
- Jocurile „în ritmul fiecăruia” merg mai departe cât timp e deschisă o pagină de host cu același cont, chiar dacă afișează altceva.
- Pentru „toți odată”, ține câte o filă pentru fiecare joc.
- Dacă pagina host-ului se reîncarcă, revine la jocul pe care îl afișa.

**Punctajul:**

- Un răspuns corect dat imediat primește 1000 de puncte. Valoarea scade liniar până la 500 la expirarea timpului.
- Un răspuns greșit primește 0.
- La egalitate de puncte, contează numărul de răspunsuri corecte, apoi cine a intrat primul.

**Înainte de prezentare:**

- Testează rețeaua laptopului de la proiector cu o zi înainte. Laptopurile de firmă pot bloca `docs.google.com`; în acest caz folosește fișierul `.xlsx`.
- Pe planul gratuit Spark sunt permise până la 100 de conexiuni simultane, în total pentru toate jocurile. E suficient pentru o sală de curs.

## 5. Testare locală, cu emulatoarele Firebase

Ai nevoie de Node.js și Java 21. Pornește emulatoarele într-un terminal și site-ul în altul:

```powershell
npx -y firebase-tools@15 emulators:start --only auth,database --project demo-informa
python -m http.server 8765
```

Apoi creează în emulator un cont de host și pune-l în lista `hosts`:

```powershell
$h = @{ Authorization = 'Bearer owner' }
$body = @{ localId = 'hostDeTest01'; email = 'host@test.local'; password = 'parola-de-test' } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/projects/demo-informa/accounts' `
  -Headers $h -ContentType 'application/json' -Body $body
Invoke-RestMethod -Method Put -Uri 'http://127.0.0.1:9000/hosts/hostDeTest01.json?ns=demo-informa-default-rtdb' `
  -Headers $h -ContentType 'application/json' -Body 'true'
```

Deschide `http://127.0.0.1:8765/host.html?emu`. Codul QR din lobby duce la pagina jucătorilor, tot în modul emulator. Parametrul `?emu` conectează paginile la emulatoare, nu la proiectul real.

## Fișiere

| Fișier | Ce conține |
|---|---|
| [`js/config.js`](js/config.js) | configurația Firebase și setările jocului (timp implicit, puncte, toleranța de rețea, pauza dintre întrebări) |
| [`js/host.js`](js/host.js), [`js/player.js`](js/player.js) | logica paginii host-ului și a telefonului |
| [`js/i18n.js`](js/i18n.js) | toate textele interfeței, în română și engleză |
| [`js/selfplay.js`](js/selfplay.js) | modul „în ritmul fiecăruia”: punctarea fiecărui răspuns, trimiterea întrebării următoare și reluarea („Joacă din nou”) |
| [`js/questions.js`](js/questions.js) | citirea întrebărilor din foaie sau fișier și validarea lor |
| [`js/scoring.js`](js/scoring.js), [`js/results.js`](js/results.js) | punctajul, clasamentul și exportul `.xlsx` |
| [`database.rules.json`](database.rules.json) | regulile de securitate ale bazei de date |
| [`img/`](img/) | ilustrațiile întrebărilor |
| [`lib/`](lib/) | PapaParse, SheetJS și qrcode-generator, cu licențele lor |
| `private/`, `firebase_info.txt` | întrebările cu răspunsuri și datele contului de host. Rămân doar pe laptop, nu ajung pe GitHub |
