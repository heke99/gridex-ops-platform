// Z04L-bevakningen i lib/inbound-mail/inboundOverdueMonitor.ts kör regeln
// (läge: aktiv enligt ägarbeslutet i rättningsplanen 2026-12-07, steg 2).
// Regeln är data; utvärderaren `frist` i utvarderare/frist.ts kör den.
// Fakta: utlosandeVariant (Z03-varianten som startade ärendet), z03lStatus
// ('aktiv', 'avvisad' eller 'aterkallad'; bara ett byte som kan godkännas
// bevakas), z04lMottagenAt (när Z04L kom) och kontrolleradAt (kontrollens tid).
// Ankaret (`at`) är leveranstiden för Z03L (HÄRLEDD). Timfrister är löpande tid;
// helgflytt påverkar bara dagsfrister. Perioden till och med 2026-12-30 börjar
// när helgdagskalendern börjar, 2026-01-01; tidigare datum ger fel (fail closed).
// Perioden från 2026-12-31 är BESLUT enligt F-016 (VD01-CAL) och ägarbeslutet i planen.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'Z04L-FRIST',
  namn: 'Frist för Z04L efter Z03L',
  beskrivning:
    'Om leverantörsbytet godkänns ska nätföretaget bekräfta en fullständig anmälan (Z03L) med Z04L. Till och med 2026-12-30 gäller tredje dagen med helgflytt; från 2026-12-31 gäller 24 timmar löpande tid från mottagen Z03L.',
  gor: 'Räknar fram när Z04L senast ska ha kommit, räknat från leveranstiden för Z03L, och avgör om Z04L kom i tid, saknas efter fristen eller fortfarande kan komma. Andra Z03-varianter än Z03L, och Z03L som avvisats eller återtagits, bevakas inte.',
  kategori: 'frist',
  steg: 'bevakning',
  scope: {
    familj: ['PRODAT'],
    meddelanden: ['PRODAT Z04'],
    varianter: ['Z04L'],
    roller: ['DDQ', 'OMBUD'],
    riktning: 'tar_emot',
  },
  helgflytt: 'sfs1930_173',
  utvardering: {
    typ: 'frist',
    utford: 'z04lMottagenAt',
    kontroll: 'kontrolleradAt',
    villkor: [
      { falt: 'utlosandeVariant', iParam: 'utlosandeVarianter' },
      { falt: 'z03lStatus', lika: 'aktiv' },
    ],
  },
  perioder: [
    {
      giltigFran: '2026-01-01',
      giltigTill: '2026-12-30',
      params: {
        langd: 3,
        enhet: 'kalenderdagar',
        ankare: 'Z03L_LEVERANSTID',
        ankareSakerhet: 'HÄRLEDD',
        utlosandeVarianter: ['Z03L'],
      },
      sakerhet: 'HÄRLEDD',
      kalla: {
        dokument: 'Lag (1930:173); EIFS 2025:1',
        avsnitt: 'Lag (1930:173) 2 §; EIFS 2025:1 s. 21 (11 kap. 6 §)',
        citat:
          'Lag (1930:173) 2 §: ”Infaller den tid … på en söndag, annan allmän helgdag, lördag, midsommarafton, julafton eller nyårsafton, får åtgärden vidtas nästa vardag.” | EIFS 2025:1 11 kap. 6 §: ”Nätföretaget ska senast tredje dagen efter mottagande av fullständig anmälan …”',
        matrisId: 'P-05-SVAR',
      },
      avvikelser: [
        {
          vad: 'Bara Z03L startar fristen; Z03LK bevakas inte.',
          sakerhet: 'BESLUT',
          beslut: 'Rättningsplanen 2026-12-07, steg 2: "Z04L (bara Z03L)".',
          motivering: 'En bevakad Z03LK ger falsk fail.',
          kallor: [
            {
              dokument: 'EIFS 2025:1; EU 2026/855',
              avsnitt: 'EIFS 2025:1; EU 2026/855, EIFS s. 21 (11 kap. 6 §); EU art. 1.1 och 12; lag (1930:173) 2 §',
              citat:
                'Nätföretaget ska senast tredje dagen efter mottagande av fullständig anmälan om påbörjande eller övertagande av en elleverans … meddela elleverantören',
              matrisId: 'Z04L-Z04LK-CONFIRM-3D',
            },
            {
              dokument: 'EIFS 2025:1',
              avsnitt: 'EIFS 2025:1 s. 21',
              citat:
                'EIFS 2025:1 s. 21: "Nätföretaget ska senast tredje dagen efter mottagande av fullständig anmälan om påbörjande eller övertagande av en elleverans i en uttagspunkt enligt 10 kap. 1 § meddela elleverantören om följande:"',
              matrisId: 'EIFS-D-11-06-001',
            },
          ],
        },
      ],
      matrisId: ['P-05', 'P-05-SVAR', 'Z04L-Z04LK-CONFIRM-3D', 'EIFS-D-11-06-001'],
      lage: 'aktiv',
    },
    {
      giltigFran: '2026-12-31',
      giltigTill: null,
      params: {
        langd: 24,
        enhet: 'timmar',
        ankare: 'Z03L_LEVERANSTID',
        ankareSakerhet: 'HÄRLEDD',
        utlosandeVarianter: ['Z03L'],
      },
      sakerhet: 'BESLUT',
      kalla: {
        dokument: 'Energiföretagen 2026-09-04; EU 2026/855; förordning 1182/71; Elmarknadshandboken 26B; ETG 2026-04-28',
        avsnitt:
          'Energiföretagen 2026-09-04 ”Tekniskt leverantörsbyte på 24 h”; ETG 2026-04-28 s.3; EU 2026/855 art. 1.1, bilagan steg 1.13–1.19; förordning 1182/71 art. 3; H 26B §4.1.8 tryckt s.88; ENTSO-E/EU DSO Guidance s.10–11; T 24.A rev 7 s.11, §5.2.5 s.29',
        citat:
          'Energiföretagen: ”Det innebär att Z04L ska skickas inom 24 timmar från och med mottagen Z03L om leverantörsbytet godkänns.” ETG: ”Tolkningen bör vara att det är PRODAT Z04 som ska skickas inom 24 timmar, oavsett dag i veckan”. Guidance s.11: ”For future-dated switches, step 1.19 is still executed in the 24 hours beginning from step 1.13”. H s.88: ”Samtidigt som Z04L sänds till det framtida elhandelsföretaget ska Z05L sändas till det nuvarande”.',
        matrisId: 'P-05-LUCKA',
      },
      ovrigaKallor: [
        {
          dokument: 'Elmarknadsutveckling, nyhet ”Tekniskt leverantörsbyte på 24 h” (2026-09-04)',
          avsnitt: 'Elmarknadsutveckling, nyhet ”Tekniskt leverantörsbyte på 24 h” (2026-09-04), webbsida; EU 2026/855 art. 12',
          citat:
            'Det innebär att Z04L ska skickas inom 24 timmar från och med mottagen Z03L om leverantörsbytet godkänns. … Z03L tas emot tisdag kl 09.00. Aperak ska fortsatt skickas inom 30 minuter, dvs senast kl 09.30. När anmälan godkänns, skickas Z04L senast onsdag 09.00. | Nyheten: ”Från och med årsskiftet, 1 januari 2027, ska ett leverantörsbyte tekniskt bekräftas inom 24h.” | EU 2026/855 art. 12: ”Artikel 3 ska tillämpas från och med den 31 december 2026.”',
          matrisId: 'BD-03-LUCKA',
        },
        {
          dokument: 'Rättnings- och byggplan för Gridex OPS som Ediel-ombud (godkänd av ägaren 2026-12-07)',
          avsnitt: 'Bakgrund, Ägarbeslut',
          citat: 'Z04L: 24 h för bara Z03L, från 2026-12-31.',
          fil: 'quality/audits/ediel-regelgranskning-2026-12-03/rattningsplan-2026-12-07/RATTNINGSPLAN.md',
        },
      ],
      avvikelser: [
        {
          vad: 'Bara Z03L startar fristen; Z03LK bevakas inte.',
          sakerhet: 'BESLUT',
          beslut: 'Rättningsplanen 2026-12-07, steg 2: "Z04L (bara Z03L)".',
          motivering: 'En bevakad Z03LK ger falsk fail.',
          kallor: [
            {
              dokument: 'Energiföretagen 2026-09-04; EU 2026/855; förordning 1182/71; Elmarknadshandboken 26B; ETG 2026-04-28',
              avsnitt:
                'Energiföretagen 2026-09-04 ”Tekniskt leverantörsbyte på 24 h”; ETG 2026-04-28 s.3; EU 2026/855 art. 1.1, bilagan steg 1.13–1.19; förordning 1182/71 art. 3; H 26B §4.1.8 tryckt s.88; ENTSO-E/EU DSO Guidance s.10–11; T 24.A rev 7 s.11, §5.2.5 s.29',
              citat:
                'att ändå tillämpa 24 timmar på Z03L mottagen 2026-12-31 och på Z04LK är Gridex tolkning enligt kontrollen av F-018 (ägarens 24-timmarsregel gäller det ordinarie Z04L-svaret)',
              matrisId: 'P-05-LUCKA',
              matrisFalt: 'regel',
            },
            {
              dokument: 'Energiföretagen 2026-09-04; EU 2026/855; förordning 1182/71; Elmarknadshandboken 26B; ETG 2026-04-28',
              avsnitt:
                'Energiföretagen 2026-09-04 ”Tekniskt leverantörsbyte på 24 h”; ETG 2026-04-28 s.3; EU 2026/855 art. 1.1, bilagan steg 1.13–1.19; förordning 1182/71 art. 3; H 26B §4.1.8 tryckt s.88; ENTSO-E/EU DSO Guidance s.10–11; T 24.A rev 7 s.11, §5.2.5 s.29',
              citat:
                'att ändå tillämpa 24 timmar på Z03L mottagen 2026-12-31 och på Z04LK är Gridex tolkning enligt kontrollen av F-018 (ägarens 24-timmarsregel gäller det ordinarie Z04L-svaret)',
              matrisId: 'VD01-CAL',
              matrisFalt: 'regel',
            },
            {
              dokument: 'Rättnings- och byggplan för Gridex OPS som Ediel-ombud (godkänd av ägaren 2026-12-07)',
              avsnitt: 'Bakgrund, Ägarbeslut',
              citat: 'Z04L: 24 h för bara Z03L, från 2026-12-31.',
              fil: 'quality/audits/ediel-regelgranskning-2026-12-03/rattningsplan-2026-12-07/RATTNINGSPLAN.md',
            },
          ],
        },
      ],
      matrisId: ['P-05-LUCKA', 'VD01-CAL', 'BD-03-LUCKA'],
      lage: 'aktiv',
    },
  ],
  vidFel: {
    typ: 'IGNORE',
    beskrivning: 'Ingen kvittenskod. Uteblivet Z04L efter fristen: kontakta nätet omgående (bygghandbok 13_Z04, rad 59).',
  },
})
