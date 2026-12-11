// G2-UTILTS-E10-E50 (del: E50): mäts i läge logg när matchningen anger leveransperioden (supplyFrom/supplyTo i
// parsed_payload.utiltsTransactionMatches). E10 och karantänen ägs av steg 9.
// Regeln är data; utvärderaren utiltsfaltkontroll (utvarderare/utiltsfaltkontroll.ts) kör den och
// lib/ediel/utilts/registerKontroll.ts läser fältet enligt params.utdrag.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-E50-LEVERANS',
  namn: 'Mätvärden för en känd anläggning ligger inom leveransen',
  beskrivning: 'Okänd anläggningsidentitet skiljs från fel giltighetsperiod: E10 när anläggningen är okänd för bolaget, E50 när den är känd men perioden ligger utanför leveransen (beslut E14). Värden utan behörighetskoppling hålls i karantän (beslut E13; steg 9).',
  gor: 'Ger UTILTS-ERR med avvisningsorsak E50 för transaktionen när leveransperioden (fält 245, DTM+324) för en matchad anläggning ligger utanför tenantens leverans.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['UTILTS'],
    meddelanden: ['E66'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: {
    typ: 'utiltsfaltkontroll',
    kontroll: 'inomPeriod',
  },
  perioder: [
    {
      giltigFran: null,
      giltigTill: null,
      params: {
        falt: '245',
        niva: 'transaktion',
        utdrag: {
          namngivet: 'leveransperiod',
        },
      },
      sakerhet: 'BESLUT',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25.A-5 s. 130–131; U 25.A-5 s. 10',
        citat: 'Okänd anläggningsidentitet skiljs från fel giltighetsperiod: E10 när anläggningen är okänd för bolaget, E50 när den är känd men perioden ligger utanför leveransen; ett bolag får aldrig uppgifter om en annan tenants innehav.',
        matrisId: 'E14',
        matrisFalt: 'regel',
      },
      ovrigaKallor: [
        {
          dokument: 'U 25.A-5',
          avsnitt: 'U 25-A-5 §3.6.6 s. 37; Bilaga 2 s. 130',
          citat: 'U 25-A-5 s. 37: ”Mottagaren kan vänta med att hantera de nya värdena tills aviseringen har kommit, men då får ingen ny kvittens skickas, vare sig negativ eller positiv.”; Bilaga 2 s. 130: ”Kontrollera mottagna UTILTS-transaktioner, som gått igenom Anvisningskontrollen utan fel, enligt nedanstående lista.”',
          matrisId: 'E13',
        },
      ],
      matrisId: ['E14', 'E13'],
      lage: 'logg',
    },
  ],
  vidFel: {
    typ: '531',
    kod: 'E50',
    beskrivning: 'UTILTS-ERR med avvisningsorsak E50 i fält 531 för transaktionen (U 25.A-5 Bilaga 2 s. 130–131).',
  },
})
