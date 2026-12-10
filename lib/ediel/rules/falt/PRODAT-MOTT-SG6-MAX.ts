// Läge logg: utfallet mäts och loggas men styr ingen kvittens förrän regeln jämförts och satts i läget aktiv.
// Matrisraden anger ingen ERC/A904 för maxantalet; vidFel är därför IGNORE.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'PRODAT-MOTT-SG6-MAX',
  namn: 'PRODAT: SG6 (RFF i huvudet) högst en gång',
  beskrivning: 'Anvisningens maxantal: SG6 (RFF i huvudet) högst en gång (P 26.A r4 §2.5 s. 40). Prövas i APERAK, inte i CONTRL.',
  gor: 'Räknar RFF@huvud och jämför med 1.',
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
      params: { falt: 'SG6', plats: 'RFF@huvud', max: 1 },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'PRODAT-APERAK-anvisning 26.A r4',
        avsnitt: 's. 40',
        citat: 'Meddelandediagram: SG. 6 ... O 1',
        matrisId: 'P-S-040-SG6',
      },
      matrisId: ['P-S-040-SG6'],
      lage: 'logg',
    },
  ],
  vidFel: {
    typ: 'IGNORE',
    beskrivning: 'Matrisraden anger ingen felkod för maxantalet; utfallet loggas för uppföljning.',
  },
  alias: ['err:G2-STRUKTUR-MAX'],
})
