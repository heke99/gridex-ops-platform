// Läge logg: utfallet mäts och loggas men styr ingen kvittens förrän regeln jämförts och satts i läget aktiv.
// Matrisraden anger ingen ERC/A904 för maxantalet; vidFel är därför IGNORE.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'PRODAT-MOTT-FTX-HUVUD-MAX',
  namn: 'PRODAT: FTX i huvudet högst en gång',
  beskrivning: 'Anvisningens maxantal: FTX i huvudet högst en gång (P 26.A r4 §2.5 s. 40). Prövas i APERAK, inte i CONTRL.',
  gor: 'Räknar FTX@huvud och jämför med 1.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['PRODAT'],
    meddelanden: ['PRODAT Z02', 'PRODAT Z04', 'PRODAT Z05', 'PRODAT Z06', 'PRODAT Z10', 'PRODAT Z14', 'PRODAT Z15'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: { typ: 'faltkontroll', kontroll: 'maxAntal' },
  perioder: [
    {
      giltigFran: null,
      giltigTill: '2027-03-31',
      params: { falt: '301', plats: 'FTX@huvud', max: 1 },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'P 26.A r4',
        avsnitt: 'P 26.A r4 s. 46',
        citat: 'Ediel-anvisning PRODAT och APERAK Version 26.A och 16.B – giltig fr o m 1 april 2026 och 1 december 2016 FTX – Free text (O) Fritext bör ej användas.',
        matrisId: 'P-S-046-05',
      },
      matrisId: ['P-S-046-05'],
      lage: 'logg',
    },
  ],
  vidFel: {
    typ: 'IGNORE',
    beskrivning: 'Matrisraden anger ingen felkod för maxantalet; utfallet loggas för uppföljning.',
  },
  alias: ['err:G2-STRUKTUR-MAX'],
})
