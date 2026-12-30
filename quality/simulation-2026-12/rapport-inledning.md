# Simulering 2026-12: samlad rapport

Allt är påhittade uppgifter i en avskild lokal miljö. Ingen produktkod, migrering, prov eller CI-fil är ändrad. Inget riktigt meddelande är sänt.

- **Provad version:** steg 1 på main `206e96ea`, steg 2 och framåt på main `f2a8b02f` (med #1649).
- **Källor för rätt svar:** `FACIT-steg1.sv.md`, `FACIT-steg2.sv.md`, `FACIT-steg3-5.sv.md`. Facit skrevs före körningen.
- **Bevis:** en fil per fall i `bevis/`. Proven finns i `sim/`. Uppsättning och steg 1 i detalj: `RAPPORT-steg0-1.sv.md`.
- **Lokala tider är inte produktionstider.**
- Rapporten skapas av `fynd.py`. "Rör öppen PR" gäller filerna i #1647, #1648 och #1649.

## Läget

| Steg | Läge |
|---|---|
| 0 Uppsättning | klart |
| 1 Tjugo fall | klart: 12 godkända, 8 fel |
| 2 Ediel, alla fall | pågår: de flesta körda, se nedan |
| 3 Avtal, mätvärden, faktura | pågår |
| 4 Inloggning, API, sidor | bygget av appen pågår |
| 5 Femtio kunder | inte börjat |
| 6 Effektivitet | läsning klar, mätning av sidor återstår |

## Godkända fall i steg 2
AT-02 (styrtecken, fel antal, saknat slut), AT-03, AT-05 och AT-06 (gemensam brevlåda), AT-15, AT-16, AT-20, AT-22, AT-27, AT-29, AT-36, AT-37, AT-38/N18, AT-39, AT-43, AT-54, AT-55 (Z04D utan 319), AT-56, AT-58, AT-60, AT-63, AT-67, AT-68, AT-69, EDIEL02.02 (gemensam brevlåda), EDIEL03.01, 03.02, 03.03, 03.05, N05, N24.
