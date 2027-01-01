# Hírolvasó

Saját, többfelhasználós RSS-olvasó a Feeder Pro mintájára.

- **Felület:** https://abazsii.github.io/News-reader/ (belépés e-mailes belépő linkkel, csak meghívott felhasználóknak)
- **Adatbázis, belépés, ütemező:** Supabase (`hirolvaso` projekt, Frankfurt)
- **Letöltés, teljes szöveg, napi riport:** GitHub Actions (ezt a repót a Supabase indítja 15 percenként)

## Mit tud

- Mindenkinek **saját forrásai, mappái, szabályai és jelölései** (olvasott, csillag, később), amelyek minden eszközén szinkronban vannak.
- **Forrás hozzáadása RSS-keresgélés nélkül:** elég a híroldal címe (pl. `444.hu`). A program megkeresi a feedjeit, és a legfrissebb cikkeikkel együtt megmutatja őket.
- **Teljes cikkek képekkel:** ahol a feed csak bevezetőt ad, a cikkoldalról kinyeri a teljes szöveget.
- **Szabályok:** kiemelés, némítás, automatikus csillag, „később olvasom”, olvasottnak jelölés. Feltételek: bármelyik / mindegyik / egyik sem; cím, összefoglaló vagy szerző szerint; mappára vagy forrásra szűkítve. A találatok kulcsszó-címkét kapnak a listában.
- **Keresés** ékezetfüggetlenül, a teljes cikkszövegben is.
- **Napi Excel-riport e-mailben** felhasználónként, a saját forrásaiból és kulcsszavaiból, a saját beállított órájában (budapesti idő).
- Meghívás, OPML export, lista- és kártyanézet, billentyűparancsok (j/k, s, m, l, o, /).

## Hogyan működik

```
Supabase pg_cron (15 percenként) ─▶ trigger-refresh Edge Function ─▶ GitHub Actions: update.yml
                                                                         ├─ scripts/update.mjs  feedek → articles tábla
                                                                         └─ scripts/report.mjs  napi riportok e-mailben
Olvasó (GitHub Pages) ◀──── belépés, források, szabályok, jelölések ────▶ Supabase (RLS: mindenki csak a sajátját)
                    └── discover-feed Edge Function: feed megkeresése egy híroldal címéből
```

## Titkok

| Hol | Név | Mire kell |
|---|---|---|
| GitHub → Settings → Secrets → Actions | `SUPABASE_SERVICE_ROLE_KEY` | A letöltő ezzel írja az adatbázist |
| GitHub → Settings → Secrets → Actions | `GMAIL_USER`, `GMAIL_APP_PASSWORD` | A napi riport küldése |
| Supabase → Edge Functions → Secrets | `GITHUB_TOKEN` | Az ütemező ezzel indítja a letöltést (fine-grained token, csak erre a repóra, Actions: Read and write) |

A nyilvános kulcs (anon) a `web/index.html`-ben van, és ez így van rendjén: önmagában semmihez nem ad hozzáférést, a jogosultságokat az adatbázis szabályai (RLS) döntik el.

## Felépítés

```
web/index.html                   a felület
scripts/update.mjs               letöltés, teljes szöveg, takarítás
scripts/report.mjs               napi Excel-riport felhasználónként
scripts/rules.mjs                szabályok kiértékelése
scripts/build.mjs                Pages oldal összeállítása
.github/workflows/update.yml     letöltés + riport (a Supabase indítja)
.github/workflows/pages.yml      a felület közzététele
```

Az azonnali riportpróba: Actions → Feedek frissítése → Run workflow → „Napi riport elküldése most” bejelölve.
