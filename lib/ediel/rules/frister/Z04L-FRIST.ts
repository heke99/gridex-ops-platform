// Exempelregel för registret. Inte inkopplad i produktionskod (läge: logg).
import { defineRule, type Helgflytt, type Period, type Sakerhet } from '../defineRule'
import { beraknaFrist, fristUtfall, type FristDetalj } from '../frist'

const HELGFLYTT: Helgflytt = 'sfs1930_173'

export type Z04lFristParams = {
  langd: number
  enhet: 'kalenderdagar' | 'timmar'
  /** Fristen räknas från leveranstiden för Z03L. */
  ankare: 'Z03L_LEVERANSTID'
  ankareSakerhet: Sakerhet
  /** Bara dessa Z03-varianter startar en Z04L-frist. */
  utlosandeVarianter: readonly string[]
}

export type Z04lFristFakta = {
  /** Varianten på det Z03-meddelande som startade ärendet. */
  utlosandeVariant: string
  /** När Z04L togs emot, om det har kommit. */
  z04lMottagenAt?: Date | string | null
  /** Tidpunkt för kontrollen; används bara när Z04L saknas. */
  kontrolleradAt?: Date | string | null
}

const perioder: readonly Period<Z04lFristParams>[] = [
  {
    giltigFran: null,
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
    },
    matrisId: ['P-05', 'P-05-SVAR'],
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
    sakerhet: 'HÄRLEDD',
    kalla: {
      dokument: 'Energiföretagen 2026-09-04; EU 2026/855; förordning 1182/71; Elmarknadshandboken 26B; ETG 2026-04-28',
      avsnitt:
        'Energiföretagen 2026-09-04 ”Tekniskt leverantörsbyte på 24 h”; ETG 2026-04-28 s.3; EU 2026/855 art. 1.1, bilagan steg 1.13–1.19; förordning 1182/71 art. 3; H 26B §4.1.8 tryckt s.88; ENTSO-E/EU DSO Guidance s.10–11; T 24.A rev 7 s.11, §5.2.5 s.29',
      citat:
        'Energiföretagen: ”Det innebär att Z04L ska skickas inom 24 timmar från och med mottagen Z03L om leverantörsbytet godkänns.” ETG: ”Tolkningen bör vara att det är PRODAT Z04 som ska skickas inom 24 timmar, oavsett dag i veckan”. Guidance s.11: ”For future-dated switches, step 1.19 is still executed in the 24 hours beginning from step 1.13”. H s.88: ”Samtidigt som Z04L sänds till det framtida elhandelsföretaget ska Z05L sändas till det nuvarande”.',
    },
    matrisId: ['P-05-LUCKA', 'VD01-CAL', 'BD-03'],
    lage: 'logg',
  },
]

export default defineRule<'Z04L-FRIST', Z04lFristParams, Z04lFristFakta, FristDetalj>({
  id: 'Z04L-FRIST',
  namn: 'Frist för Z04L efter Z03L',
  beskrivning:
    'Nätföretaget ska svara på en fullständig anmälan om leverantörsbyte (Z03L) med Z04L. Till och med 2026-12-30 gäller tredje dagen med helgflytt; från 2026-12-31 gäller 24 timmar löpande tid.',
  gor: 'Räknar fram när Z04L senast ska ha kommit, räknat från leveranstiden för Z03L, och avgör om Z04L kom i tid, saknas efter fristen eller fortfarande kan komma. Andra Z03-varianter än Z03L bevakas inte.',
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
    beskrivning: 'Ingen kvittenskod; en utebliven Z04L efter fristen blir en bevakningsavvikelse som loggas.',
  },
  evaluate(fakta, params, at) {
    if (!params.utlosandeVarianter.includes(fakta.utlosandeVariant)) return { status: 'not_applicable' }
    // Timfrister är löpande tid; helgflytt påverkar bara dagsfrister.
    const fristTill = beraknaFrist(at, params.langd, params.enhet, HELGFLYTT)
    return fristUtfall(fristTill, fakta.z04lMottagenAt, fakta.kontrolleradAt)
  },
})
