// Läge logg: utfallet mäts och loggas men styr ingen kvittens förrän regeln jämförts och satts i läget aktiv.
// Matrisraden anger ingen ERC/A904 för maxantalet; vidFel är därför IGNORE.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'PRODAT-MOTT-SG4-MAX',
  namn: 'PRODAT: SG4 (NAD i huvudet) högst två gånger',
  beskrivning: 'Anvisningens maxantal: SG4 (NAD i huvudet) högst två gånger (P 26.A r4 §2.5 s. 40). Prövas i APERAK, inte i CONTRL.',
  gor: 'Räknar NAD@huvud och jämför med 2.',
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
      params: { falt: 'SG4', plats: 'NAD@huvud', max: 2 },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'PRODAT-APERAK-anvisning 26.A r4',
        avsnitt: 's. 40; 97',
        citat: 'DTM FTX SG. 4 SG. 8 … DTM SG. 1 SG. 2 SG. 3',
        matrisId: 'P-S-040-SG4',
      },
      matrisId: ['P-S-040-SG4'],
      lage: 'logg',
    },
  ],
  vidFel: {
    typ: 'IGNORE',
    beskrivning: 'Matrisraden anger ingen felkod för maxantalet; utfallet loggas för uppföljning.',
  },
  alias: ['err:G2-STRUKTUR-MAX'],
})
