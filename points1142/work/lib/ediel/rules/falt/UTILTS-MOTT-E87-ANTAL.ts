// F-E87: antalet observationer prövas mot tidsperioden och upplösningen även i E31, S03 och S02
// (tidigare bara E66 och S02 i den äldre motorn). Läge logg: ny skärpning; utfallet mäts innan
// UTILTS-ERR E87 sänds.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-E87-ANTAL',
  namn: 'Antalet observationer stämmer med period och upplösning',
  beskrivning: 'Samtliga värden som ska finnas enligt tidsperioden (fält 245, DTM+324) och upplösningen (fält 508, DTM+354) ska finnas med i SG11/QTY+135/136. Fel antal ger UTILTS-ERR med avvisningsorsak E87 (U 25.A-5 Bilaga 2 s. 131–132).',
  gor: 'Jämför antalet QTY+135/136 i transaktionen med det antal som perioden och upplösningen ger.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['UTILTS'],
    meddelanden: ['E31', 'S03', 'S02'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: { typ: 'utiltsfaltkontroll', kontroll: 'lika' },
  perioder: [
    {
      giltigFran: null,
      giltigTill: null,
      params: { falt: '515', niva: 'transaktion', utdrag: { namngivet: 'observationerMotPeriod' } },
      sakerhet: 'HÄRLEDD',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25.A-5 s. 47–48; U 25.A-5 s. 131–132; U 25.A-5 s. 132',
        citat: 'Kontrollera att samtliga värden som skall finnas med i E87 SG11/QTY+135,136/C186/ enlighet med tidsperioden och upplösningen också finns',
        matrisId: 'U-K-132-1-09',
      },
      matrisId: ['U-K-132-1-09'],
      lage: 'logg',
    },
  ],
  vidFel: { typ: '531', kod: 'E87', beskrivning: 'UTILTS-ERR med avvisningsorsak E87 i fält 531 för transaktionen.' },
  alias: ['err:F-E87'],
})
