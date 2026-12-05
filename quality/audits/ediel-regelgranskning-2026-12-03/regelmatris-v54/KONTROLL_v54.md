# Kontroll v54

Källa: `../regelmatris-v53/Ediel_regelmatris_Gridex_OPS_v53.xlsx` (oförändrad, SHA-256 51822f9be14fabf8290ad57ff45325cb8ed5bb1e705ca270cc41b228b7622aaf).

## Flikar före och efter

| Fil | Antal flikar |
|---|---|
| v53 | 1 019 |
| v54 | 578 (577 byggflikar och Ändringar v54) |
| v54_arkiv | 444 (442 flikar, Arkivregister och Borttagna kolumner) |

| Klass enligt klassning | Flikar i v53 | Hamnar i |
|---|---|---|
| BYGG | 575 | v54 |
| SLÅ IHOP | 29 | 27 i arkivet, 2 i v54 (Välj meddelande, Fältuppslag) |
| HISTORIK | 223 | arkivet |
| UTANFÖR | 152 | arkivet |
| KOD-OBSERVATION | 40 | arkivet |

## SLÅ IHOP rad för rad

Alla rader i de 29 flikarna jämfördes cell för cell med samtliga BYGG-flikar. I 27 flikar är varje rad som saknas i BYGG en navigeringsrad till en flik. Flikregister listar de flikarna, så inga rader flyttades. I två flikar finns innehåll som inte finns i någon BYGG-flik: Välj meddelande (72 rader) och Fältuppslag (13 370 rader). De omklassades till BYGG och flikarna ligger kvar i v54 i stället för att raderna flyttas till Flikregister.

## Flyttade rader

- 11 rader från `saknas_i_bygg.tsv`: 9 till Flöden och byggregler, 2 till Tidsserieprodukter.
- 18 rader med DDQ/DGI-byggregler som annars bara hade funnits i arkivet: 13 källcellsregler för F311 (P26P27-*-311), WIRE3-09, REV4-FLOW-08, REV5-FLOW-04, Z18-F324-MODEL och Z1518-N-PROFILE. Alla gick till Flöden och byggregler.

De 77 flikar som saknades i `ordning.tsv` är placerade efter närmast föregående flik i v53 inom samma innehållsgrupp. Välj meddelande och Fältuppslag ligger direkt efter Flikregister.

Fliken Ändringar v54 loggar alla flyttar, 505 borttagna kolumner, 4 820 omskrivna länkar och 49 rättade tabeller. Flyttarna och de borttagna kolumnerna finns också i `flyttlista_v54.tsv` (rader per typ: flik 444, rad 29, kolumn 505).

## Kontrollutfall

| Kontroll | Utfall |
|---|---|
| Interna länkar i v54 som pekar på en flik som saknas | **0** av 14793 |
| Länkar till arkivflikar, omskrivna till text "Arkiv: <flik>" | 4 820 |
| Regel-, fält- och testfall-ID i v53 (19 185 regel, 54 783 fält, 13 285 testfall, 27 157 rad-ID) som saknas både i v54 och i arkivet | **0** |
| ID-token i v53 (bredare mönster, 63 424) som saknas i båda filerna | **0** |
| DDQ/DGI-byggregel, fält eller testfall som bara finns i arkivet | **0** efter flytten av 18 rader (se nedan) |
| R/D/O-celler i BYGG-rader jämfört med v53 | 29221 celler, **0** avvikelser |
| Övriga cellvärden i BYGG-rader (77737 rader) | 0 avvikelser utöver omskrivna länkar |
| Tabeller: kolumnlista = rubrikrad, autofilter = tabellområde, unika namn | v54: 575 tabeller, 0 fel. Arkivet: 0 fel. 49 tabeller i v54 och 3 i arkivet hade fel kolumnlista redan i v53; de är rättade |
| Arbetsböckerna öppnas med openpyxl | v54 och arkivet utan fel |
| check_v53_regler.py mot v54-handboken | 0 fel (108 block, 39 DTM-dygnsgränser, 5 positiva Z14-LIN) |
| check_hb.py mot v54-handboken | 0 fel, 14 info; samma utfall som för v53-handboken |

