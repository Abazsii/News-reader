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

## Feedek, szabályok, beállítások: `feeds.json`

```json
{
  "settings": { "keepDays": 14, "maxPerFeed": 200, "fullText": true },
  "feeds": [
    { "id": "telex", "url": "https://telex.hu/rss", "title": "Telex", "folder": "Hírek" }
  ],
  "rules": [
    { "type": "highlight", "keyword": "kripto, bitcoin", "match": "any", "field": "any" },
    { "type": "mute", "keyword": "AI, LLM", "match": "none", "field": "title", "feedId": "hn" }
  ]
}
```

| Mező | Jelentés |
|---|---|
| `feeds[].url` | RSS/Atom cím. Weboldal címe is lehet: a szkript megkeresi mögötte a feedet. |
| `feeds[].fullText` | `false` = ennél a feednél ne töltse le a teljes cikket. |
| `rules[].type` | `highlight`, `mute`, `star`, `later`, `read` |
| `rules[].match` | `any` (bármelyik szó), `all` (mindegyik), `none` (egyik sem) |
| `rules[].field` | `any` (cím + összefoglaló), `title`, `author` |
| `rules[].feedId` | csak erre a feedre vonatkozik (elhagyható) |
| `settings.keepDays` | hány napig maradjanak meg a cikkek |

A `feeds.json` módosítása után a workflow magától lefut, és pár perc múlva frissül az oldal.

A felületen felvett szabályok és az olvasott/csillag jelölések a böngészőben tárolódnak. A Beállításokban exportálhatók és másik eszközre betölthetők.

## Chatből vezérelve

Ha a GitHub-fiókod össze van kapcsolva a Claude-dal, elég annyit írni: „add hozzá a 444-et”, „némítsd a foci szót”, „foglald össze a mai híreket”. Claude ilyenkor a `feeds.json`-t szerkeszti, az összefoglalókat pedig a `data/digests.json`-ba írja.

## Felépítés

```
feeds.json                     feedek, szabályok, beállítások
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
