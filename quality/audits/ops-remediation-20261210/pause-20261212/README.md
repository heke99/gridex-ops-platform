# Gridex OPS · Pausstatus 12 december 2026

OPS-arbetet avvaktar Ediel och återupptas efter nytt besked. GitHub bekräftade att OPS-körningarna 49001138081 och 49001138069 avbröts. Ediel hanteras av sin egen leveransägare.

| Kontrollpunkt | Status vid pausen |
| --- | --- |
| Prioriterade fynd | 433 samt två uppföljningar |
| Lokalt verifierade kodpaket | 141 |
| Första omprov kvar | Ett inom OPS och 147 inom Ediel |
| OPS-utkast | 14 med grön CI-status och sex med fel |
| Aktuell drift ej omprovad | 432 av 433 fynd |

## Capway

* PROD-274 finns på lokal revision 593ea540. Datumval, köordning och kvitton är samprovade i 69 riktade tester. Varianten för två gemensamma filer med #1414 klarade 28 riktade tester.
* PROD-193 och PROD-273 finns på lokal databasrevision ef3fc5f6. Åtta betalningsprov passerade både separat och ihop med PROD-274. Kontrollsummorna för 1 793 migrationsfiler verifierades i samprovet.
* App och migrationer behöver samordnas med #1413 och #1414. Betalningsfunktionen ska vara tillgänglig genom PostgREST före appbytet.

## Underlag vid återupptagning

Huvudgrenen var d3955a19 efter #1435. Stagingkörning 49007042134 passerade på den tidigare revisionen 3d9fb9cf. Full E2E-körning 49006164902 avbröts. Uppdatera leveransunderlaget mot aktuell huvudgren och kontrollera överlappet mellan #1427 och den levererade #1435. Autentiserad stagingaktivering för E2E-01 och releaseprov för PROD-54 och PROD-83 återstår.

Den fullständiga samlingsrapporten, testloggarna och patcharna är bevarade i den lokala rapportgrenen på 6f6130ee. Den här kopian samlar status och nästa steg för återupptagning.
