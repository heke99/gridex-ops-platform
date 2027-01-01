# Webbens dagvillkor

## Ordning

1. Efter stora vågen och kontroll av publicerat API gäller [PR-text och checklista för webbens steg 1](WEBB-STEG-1.sv.md). Webbens migrering `20270101100000_signed_checkout_portal.sql` ska vara på plats före webbkoden.
2. Steg 2 kräver Ops 680563 och publicerad dokumentversion `2027-01-01.2`. Svarsversionen är kvar på `2026-10-09.1`. Webb, kundportal, personal och fullmaktsarkiv får var sitt låst dokument. Förbrukningsdokumentet ändras inte. Det tidigare avtalsunderlaget `2027-01-01.1` har ingen publik adress.
3. Synka webben med publicerat API. Jämför ändringarna med `471e35f03b76e9286d8cdb413813e5e9c92c19f3` på `codex/webbsamling-20270103`. Kontrollera dokument, genererade typer och manifestets kontrollsummor samt att `live_sync_verified` är sant. Kör dagproven igen i den synkade webbkatalogen med dess egna dokument. Två oberoende granskare ska godkänna samma slutliga SHA.
4. Behåll dagmallar stängda tills 14 och 30 dagar fungerar från visning till avtal. Kontrollera även äldre månadsval. Beställningen skickar de låsta referenserna för offert och prisval. Dagantalet kommer från det valda erbjudandet.

## Lokalt prov före publicering

Kör från Ops med WEB satt till en lokal arbetskopia av webbgrenen med installerade beroenden. Provet kopierar de fyra versionsdokumenten till en tillfällig webbkopia. Det anropar inga externa tjänster. För att kontrollera att utgåvan kan återskapas, kör i en ren Ops-kopia `node scripts/release-openapi-2027-01-01.2.mjs`, följt av `npm run api:materialize` och `git diff --exit-code`. Generatorn kör `prepareNoticeDays(website, portal)` innan dokumenten låses.

```bash
set -eu
unset GRIDEX_API_BASE_URL
npm run api:compatibility
npm run api:release:verify
npm run api:docs
OPS="$PWD"
PROV="$(mktemp -d)"
test "$(git -C "$WEB" rev-parse HEAD)" = 471e35f03b76e9286d8cdb413813e5e9c92c19f3
git -C "$WEB" archive HEAD lib docs/openapi tests > "$PROV/kod.tar"
tar -xf "$PROV/kod.tar" -C "$PROV"
ln -s "$(realpath "$WEB/node_modules")" "$PROV/node_modules"
cp docs/openapi/releases/2027-01-01.2/*.json "$PROV/docs/openapi/"
cd "$PROV"
node --experimental-strip-types --experimental-loader ./tests/typescript-alias-loader.mjs \
  "$OPS/quality/samling-20270102/prov-uppsagning.mjs"
```

Varje kontroll ska godkänna 1, 14, 30 och 365 dagar och neka 0, 366, bråkdelar, text, null, okända fält och dagar kombinerade med en positiv månad. Kontrollera även prisbilden i erbjudandet.
