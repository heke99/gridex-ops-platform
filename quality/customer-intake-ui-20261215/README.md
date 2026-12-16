**Huvudplan:** [`huvudplan.md`](huvudplan.md) är den enda listan över allt som ska rättas (H01–H156), med ägare, ordning och klart-kriterier. Övriga dokument i mappen är underlag.

# Kundregistrering och avtalsutskick — syntetisk webbläsarkontroll 2026-12-15

Syntetisk rigg (inte live): Vite renderar `CustomerIntakeForm` med stubbade serveractions och `next/link`. Inga riktiga utskick, ingen databas.

Köra: kopiera `*.txt`-filerna till en tom katalog utanför repot utan `.txt`-suffix (`index.html.txt` → `index.html`), symlänka `node_modules` till repots, starta `node server.mjs` (port 4191) och kör `node scenarios.cjs` respektive `node axe.cjs`. Chromium: `/opt/pw-browsers/chromium`.

Resultat: `results.json` — 28/28 scenarier gröna (signeringsutfall per metod, e-postkrav vid signering, avmarkerad mall rensar villkor, återställning efter serverfel, radioknappar intakta, avtalsruta med länk efter skapande, 390 px utan overflow, alla kontroller etiketterade). axe WCAG A/AA vid 390 och 1100 px: endast fixturens saknade `<title>`.
