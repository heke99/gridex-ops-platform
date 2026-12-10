// F-311-BPI (suffix): -T/-S ska stämma med upplösningen. Läge logg: ny avvisning som mäts först.
// Regeln är data; utvärderaren utiltsfaltkontroll (utvarderare/utiltsfaltkontroll.ts) kör den och
// lib/ediel/utilts/registerKontroll.ts läser fältet enligt params.utdrag.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-311-UPPLOSNING',
  namn: 'BPI-suffixet stämmer med upplösningen',
  beskrivning: 'BPI-suffixet -T används för kvart och timme (även dygn) och -S för månad och år (beslut Svk30; U 25.A-5 s. 48).',
  gor: 'Ger ERC 42 med A904 311 när suffixet -S/-T i UNB/0026 inte stämmer med formatet i DTM+354 (801 år, 802 månad, 804 dygn, 806 minuter).',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['UTILTS'],
    meddelanden: ['E31', 'E66', 'S02', 'S03', 'S07'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: {
    typ: 'utiltsfaltkontroll',
    kontroll: 'tillatnaPar',
  },
  perioder: [
    {
      giltigFran: null,
      giltigTill: null,
      params: {
        falt: '311',
        niva: 'transaktion',
        utdrag: {
          namngivet: 'bpiSuffixMotUpplosning',
        },
        par: [
          ['T', '806'],
          ['T', '804'],
          ['S', '802'],
          ['S', '801'],
        ],
      },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25.A-5, 48',
        citat: 'Det är INTE tillåtet att … skicka kvarts- och månadsupplösning i ett och samma UTILTS-meddelande (jfr Application Referencekoden i UNB) … skicka flera olika ”anledning till transaktionen” i ett meddelande.',
        matrisId: 'Svk30',
      },
      ovrigaKallor: [
        {
          dokument: 'U 25.A-5; T 24.A r7; TGT 6.0.6',
          avsnitt: 'UTILTS 25-A-5 §3.6.11 s.40, §3.6.13 s.41–42, §§3.6.18–19 s.47–48, §5.2 s.107, bilaga 1–2 s.121–133; T 24.A rev 7 §5.2.3 s.28; TGT 6.0.6 U1.2.1/1b s.83',
          citat: 'U s.48: ”Det är INTE tillåtet att … skicka kvarts- och månadsupplösning i ett och samma UTILTS-meddelande … skicka flera olika ”anledning till transaktionen” i ett meddelande.” U s.42: ”…får man skicka två olika avräkningsmetoder i ett och samma meddelande – så länge inte olika mätmetoder används”. TGT s.83: ”felaktig Upplösning (60 eller 15 kan inte kombineras med månad) … ERC 42 … 4441 = 508”.',
          matrisId: 'Svk30-LUCKA',
        },
      ],
      matrisId: ['Svk30', 'Svk30-LUCKA'],
      lage: 'logg',
    },
  ],
  vidFel: {
    typ: 'ERC',
    kod: '42',
    beskrivning: 'Negativt APERAK med ERC 42 och A904 311 för BPI som bryter mot upplösningen (Gridex tolkning i Svk30-LUCKA).',
  },
})