### DDQ/DGI-rader som bara finns i arkivet

Före flytten fanns 78 sådana rader. Efter flytten av de 18 byggreglerna återstår 60. Ingen av dem är en byggregel, ett fält eller ett testfall för bygget:

| Skäl | Rader |
|---|---|
| Historisk körning, bevarat provutfall eller källankare (proveniens) | 30 |
| Observerat kodbeteende (katalog/parse), inte byggkrav | 13 |
| Naturgas (27-DDQ-PRODAT, E2SE6B), utanför elscope | 11 |
| Navigerings-ID (Översikts-ID) till flik som finns i v54 | 3 |
| NBS XML, utanför scope; DDQ bara i rollista | 2 |
| Regeltexten finns i v54, Flöden och byggregler (Z18-F324-MODEL) | 1 |

| ID | Typ | Flik i v53 | Rad | Klass | Skäl |
|---|---|---|---|---|---|
| NBS-BRS-048-01-10 | regel | NBS XML attributvillkor | 81 | UTANFÖR | NBS XML, utanför scope; DDQ bara i rollista |
| NBS-BRS-054-01-10 | regel | NBS XML attributvillkor | 119 | UTANFÖR | NBS XML, utanför scope; DDQ bara i rollista |
| PG-01 | regel | PRODAT 16B gas särregler | 7 | UTANFÖR | Naturgas (27-DDQ-PRODAT, E2SE6B), utanför elscope |
| V11-O06 | regel | Meddelandestruktur och utfall | 12 | HISTORIK | Naturgas (27-DDQ-PRODAT, E2SE6B), utanför elscope |
| GAS-Z05L-outbound-2016-10-23 | testfall | PRODAT gasprofilprov | 7 | UTANFÖR | Naturgas (27-DDQ-PRODAT, E2SE6B), utanför elscope |
| GAS-Z05L-inbound-2016-10-23 | testfall | PRODAT gasprofilprov | 8 | UTANFÖR | Naturgas (27-DDQ-PRODAT, E2SE6B), utanför elscope |
| GAS-Z05L-outbound-2016-12-01 | testfall | PRODAT gasprofilprov | 9 | UTANFÖR | Naturgas (27-DDQ-PRODAT, E2SE6B), utanför elscope |
| GAS-Z05L-inbound-2016-12-01 | testfall | PRODAT gasprofilprov | 10 | UTANFÖR | Naturgas (27-DDQ-PRODAT, E2SE6B), utanför elscope |
| GAS-Z05L-outbound-2026-04-01 | testfall | PRODAT gasprofilprov | 11 | UTANFÖR | Naturgas (27-DDQ-PRODAT, E2SE6B), utanför elscope |
| GAS-Z05L-inbound-2026-04-01 | testfall | PRODAT gasprofilprov | 12 | UTANFÖR | Naturgas (27-DDQ-PRODAT, E2SE6B), utanför elscope |
| GAS-Z05L-outbound-2027-04-01 | testfall | PRODAT gasprofilprov | 13 | UTANFÖR | Naturgas (27-DDQ-PRODAT, E2SE6B), utanför elscope |
| GAS-Z05L-inbound-2027-04-01 | testfall | PRODAT gasprofilprov | 14 | UTANFÖR | Naturgas (27-DDQ-PRODAT, E2SE6B), utanför elscope |
| Z05-B5-06-IDENTISKT-ORIGINAL | testfall | Z05L äldre gasexempel | 7 | UTANFÖR | Naturgas (27-DDQ-PRODAT, E2SE6B), utanför elscope |
| V22-JUNIT-01-04 | testfall | C bevarade testfall | 10 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| actual native supplier cancellation chains > holds public DG | testfall | C bevarade testfall | 10 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V22-JUNIT-02-04 | testfall | C bevarade testfall | 43 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| actual native supplier cancellation chains > holds public DG | testfall | C bevarade testfall | 43 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V22-JUNIT-03-04 | testfall | C bevarade testfall | 76 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| actual native supplier cancellation chains > holds public DG | testfall | C bevarade testfall | 76 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V27-LÄGE-01 | testfall | E katalog och parse | 7 | KOD-OBSERVATION | Observerat kodbeteende (katalog/parse), inte byggkrav |
| V27-LÄGE-02 | testfall | E katalog och parse | 8 | KOD-OBSERVATION | Observerat kodbeteende (katalog/parse), inte byggkrav |
| V27-LÄGE-03 | testfall | E katalog och parse | 9 | KOD-OBSERVATION | Observerat kodbeteende (katalog/parse), inte byggkrav |
| V27-LÄGE-04 | testfall | E katalog och parse | 10 | KOD-OBSERVATION | Observerat kodbeteende (katalog/parse), inte byggkrav |
| V27-LÄGE-05 | testfall | E katalog och parse | 11 | KOD-OBSERVATION | Observerat kodbeteende (katalog/parse), inte byggkrav |
| V27-LÄGE-06 | testfall | E katalog och parse | 12 | KOD-OBSERVATION | Observerat kodbeteende (katalog/parse), inte byggkrav |
| V27-LÄGE-07 | testfall | E katalog och parse | 13 | KOD-OBSERVATION | Observerat kodbeteende (katalog/parse), inte byggkrav |
| V27-LÄGE-08 | testfall | E katalog och parse | 14 | KOD-OBSERVATION | Observerat kodbeteende (katalog/parse), inte byggkrav |
| V27-LÄGE-09 | testfall | E katalog och parse | 15 | KOD-OBSERVATION | Observerat kodbeteende (katalog/parse), inte byggkrav |
| V27-LÄGE-10 | testfall | E katalog och parse | 16 | KOD-OBSERVATION | Observerat kodbeteende (katalog/parse), inte byggkrav |
| V27-LÄGE-11 | testfall | E katalog och parse | 17 | KOD-OBSERVATION | Observerat kodbeteende (katalog/parse), inte byggkrav |
| V27-LÄGE-12 | testfall | E katalog och parse | 18 | KOD-OBSERVATION | Observerat kodbeteende (katalog/parse), inte byggkrav |
| V27-LÄGE-14 | testfall | E katalog och parse | 20 | KOD-OBSERVATION | Observerat kodbeteende (katalog/parse), inte byggkrav |
| V29-JUNIT-01 | rad | Bevarade ESCO-prov v29 | 7 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V29-JUNIT-15 | rad | Bevarade ESCO-prov v29 | 21 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V29-JUNIT-29 | rad | Bevarade ESCO-prov v29 | 35 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V30-HCASE-050 | rad | DGI tidigare provutfall | 56 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V30-HCASE-064 | rad | DGI tidigare provutfall | 70 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V30-HCASE-078 | rad | DGI tidigare provutfall | 84 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V30-HCASE-081 | rad | DGI tidigare provutfall | 87 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V30-HCASE-082 | rad | DGI tidigare provutfall | 88 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V30-HCASE-083 | rad | DGI tidigare provutfall | 89 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V30-HCASE-112 | rad | DGI tidigare provutfall | 118 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V30-HCASE-114 | rad | DGI tidigare provutfall | 120 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V30-HCASE-115 | rad | DGI tidigare provutfall | 121 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V30-HCASE-116 | rad | DGI tidigare provutfall | 122 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V30-HCASE-145 | rad | DGI tidigare provutfall | 151 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V30-HCASE-152 | rad | DGI tidigare provutfall | 158 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V31-ÖV-39 | rad | PRODAT avslut och återtag | 45 | SLÅ IHOP | Navigerings-ID (Översikts-ID) till flik som finns i v54 |
| Använd Z18-modellens uttryckliga kodlista för den dokumenter | regel | Avslut källskillnader i prov | 15 | HISTORIK | Regeltexten finns i v54, Flöden och byggregler (Z18-F324-MODEL) |
| P26-17 | rad | Källankare för avslutsexempel | 22 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| P27-17 | rad | Källankare för avslutsexempel | 52 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| TECH-28 | rad | Källankare för avslutsexempel | 70 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V32-ÖV-35 | rad | PRODAT Z04A och bilateral Z25 | 41 | SLÅ IHOP | Navigerings-ID (Översikts-ID) till flik som finns i v54 |
| P26-17 | rad | Exempelankare Z04A och Z25 | 14 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| P27-17 | rad | Exempelankare Z04A och Z25 | 38 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| V33-ÖV-40 | rad | UTILTS E30 E66 E72 och E73 | 46 | SLÅ IHOP | Navigerings-ID (Översikts-ID) till flik som finns i v54 |
| EIFS-DGI | rad | Källankare UTILTS objekt | 43 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| U5-SV-53-311 | rad | Provankare för avräkning | 22 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| avrakning/DGI-E66-EXEMPEL | rad | Källkvitton v48 | 50 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |
| slutkund/V49-SLUTKUND-O-U5 | rad | Källkvitton v49 | 27 | HISTORIK | Historisk körning, bevarat provutfall eller källankare (proveniens) |

