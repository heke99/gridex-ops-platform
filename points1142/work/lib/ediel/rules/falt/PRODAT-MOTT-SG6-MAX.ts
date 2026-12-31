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
    {
      giltigFran: '2027-04-01',
      giltigTill: null,
      params: { falt: 'SG6', plats: 'RFF@huvud', max: 1 },
      sakerhet: 'HÄRLEDD',
      kalla: {
        dokument: 'PRODAT-APERAK-anvisning 26.A r4',
        avsnitt: 's. 40',
        citat: 'Meddelandediagram: SG. 6 ... O 1',
        matrisId: 'P-S-040-SG6',
      },
      ovrigaKallor: [
        {
          dokument: 'P 27.A r1',
          avsnitt: 'P 27.A r1 s. 17 (§2.2); P 27.A r1 s. 121; P 27.A r1 s. 17; P 27.A r1 s. 47',
          citat: '315 Avsändarens org.nr - - O - - - - - - - - - - no Avsändarens organisationsnummer Giltigt Ediel-id enligt Ediel-register i Edielportalen … Description C506 REFERENCE M M 1153 Reference qualifier M an..3 M XA Company/place registration number 1154 Reference number R an..35 R Avsändarens organisationsnummer, fält 315.',
          matrisId: 'P27-PF-Z02L-315',
        },
      ],
      matrisId: ['P-S-040-SG6', 'P27-PF-Z02L-315'],
      lage: 'logg',
    },
  ],
  vidFel: {
    typ: 'IGNORE',
    beskrivning: 'Matrisraden anger ingen felkod för maxantalet; utfallet loggas för uppföljning.',
  },
  alias: ['err:G2-STRUKTUR-MAX'],
})
