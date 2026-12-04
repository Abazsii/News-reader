# Hírolvasó

Saját RSS-olvasó, ami a GitHubon fut. Szerver és havidíj nélkül, a Feeder Pro mintájára.

- **15 percenként frissül** magától: a GitHub Actions letölti a feedeket, és elmenti az új cikkeket.
- **Teljes cikkek képekkel:** ahol a feed csak bevezetőt ad (pl. Telex, HVG), ott a cikkoldalról olvasómódhoz hasonlóan kinyeri a teljes szöveget.
- **Böngészőből elérhető:** a felület a GitHub Pagesen fut: **https://abazsii.github.io/News-reader/**
- Mappák, olvasatlan/csillagozott/később olvasom nézet, kiemelt cikkek, keresés, lista- és kártyanézet, billentyűparancsok, OPML export.
- **Szabályok:** kiemelés, némítás, automatikus csillag, „később olvasom”, olvasottnak jelölés. Feltételek: bármelyik / mindegyik / egyik sem; cím, összefoglaló vagy szerző szerint; feedenként.
- A nyitott oldal 2 percenként magától betölti az újdonságokat, és jelzi, ha új cikkek jöttek.

## Beüzemelés (egyszer kell)

1. Töltsd fel a fájlokat a repó `main` ágába.
2. **Settings → Pages → Build and deployment → Source: „GitHub Actions”.**
3. **Actions** fül: ha kéri, engedélyezd a workflow-kat, majd **Feedek frissítése → Run workflow**.
4. 1–2 perc múlva nyisd meg: https://abazsii.github.io/News-reader/

Ha a 3. lépésnél a mentés jogosultsági hibával áll le: **Settings → Actions → General → Workflow permissions → „Read and write permissions”**.

## Források, mappák, szabályok: Google Táblázat

A forrásokat, a mappákat és a szabályokat egy Google Táblázat tárolja, amit a program minden frissítéskor beolvas:

- **Források lap:** minden oszlop tetején egy mappa neve, alatta soronként egy forrás. Formája: RSS-link vagy weboldal-cím, saját névvel `Név | link` (pl. `444 | https://444.hu/feed`).
- **Szabályok lap:** Kulcsszavak (vesszővel) · Művelet (kiemelés / némítás / csillag / később / olvasott) · Feltétel (bármelyik / mindegyik / egyik sem) · Hol keressen (cím + összefoglaló / cím / szerző) · Mappa vagy forrás (üres = minden cikk).
- **Beállítások lap:** megőrzés (nap), riport ideje (óra, budapesti idő), teljes szöveg letöltése, forrásonkénti maximum.

A táblázat linkjét a **`SHEET_URL`** titok tárolja (Settings → Secrets and variables → Actions), így a nyilvános repóban nem látszik. Ha nincs megadva vagy nem olvasható, a program a legutóbb sikeresen beolvasott beállításokkal (`data/config.json`), végső esetben a `feeds.json` fájllal dolgozik.

## Napi riport e-mailben

Minden nap a beállított órában (alapból 7:00, budapesti idő) egy Excel-fájl megy ki az előző 24 óra híreivel: mappánként külön lap, kattintható címekkel, a kulcsszavas cikkek kiemelve. Az e-mail törzsében a kulcsszavas találatok listája van. A fájl nem kerül be a repóba.

Titkok hozzá: **`GMAIL_USER`** (a küldő Gmail-cím), **`GMAIL_APP_PASSWORD`** (Gmail-alkalmazásjelszó), **`REPORT_TO`** (címzett, vesszővel több is lehet). Azonnali próba: Actions → Feedek frissítése → Run workflow → „Napi riport elküldése most” bejelölve.

## Chatből vezérelve

Ha a GitHub-fiókod össze van kapcsolva a Claude-dal, elég annyit írni: „add hozzá a 444-et”, „némítsd a foci szót”, „foglald össze a mai híreket”. Claude ilyenkor a Google Táblázatot szerkeszti, az összefoglalókat pedig a `data/digests.json`-ba írja.

## Felépítés

```
feeds.json                     tartalék beállítások (ha a táblázat nem elérhető)
scripts/config.mjs             a Google Táblázat beolvasása
scripts/rules.mjs              szabályok kiértékelése
scripts/report.mjs             napi Excel-riport e-mailben
data/config.json               a felület ezt olvassa (a bot írja)
data/text.json                 keresési szöveg (a bot írja)
scripts/update.mjs             letöltés, teljes szöveg, takarítás → data/
scripts/build.mjs              Pages oldal összeállítása → _site/
web/index.html                 a felület
data/index.json                cikklista (a bot írja)
data/a/<id>.json               cikkek tartalma (a bot írja)
data/status.json               feedek állapota (a bot írja)
.github/workflows/update.yml   15 percenkénti futás + Pages deploy
```

Helyi futtatás: `npm ci && npm run update && npm run build`, majd a `_site` mappa kiszolgálása (pl. `npx serve _site`).

Megjegyzés: nyilvános repóban az Actions ingyenes. Privát repóban a 15 perces ütemezés kb. havi 3000 Actions-percet használ, ami több a 2000 perces ingyenes keretnél; ott érdemes `*/30`-ra állítani a cront.