## Handboken och lathunden

`bygghandbok/` är en kopia av v53-handboken. 11 hänvisningar i handboken och 2 i `Cheat_sheet_Ediel_Gridex_OPS_v54.md` gällde flikar som nu ligger i arkivet. De har fått prefixet "Arkiv: ". Filerna är README, 10, 20, 22, 24, 30 och 99. Fem träffar var inte hänvisningar till flikar och lämnades oförändrade: meddelandenamn i citat och i fristtabellen (PRODAT Z09D, Z09B) och "Gridex nuläge" i löptext.

## SHA-256

| Fil | SHA-256 |
|---|---|
| Ediel_regelmatris_Gridex_OPS_v54.xlsx | 821e1f6388bb79ce1e1be95db1e2a1b51b748ef7b217a3232225f7d4ab51e633 |
| Ediel_regelmatris_Gridex_OPS_v54_arkiv.xlsx | 1f7f237c525d532e98006248071afbf597fe14526d40b4cacecf8f6464777e72 |
| flyttlista_v54.tsv | b88706a72e883da3a4b6f97b7c2e0c43f0ed325626f816359bef51d4f3705b2f |
| Cheat_sheet_Ediel_Gridex_OPS_v54.md | ac4812c439f68aade3b2a74ac981f18d1cf6dc017ec98c09d75fac854c2c7776 |
| README.md | 91baecb7c93e719040f0ccaedc3ad2d2e1d5067962479f68eda84bc9a9658ea6 |
| bygghandbok/00_kuvert_och_transport.md | 891c395b42f446451a6eec68c2a630fa5a307a7ebc74fdc143c3e0c28fe217c5 |
| bygghandbok/01_CONTRL.md | 3dca42e637a7687b3c4ee4e02125420694647967a1283c1196d971cf6326772a |
| bygghandbok/10_PRODAT_gemensamt.md | 397da0ac697dc7901505488b55b7e5817cdf9db9bc33b81621b67f80979a1c30 |
| bygghandbok/11_Z01_Z02.md | 5902108b98d6b82ff41af94e5a1d5cc6d9598bb6e3b362f7a69617e70c24443d |
| bygghandbok/12_Z03.md | 628b1dcc974cd37380f35be06a6a77d71a6d38b6fc987db11d02276ef9079d0a |
| bygghandbok/13_Z04.md | ea771c4937dc8462680d81086458a69aa10dce9e9d86716e72e85307adfe609d |
| bygghandbok/14_Z05.md | f8867149b7f75c1014273fd6d4087a03470efff6d0251ab99fe695f4566e4bbd |
| bygghandbok/15_Z06.md | 4be15900aebbb8eb865917305c59790c69c407a5af0def85474d8776712ead57 |
| bygghandbok/16_Z08.md | 39a3a1dd74318f4a6efb39b9d969434aebe779f086919148c743b933544efc32 |
| bygghandbok/17_Z09.md | aab91789fbaed395c2a26ea567c8f6e33523cfa54a27275d3fad59530b3bd0e9 |
| bygghandbok/18_Z10.md | 6b397355582f7984e4487544af2ec774c824601bed9cd5d5fd5426b61df722e2 |
| bygghandbok/20_Z13.md | fbe73d3676534722edf4b6a9564d6a11f76e0aef757197ab6453db2854ecc6f4 |
| bygghandbok/21_Z14.md | 9d834b499bd598f0f591771302d3c392e1489d201088d3e7100fcd08eacf16ad |
| bygghandbok/22_Z15.md | 73faf7469e6cbeb0d3f26b4b526199cc3c68c7953a5210012db10a63e49c0f3e |
| bygghandbok/23_Z18.md | b2a8726bffd91ed58121a4d78747b1372781b32b99f0ecc845d0b084254d6e39 |
| bygghandbok/24_tillstand_och_energidelning.md | 803c465cdf3dff704575bf1430d3a35acd23da1992ba510c7b82ec6343f2980b |
| bygghandbok/30_APERAK_PRODAT.md | 8144669d8ecdf1c237c1a1db9dd12506a293d0eda7c2102f17d588e6563a6a93 |
| bygghandbok/40_UTILTS_gemensamt.md | 89adf7d33d43958c918b63701e873304c607b9da99ca2b79119d6233cb3b0b5b |
| bygghandbok/41_E66.md | 53bf5112fcebab92f34d9d3148a7be5ae472a2b5cd309bb9e2d113de6536079c |
| bygghandbok/42_S02.md | 6e2bbaaf812b83cd3d53e96a8d06b2523096918e836e300e203f4c68e5e05042 |
| bygghandbok/43_S03.md | 1f6a90733c8d15ed8f89fabd86f8df7fa654c4fd199bff29200436f2e4584fea |
| bygghandbok/44_E31.md | 8dfe1b65fd685880aa1d7b18fe25401a086d47933c0b58ff3cfd2038f85572b5 |
| bygghandbok/45_S05_S07.md | a0c56f6fac996b65b49e4279eab3dc63af4a52dc951db021837cbabdb80e6c82 |
| bygghandbok/46_E73_E74_begaran.md | 35d9bfff396ad8ac475812c89d411b9a648b1b157649f31b27cfea8bad559b48 |
| bygghandbok/47_UTILTS_ERR.md | 0d5c9ef159652d84e2f7dd1f60eac64dc16d9f08f1d5fc979d9e227bf70092fa |
| bygghandbok/50_APERAK_UTILTS.md | 563de4327892f4091953979cb08c83c11d01d4007c1859f3c34887f47c0efacf |
| bygghandbok/60_AI_BI_lista.md | edb275d3dc81ad364ea16d5d386d3c2501ab771fe7d01d6cf996ee98728c969a |
| bygghandbok/90_kodlistor.md | 481d20e0aaffffcefdccb94939dd6e773b66eb373a680b8d1ed7b81ee7bacc20 |
| bygghandbok/95_frister_och_bevakningar.md | 8b9d971a965539fcb0698f87b370b9b33ab372ceb95a3383cadc61b3f40f9687 |
| bygghandbok/96_verifieringsfall.md | 174828a612c98f7ea079558f6f0cd20b9c8b118a415145592f90533562462a3e |
| bygghandbok/99_andringar_2027.md | 87146cc81efad0df3aac2f9ccd5b0891b750185b717ddf196905bef83ca17658 |
| bygghandbok/BESLUT.md | f833af44fce42352ea2eb86e35ece9d5a17665226e93f16f8f3a8bb6b660f22f |
| bygghandbok/KONTROLL_HANDBOK.md | 32b6180a096fd3936a76de677a7e3514082c961adee579b4f1d40e4a9da871b9 |
| bygghandbok/README.md | d8ddfff0d5d20142c7e57e6d8e812b4fa05ab8ef2e060a6d89faae64f29c27d8 |
| bygghandbok/kontroll_fynd.tsv | 6b68b680f1901dd5c09df0cac2509f7a199d91cadd06e79db6139e4873ffaf96 |
