# Kontroll KB – ändringsfiler B_* och D_* (omgång 1)

Kontrollant: KB. Inga ändringar i Excel, ändringsfiler eller repo. Radlista: `kontroll/KB.tsv` (bara FEL/OSÄKER).
Egna skript: `v52work/KB/`.

## Kontrollerade ändringar per fil (rader exkl. rubrik; ADDCOL/ADDROW medräknade)

| Fil | Ändringar | Distinkta grupper | FEL | OSÄKER | Anmärkning |
|---|---:|---:|---:|---:|---|
| B_01 | 68 | 7 + 2 ADDROW | 0 | 0 | Kodvärden 217/508/222/322/324 (26.A + 27.A) och nya rader 320/240 mot §2.6 s.52–59/65/75/77 (27.A s.52/58/64/75/77), bilaga 4 s.123–125, §2.2 s.22. |
| B_02 | 1462 | 664 positioner (alla omräknade) + 199 byggbeslut-/värdegrupper | 1 | 0 | Komponentposition kontrollerad för alla 664 rader genom omräkning från tryckt struktur (VERSALER = dataelement, gemener = komponent): 0 avvikelser. FEL: V546. |
| B_03 | 207 | 10 ADDROW + ordning/maxförekomst | 0 | 0 | Mot meddelandediagrammen s.40 och s.97. |
| B_04 | 247 (felkodsraderna) | 47 | 0 | 66 | Alla 247 rader kontrollerade: ERC 40/41/42, A903, A904, A905-text, BGM 27/34, grå fält (PDF s.122–127 granskad som bild), status R/O/D mot §2.2. 15 av 262 rader (313, 314, 251) är medvetet orörda. |
| B_05 | 4 | 2 | 0 | 0 | |
| B_06 | 19 | 6 | 0 | 0 | Sidhänvisningarna kontrollerade (P26/P27, H 26B s.192–194). |
| D_01 | 4457 | 70 fristgrupper (308 rader) + 18 övriga grupper (197 rader) | 0 | 0 | Alla 308 fristrader: startpunkt, värde och räknesätt mot EIFS 2025:1 och H 26B. |
| D_02 | 327 | 35 rader, alla granskade | 0 | 0 | Inkl. 3 rättelser i "Förväntad hantering". |
| D_03 | 468 | 51 rader, alla granskade | 0 | 0 | |
| D_04 | 175 | 12 + 4 + 3 + 4 + 3 rader | 0 | 1 | |
| D_05 | 8 | 1 | 0 | 0 | |
| D_06 | 1264 | 191 grupper (steg → svarsgräns/regel-ID) | 4 | 3 | Svarsgränsen mot TGT 6.0.6 §2.14 s.19–20 och AGT PRODAT §3.1. |
| D_07 | 90 | 9 rader, alla granskade | 0 | 0 | |
| **Summa** | **8796** | | **5** | **70** | |

## Fynd (detaljer i KB.tsv)

1. **B_04, 66 rader OSÄKER (en grupp): huvudfält 202/203/205/206/207/208 i alla 11 varianter (L-kolumnen).** ERC/A903/A904/A905 är riktiga. Meningen "Kan anläggningarna ändå läsas in: BGM 34 och samma fel anges för varje anläggning" har inget stöd i källan. P 26.A §3.5 s.104 säger att fel i huvudet besvaras med APERAK på hela meddelandet, och s.100 att det ger BGM 27. Meningen säger också emot andra v52-rader, som anger `APERAK BGM+++27'` vid fel i huvudet (t.ex. lokala prov för 202 och 207).
2. **B_02 V546 FEL:** APERAK UNH/S009 har Cl M men fick "Skickas inte (X)", eftersom den tryckta statuskolumnen är tom. Komponenterna (rad 547–551) är rätt.
3. **D_06 O110/O155/O200 FEL:** E66-SCH (icke kvartsmätta anläggningar enligt AGT UTILTS §3.1.3/3.2.3/3.4.2) har kopplats till EIFS-D-07-04-001, som gäller kvartsmätt dygnsavräknad punkt kl. 09.00.
4. **D_06 O125/O165/O175 OSÄKER:** E31-SCH har kopplats till EIFS-D-08-01-001 (kvartsvärden kl. 09.00). Sannolikt ska det vara 9 kap. 5–6 §§ (slutliga andelstal).
5. **D_06 O92 FEL:** Z15V (E7) har kopplats även till EIFS-D-11-09-001 (Z05). Kopplingen kommer från ett skrivfel i provtexten.
6. **D_04 K14 OSÄKER:** "Z14N inom 21 dagar". §11.3.6, som cellen hänvisar till, anger ingen frist. Fristen stöds bara av tabellen §10.2.1 s.194.

## Beslut i v52 och förstörda värden

- Besluten följs: 313 orörd, grå fält kontrolleras inte, 235/236 ger aldrig fel när de saknas, E37 bara i Z15 (inte Z18), Z14N A76/A13 och Z15 E37 dagen efter utflytt.
- Jag hittade inget tidigare riktigt värde som förstörts. B_06 korrigerar Bilaga 1 → Bilaga 4 och Z04L-exempel → Z08H-exempel s.135. Sidlistorna har kortats men är riktiga. D_02/D_04/D_05-rättelserna behåller handbokens formulering som tillägg.
- Sidhänvisningarna stämmer i allt jag kontrollerade (P26/P27 §2.6, §3.3–3.6, bilaga 4–5; H 26B s.32, 101–102, 146–148, 152, 158, 161, 164–168, 190–197, 201–203; EIFS s.2–31; T 24.A r7 s.11–12; TGT s.19–20).

## Iakttagelser utanför ändringarna (ingen åtgärd i dessa filer)

- Bilaga 4 s.122, fält 312, anger E2SE5A för el, medan §2.6 s.43 och exemplen anger E2SE6A. Det är en motsägelse i källan. B_02 följer §2.6.
- Segmentstruktur rad 71 (SG16) har kvar status R, men diagrammet s.40 visar D 10. Raden ändrades inte i B_03.
- B_03 ADDROW-texterna har grammatiken "högst 1 gånger" (kosmetiskt).

## Inte hunnet / begränsningar

- B_02: byggbesluten är kontrollerade per grupp (199 grupper). X-raderna (362) och kompositraderna (85) kontrollerades bara mot statusfördelningen. Där hittades V546.
- D_01: de 130 raderna "ingen frist" och de 67 raderna med enbart roll är kontrollerade per grupp, inte rad för rad mot källtexten.
- D_06: svarsgränserna är kontrollerade per grupp. Regel-ID-kopplingen för de 191 grupperna är kontrollerad mot händelsetexten men inte mot varje testfalls källsida i TGT/AGT.
- H 26B-sidor anges som tryckt sida. Jag kontrollerade inte PDF-offseten "(PDF n+1)".
