# Rapport PV1 – PRODAT-variantflikar, grupp 1 (51 flikar)

## Läskvitto
Läst V51BRIEF.md, PVBRIEF.md och pgrupp1.tsv. Källor: PRODAT 26.A rev 4 och 27.A rev 1 (pdftotext med sidfötter), PRODAT-Excel april 2026, Generella tekniska regler 24.A rev 7 (2026-12-03), UTILTS 25-A-5, Svensk Elmarknadshandbok 26B, EIFS 2025:1 tryckt original, SFS 2026:1281. Vårt underlag: OPPNA_FRAGOR (Q14, Q22, Q24, Q28, Q30) och bilaga B9.

## Metod
- Fältstatus i de stora fältflikarna (0041, 0294, 0301, 0322, 0450, 0538, 0585) är jämförd maskinellt cell för cell mot PRODAT-Excel april 2026 (som B9 visat är lika med P26/P27 §2.2). Totalt 5 160 cellkontroller: 0 avvikelser. Sidhänvisningar per fält i 0041 är jämförda maskinellt mot fältets faktiska sida i P26 §2.2: 0 avvikelser.
- Regeltexten i fältflikarna är mallad. Varje distinkt mall (ERC 41/42/100, A903 103/105/107/109, A904, 313 AB/NA, 211→A903 109) är kontrollerad en gång mot P26 §3.3 s.93–95 och Bilaga 4. Utfallet gäller alla rader som bär mallen. "Regelrader kontrollerade" i täckningsfilen betyder alltså status maskinellt plus mallregeln en gång.
- Regelflikarna (0043, 0176, 0187, 0251, 0295, 0300, 0371, 0451, 0458, 0486, 0526, 0537, 0570, 0608, 0808 m.fl.) är lästa. Varje frist är slagen upp: T7 30 min/3 min, HB 26B §10.2.1, EIFS 11:6, 11:11, 11:12, 11:13, 12:8, 12:9, SFS 2026:1281 12:3, 12:4, 12:7 och 12:12. Datumräkningarna i 0371 är räknade om.

## Viktigaste fynden
1. **Saknad kvittensbegäran (fält 313) i Z02 ger ERC 41/313** i 8 rader i "Fält Z01 och Z02". T 24.A rev 7 §2.2 s.18 säger: "En utelämnad begäran om APERAK ska inte behandlas som ett fel." Raderna motsäger vårt Q30 och B9 B1. De motsäger också matrisens egen UTILTS-rad V36-AK-HEAD-313-ABSENT, som klassar samma fall som källkonflikt (INTERN_MOTSÄGELSE). Liknande observerat utfall finns i V12-O06 (OSÄKERT).
2. **262 fältrader saknar exakt felkod** ("Använd kvittensnivå och felkod som stöds av det faktiska felet") i 0301 (84), 0538 (105) och 0585 (73). Det är OFULLSTÄNDIGT för programmering: ERC, A904 och A905-text saknas.
3. **Fel handboksversion och sida** i "Registertider Z01 och Z02" (TM-Z02, TM-Z03L-LAST, TM-Z03LK-LAST): där står "HB26A s.197–199", men rätt är HB 26B §10.2.1 tryckt s.192. Sakinnehållet stämmer.

Inga sakfel hittades i frister, ERC-koder eller mottagningsbeslut i övrigt. Stämmer gör: 30 min APERAK, ±15 dagar, 14 dagar och 14 månader, 21 dagar, 40 kalenderdagar, tre kalenderdagar, 10 vardagar, en vardag, nästkommande dygnsskifte, E37 dagen efter utflytt, A76/A13 i Z14N, Z26 med "I övrigt … bilateral" samt 24 h för Z04L från 2027.

Jämfört med vårt underlag: Q24 och Q28 (Z04A och sistahand utan exakt ERC, uppsägning samma dag) behandlas som hos oss. Q14 ("Giltigt tillstånd saknas") behandlas i 0537 utan påhittad kod, som hos oss. Q30 avviker, se fynd 1.

## Inte hunnet med
Ej prövat: 0159, 0168, 0175, 0264, 0265, 0355, 0374, 0408, 0453, 0524, 0566, 0579, 0582, samt indexflikarna 0181, 0201, 0224, 0293, 0383. Endast stickprov i 0564, 0613, 0629, 0807 och 0809. UTILTS-delarna av 0145 och 0808 är prövade bara på regelnivå.
