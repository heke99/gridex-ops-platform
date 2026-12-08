# Samlade svar från ägaren 2026-12-05 (chatt)

Ägaren klistrade in texten i chatten 2026-12-05. Den sparas här i sammandrag och kontrolleras mot källorna i `kontroll_samlade_svar.md`.

Punkterna följer Svk 1–18 och Ei 1–5 i brevet. Följande är nytt jämfört med tidigare svar:

- **Ei 1:** Ei:s konsekvensutredning (ärende 2024-103804, handling 0069, s. 72) säger att det sjunde syftet hör till den berättigade partens begäran. PRODAT-koden för det är fortfarande öppen.
- **Svk 7:** samma konsekvensutredning, s. 42.
- **Svk 17:** Sterias CP-SVK v5 har OID 1.2.752.54.9.2.16.1. Ediel dokumenterar två certifikatutfärdare, Steria CA v2 och Expisoft CA v3. Vilken policy som gäller beror på Gridex aktuella certifikatkedja.
- **Positiv CONTRL** ska skickas även utan begäran (UCI/0083=1). UNB/0031 ska utelämnas i CONTRL. En CONTRL kvitteras aldrig med en ny CONTRL.
- **999:** UTILTS §3.6.20 rekommenderar högst 999 transaktioner. Diagrammet anger högst 999 förekomster av SG5/IDE. 99 999 gäller för andra grupper.
- **eSett XML-anvisningen:** A02 är negativ kvittens på meddelandenivå, och 999 är en felkod.
- **UTILTS APERAK:** BGM/1001=312 är positiv kvittens och 313 negativ.
- **Testflaggan 0035:** Edielportalen sänder TGT-meddelanden utan flaggan och validerar den inte.
- **Dubbletter:** återanvänt UNB/0020 ger negativ CONTRL 4. Dubbelt BGM/1004 i UTILTS ger 42/203. Dubbelt IDE+24 i UTILTS ger 42/505. Bruten LIN-sekvens i PRODAT ger BGM 27.

Övriga punkter är i sak samma som i `slutsvar_och_2027_overgangar.md`. Där står de som öppna.
