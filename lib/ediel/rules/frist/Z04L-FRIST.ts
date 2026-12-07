// Exempelregel för registret. Inte inkopplad i produktionskod (läge: logg).
import { defineRule, type Avvikelse, type Helgflytt, type Kalla, type Period, type Sakerhet, type Tidpunkt } from '../defineRule'
import { beraknaFrist, fristUtfall, type FristDetalj } from '../fristberakning'

const HELGFLYTT: Helgflytt = 'sfs1930_173'

export type Z04lFristParams = {
  langd: number
  enhet: 'kalenderdagar' | 'timmar'
  /** Fristen räknas från leveranstiden för Z03L. */
  ankare: 'Z03L_LEVERANSTID'
  ankareSakerhet: Sakerhet
  /** Bara dessa Z03-varianter startar en Z04L-frist (BESLUT, se avvikelser). */
  utlosandeVarianter: readonly string[]
}

export type Z04lFristFakta = {
  /** Varianten på det Z03-meddelande som startade ärendet. */
  utlosandeVariant: string
  /** Z03L som avvisats eller återtagits startar ingen frist: bara ett byte som kan godkännas bevakas. */
  z03lStatus: 'aktiv' | 'avvisad' | 'aterkallad'
  /** När Z04L togs emot, om det har kommit. */
  z04lMottagenAt?: Tidpunkt | null
  /** Tidpunkt för kontrollen; används bara när Z04L saknas. */
  kontrolleradAt?: Tidpunkt | null
}

const KALLA_SIDA_24H =
  'Energiföretagen 2026-09-04 ”Tekniskt leverantörsbyte på 24 h”; ETG 2026-04-28 s.3; EU 2026/855 art. 1.1, bilagan steg 1.13–1.19; förordning 1182/71 art. 3; H 26B §4.1.8 tryckt s.88; ENTSO-E/EU DSO Guidance s.10–11; T 24.A rev 7 s.11, §5.2.5 s.29'

const BARA_Z03L = {
  vad: 'Bara Z03L startar fristen; Z03LK bevakas inte.',
  sakerhet: 'BESLUT',
  beslut: 'Rättningsplanen 2026-12-07, steg 2: "Z04L (bara Z03L)".',
  motivering: 'En bevakad Z03LK ger falsk fail.',
} as const

const avvikelseTreDagar: Avvikelse = {
  ...BARA_Z03L,
  kallor: [
    {
      dokument: 'EIFS 2025:1; EU 2026/855',
      avsnitt: 'EIFS 2025:1; EU 2026/855, EIFS s. 21 (11 kap. 6 §); EU art. 1.1 och 12',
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
}

// Ägarbeslutet i rättningsplanen (godkänd 2026-12-07), avsnittet "Ägarbeslut".
const AGARBESLUT: Kalla = {
  dokument: 'Rättnings- och byggplan för Gridex OPS som Ediel-ombud (godkänd av ägaren 2026-12-07)',
  avsnitt: 'Bakgrund, Ägarbeslut',
  citat: 'Z04L: 24 h för bara Z03L, från 2026-12-31.',
  fil: 'quality/audits/ediel-regelgranskning-2026-12-03/rattningsplan-2026-12-07/RATTNINGSPLAN.md',
}

// Matrisen anger att 24 h för Z04LK är Gridex tolkning; registret bevakar inte Z03LK.
const GRIDEX_TOLKNING_Z04LK =
  'att ändå tillämpa 24 timmar på Z03L mottagen 2026-12-31 och på Z04LK är Gridex tolkning enligt kontrollen av F-018 (ägarens 24-timmarsregel gäller det ordinarie Z04L-svaret)'

const avvikelse24Timmar: Avvikelse = {
  ...BARA_Z03L,
  kallor: [
    {
      dokument: 'Energiföretagen 2026-09-04; EU 2026/855; förordning 1182/71; Elmarknadshandboken 26B; ETG 2026-04-28',
      avsnitt: KALLA_SIDA_24H,
      citat: GRIDEX_TOLKNING_Z04LK,
      matrisId: 'P-05-LUCKA',
      matrisFalt: 'regel',
    },
    {
      dokument: 'Energiföretagen 2026-09-04; EU 2026/855; förordning 1182/71; Elmarknadshandboken 26B; ETG 2026-04-28',
      avsnitt: KALLA_SIDA_24H,
      citat: GRIDEX_TOLKNING_Z04LK,
      matrisId: 'VD01-CAL',
      matrisFalt: 'regel',
    },
    AGARBESLUT,
  ],
}

const perioder: readonly Period<Z04lFristParams>[] = [
  {
    // Kalendern för helgflytt börjar 2026-01-01; tidigare datum ger fel (fail closed).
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
    avvikelser: [avvikelseTreDagar],
    matrisId: ['P-05', 'P-05-SVAR', 'Z04L-Z04LK-CONFIRM-3D', 'EIFS-D-11-06-001'],
    lage: 'logg',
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
    // Ägarbeslut (F-016 och VD01-CAL): löpande 24 timmar från 2026-12-31. Ankaret är HÄRLEDD.
    sakerhet: 'BESLUT',
    kalla: {
      dokument: 'Energiföretagen 2026-09-04; EU 2026/855; förordning 1182/71; Elmarknadshandboken 26B; ETG 2026-04-28',
      avsnitt: KALLA_SIDA_24H,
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
      // Ägarbeslutet som BESLUT-nivån för perioden vilar på (tillsammans med F-016 i VD01-CAL).
      AGARBESLUT,
    ],
    avvikelser: [avvikelse24Timmar],
    matrisId: ['P-05-LUCKA', 'VD01-CAL', 'BD-03-LUCKA'],
    lage: 'logg',
  },
]

export default defineRule<'Z04L-FRIST', Z04lFristParams, Z04lFristFakta, FristDetalj>({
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
  helgflytt: HELGFLYTT,
  perioder,
  vidFel: {
    typ: 'IGNORE',
    beskrivning: 'Ingen kvittenskod. Uteblivet Z04L efter fristen: kontakta nätet omgående (bygghandbok 13_Z04, rad 59).',
  },
  evaluate(fakta, params, at) {
    if (!params.utlosandeVarianter.includes(fakta.utlosandeVariant)) return { status: 'not_applicable' }
    // Fristen gäller bara om leverantörsbytet kan godkännas.
    if (fakta.z03lStatus !== 'aktiv') return { status: 'not_applicable' }
    // Timfrister är löpande tid; helgflytt påverkar bara dagsfrister.
    const fristTill = beraknaFrist(at, params.langd, params.enhet, HELGFLYTT)
    return fristUtfall(fristTill, fakta.z04lMottagenAt, fakta.kontrolleradAt)
  },
})
