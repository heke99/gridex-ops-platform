# Webbens dagvillkor

## Ordning

1. Efter stora vågen och kontroll av publicerat API kan webbens första steg granskas på `c59878720402e9013daf3a91e5ac1c1351bb9519`. Det innehåller samtycke för dynamiska priser, betalningsbekräftelse och portal. För portaljobbet krävs webbens egen migrering `20270101100000_signed_checkout_portal.sql`.
2. Efter Ops 680563 ska den som ansvarar för nästa API-version köra `prepareNoticeDays(website, portal)` från [förberedelsen](../../scripts/prepare-notice-days-openapi.mjs) på de nya dokumenten före versionslåsning. Funktionen utgår från de förberedda avtalsfälten i 2027-01-01.1. Den lägger till dagar i erbjudande, prisbild, prisalternativ och kundavtal. Beställningen skickar de låsta referenserna för offert och prisval. Dagantalet kommer från det valda erbjudandet.
3. Synka webben med den publicerade API-versionen och kontrollera den nya diffen mot `471e35f03b76e9286d8cdb413813e5e9c92c19f3` på `codex/webbsamling-20270103`. Kör dagproven igen på den synkade versionen. Håll dagmallar stängda tills 14 och 30 dagar fungerar från visning till avtal. Äldre månadsval ska fungera oförändrat.

## Lokalt prov före publicering

Kör från Ops med WEB satt till en lokal arbetskopia av webbgrenen med installerade beroenden. Provet bygger om två dokument enbart i en ny tillfällig katalog. Originalfiler, versionsnummer och drift lämnas orörda. De nuvarande API-dokumenten från 2026-12-29.1 saknar fältet och avvisar ett giltigt dagval.

```bash
set -eu
OPS="$PWD"
PROV="$(mktemp -d)"
test "$(git -C "$WEB" rev-parse HEAD)" = 471e35f03b76e9286d8cdb413813e5e9c92c19f3
git -C "$WEB" archive HEAD lib docs/openapi tests > "$PROV/kod.tar"
tar -xf "$PROV/kod.tar" -C "$PROV"
ln -s "$(realpath "$WEB/node_modules")" "$PROV/node_modules"
node scripts/prepare-notice-days-openapi.mjs "$PROV/dokument"
cp "$PROV"/dokument/*.json "$PROV/docs/openapi/"
cd "$PROV"
node --experimental-strip-types --experimental-loader ./tests/typescript-alias-loader.mjs \
  "$OPS/quality/samling-20270102/prov-uppsagning.mjs"
```

Varje kontroll ska godkänna 1, 14, 30 och 365 dagar och neka 0, 366, bråkdelar, text, null, okända fält och dagar kombinerade med en positiv månad. Efter synk körs samma Node-prov i den synkade webbkatalogen med dess egna dokument.
