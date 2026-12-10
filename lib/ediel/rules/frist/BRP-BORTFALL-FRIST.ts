// BRP-bortfallsbevakningen i lib/ediel/brpLoss.ts kör regeln (rättningsplanen
// 2026-12-07, steg 3, fel-ID G2-BRP-BORTFALL). Regeln är data; utvärderaren
// `frist` i utvarderare/frist.ts kör den.
// Fakta: aterstalldAt (när en återställande Z09B skapades för anläggningen) och
// kontrolleradAt (kontrollens tid). Ankaret (`at`) är tidpunkten då elhandlaren
// tog del av, eller kunde ta del av, den första underrättelsen om att
// balansansvaret upphört. Räkningen börjar dagen efter ankaret.
// Före 2027-01-01 finns ingen period; registreringen avvisas då (fail closed).
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'BRP-BORTFALL-FRIST',
  namn: 'Frist för att återställa förlorat balansansvar',
  beskrivning:
    'En elleverantör som förlorat sitt balansansvar får återställa det inom tio vardagar, dock högst femton kalenderdagar, räknat från dagen efter den första underrättelsen (elmarknadslagen 11 kap. 22 §). Gäller från 2027-01-01.',
  gor: 'Räknar fram sista dagen för att återställa balansansvaret i en anläggning, räknat från den första underrättelsen, och avgör om en återställande Z09B skapades i tid, saknas efter fristen eller fortfarande kan skapas.',
  kategori: 'frist',
  steg: 'bevakning',
  scope: {
    familj: ['PRODAT'],
    meddelanden: ['PRODAT Z09'],
    varianter: ['Z09B'],
    roller: ['DDQ', 'OMBUD'],
    riktning: 'skickar',
  },
  helgflytt: 'sfs1930_173',
  utvardering: {
    typ: 'frist',
    utford: 'aterstalldAt',
    kontroll: 'kontrolleradAt',
  },
  perioder: [
    {
      giltigFran: '2027-01-01',
      giltigTill: null,
      params: {
        langd: 10,
        enhet: 'arbetsdagar',
        takLangd: 15,
        takEnhet: 'kalenderdagar',
        ankare: 'FORSTA_UNDERRATTELSE',
        ankareSakerhet: 'KÄLLA',
      },
      sakerhet: 'HÄRLEDD',
      kalla: {
        dokument: 'SFS 2026:1281; SFS 2026:1282',
        avsnitt: 'SFS 2026:1281; SFS 2026:1282, EML 11 kap. 22, 25 §§; INF 16–17, 20, 23–24 §§',
        citat: 'EML 11:22: ”… inom en tidsfrist om tio vardagar, dock högst femton kalenderdagar …”',
        matrisId: 'FT-05',
      },
      ovrigaKallor: [
        {
          dokument: 'Elmarknadshandboken 26B (NEMHB)',
          avsnitt: 's. 98',
          citat: 'inom en tidsfrist om tio vardagar, dock högst femton kalenderdagar, återställa balansansvaret',
          matrisId: 'TF-26',
        },
      ],
      avvikelser: [
        {
          vad: 'Taket på femton kalenderdagar flyttas inte vid helg; fristen är den tidigaste av tio vardagar och femton kalenderdagar.',
          sakerhet: 'GRIDEX',
          beslut: 'Rättningsplanen 2026-12-07, steg 3: "Registrering och en frist på tio vardagar, högst femton kalenderdagar."',
          motivering: 'Den tidigare gränsen ger operatören en frist som aldrig är för sen.',
          kallor: [
            {
              dokument: 'Rättnings- och byggplan för Gridex OPS som Ediel-ombud (godkänd av ägaren 2026-12-07)',
              avsnitt: 'Steg 3, BRP-bortfall',
              citat: 'Registrering och en frist på tio vardagar, högst femton kalenderdagar.',
              fil: 'quality/audits/ediel-regelgranskning-2026-12-03/rattningsplan-2026-12-07/RATTNINGSPLAN.md',
            },
          ],
        },
      ],
      matrisId: ['FT-05', 'TF-26'],
      lage: 'aktiv',
    },
  ],
  vidFel: {
    typ: 'IGNORE',
    beskrivning:
      'Ingen kvittenskod. Utan återställt balansansvar efter fristen anvisar den systemansvariga en annan elleverantör (lag 2026:1282 16 §); kontakta balansansvarig och nätet omgående.',
  },
})
