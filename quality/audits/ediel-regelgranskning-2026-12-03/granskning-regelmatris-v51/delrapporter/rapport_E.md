# Granskare E – rapport (v51, EIFS/handbok/test och lagar)

## Läskvitto
EIFS 2025:1 tryckt original (new5/eifs.txt), handboken 26B (NEMHB), TGT 6.0.6 SV, PRODAT 26.A rev 4, testdata el PRODAT 4-0-5 / UTILTS 3-1-0-v2026 / gas 2-2, SFS 2026:1281 och 2026:1282, (EU) 2026/855. Vårt underlag: OPPNA_FRAGOR.md och bilagorna B8–B10.

## Metod
Skript i v51work/E: EIFS-källtexterna söktes rad för rad i den tryckta texten, med sida. Handbokens avsnitt söktes mot PDF-sidan. TGT-fallen jämfördes mot rubriker och steg. Varje cell i provdatan öppnades. EU-tabellerna och lagraderna lästes.

## Viktigaste fynd
1. **EIFS krav per paragraf** stämmer: 505 rader är ordagranna, sidorna är rätt och alla paragrafer 1–12 kap. finns med. Fristerna i 11 kap. 8, 10, 11 och 12 §§ stämmer med våra rättelser (Z05C, Z04A, 40 kalenderdagar). Fliken går ändå inte att bygga direkt från, eftersom den saknar egna kolumner för avsändare/mottagare, frist, startpunkt, räknesätt, meddelande, kvittens/felutfall och testfall (OFULLSTÄNDIG).
2. **EU annullering dataobjekt** är fel: objekten K, L och M saknar attributen Avräkningspunktens id och Ny leverantörs id. Objekt B, som används i steg 2.3 och 2.10, saknas helt. Fliken säger emot raden V46-EU-R46, som har rätt.
3. Handboksindex, processkartornas sidor, godkännandefallen och provdatans cellindex har inga fel.
4. Två mindre saker: i III.2 saknas villkoret för steg 2.10 och fotnot 3. MV-proven kallar värdena "dygnsvärde", men EIFS 7:5 talar om kvartsmätvärden i dygnsavräknade punkter.
5. Lagbytet: SFS 2026:1282 1 § (2027-01-01, och 2027-07-01 för 11 kap. 26–33 §§ och 12 kap. 4–6 §§) och 2026/855 art. 12 (art. 3 från 2026-12-31) återges rätt. Vår Q28 säger att hela förordningen "tillämpas från 2026-12-31". Enligt artikel 12 gäller det bara artikel 3; förordningen i övrigt gäller från ikraftträdandet.

## Omgång 2 (tillägg)
- Ediel provsteg: alla 631 steg finns ordagrant i TGT/AGT och alla kontrollvärden stämmer. Det saknas tidsgräns och regel-ID per steg (OFULLSTÄNDIG).
- Avräkning och rapportering stämmer mot handboken. Kontrollen "inom 12 dagar" saknar startpunkt och undantaget 30 dagar i EIFS 7:5, och ingen rad anger meddelande eller mottagare (OFULLSTÄNDIG).
- Alla EIFS-hänvisningar med sida i hela matrisen (253) och alla handbokshänvisningar "H § s." (130) är maskinellt kontrollerade. Inga fel.
- DGI: Kundens frist på tre veckor saknar exakt startpunkt (nätets mottagande av Z13) och räknesätt.
- I PRODAT bilaga 5 är exemplets fält 326 inkonsekvent (0700 normaltid mot 0800). Matrisen återger båda utan anmärkning.
- Energidelning: villkoret om balansansvar är för brett; lagen kräver det bara för inmatningspunkten.

## Inte hunnet
De flesta Z0x-, DGI-, energidelnings- och S01/S02-provflikarna (se tackning_E.tsv). Gridex-kodutfallen i PRODAT fältprov är inte prövade.
