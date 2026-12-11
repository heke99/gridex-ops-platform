// Läge logg: utfallet mäts och loggas men styr ingen kvittens förrän regeln jämförts och satts i läget aktiv.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'PRODAT-MOTT-Z10-216-KLOCKSLAG',
  namn: 'Z10M 216: mätarbytet anges kl. 00:00 i elmarknaden',
  beskrivning: 'Tidpunkten för mätarbytet anges i fältet Giltighetsdatum (216). Där ska alltid stå kl. 00:00 den aktuella dagen för meddelanden på elmarknaden (Bilaga 1 s. 112). Fel innehåll ger ERC 42 med A904 216.',
  gor: 'Prövar klockslaget i DTM+157 i första registret.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['PRODAT'],
    meddelanden: ['PRODAT Z10'],
    varianter: ['Z10M'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: { typ: 'faltkontroll', kontroll: 'klockslag' },
  perioder: [
    {
      giltigFran: '2026-04-01',
      giltigTill: '2027-03-31',
      params: { falt: '216', plats: 'DTM+157', klockslag: '0000' },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'P 26.A r4 (PRODAT-APERAK anvisning)',
        avsnitt: 'P 26.A r4 (PRODAT-APERAK anvisning), 112 (bilaga 1); P 27.A r1 s. 18 (§2.2); P 27.A r1 s. 18; P 27.A r1 s. 51; P 27.A r1 s. 121–126; P 27.A r1 s. 93–96 (27.A-fältkatalogens rad FK-P27-PF-Z10M-216, jämförd med P 26.A r4 i omgång 20)',
        citat: 'Tidpunkten för mätarbytet anges i fältet Giltighetsdatum. Där ska alltid stå kl 00:00 den aktuella dagen för meddelanden på elmarkanden och 06:00 den aktuella dagen för meddelanden inom naturgasmarknaden. | 216 Validity start date - - - - - R - D R - - - - from istället fält 210 eller 211. Giltigt datum, se Handboken. First meter reading Datum för första 212 - - - O - - - - - - - - - Avser det datum när avläsning startar. Date mätaravläsning Om avsändaren känner till elanvändarens födelsedatum och använder ett annat kund-id än födelsedatum/personnummer för Elanvändaren',
        matrisId: 'P26-R4-10-ELECTRIC-WRONG-TIME',
      },
      matrisId: ['FK-PF-Z10M-216', 'P26-R4-10-ELECTRIC-WRONG-TIME', 'V17-K-Z10M-216'],
      lage: 'logg',
    },
    {
      giltigFran: '2027-04-01',
      giltigTill: null,
      params: { falt: '216', plats: 'DTM+157', klockslag: '0000' },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'P 26.A r4 (PRODAT-APERAK anvisning)',
        avsnitt: 'P 26.A r4 (PRODAT-APERAK anvisning), 112 (bilaga 1); P 27.A r1 s. 18 (§2.2); P 27.A r1 s. 18; P 27.A r1 s. 51; P 27.A r1 s. 121–126; P 27.A r1 s. 93–96 (27.A-fältkatalogens rad FK-P27-PF-Z10M-216, jämförd med P 26.A r4 i omgång 20)',
        citat: 'Tidpunkten för mätarbytet anges i fältet Giltighetsdatum. Där ska alltid stå kl 00:00 den aktuella dagen för meddelanden på elmarkanden och 06:00 den aktuella dagen för meddelanden inom naturgasmarknaden. | 216 Validity start date - - - - - R - D R - - - - from istället fält 210 eller 211. Giltigt datum, se Handboken. First meter reading Datum för första 212 - - - O - - - - - - - - - Avser det datum när avläsning startar. Date mätaravläsning Om avsändaren känner till elanvändarens födelsedatum och använder ett annat kund-id än födelsedatum/personnummer för Elanvändaren',
        matrisId: 'P26-R4-10-ELECTRIC-WRONG-TIME',
      },
      matrisId: ['FK-P27-PF-Z10M-216', 'P26-R4-10-ELECTRIC-WRONG-TIME', 'V17-K-Z10M-216'],
      lage: 'logg',
    },
  ],
  vidFel: {
    typ: 'ERC',
    kod: '42',
    beskrivning: 'ERC 42 med A904 216: Felaktigt Giltighetsdatum – giltig from <värde>',
  },
  alias: ['err:C2-Z10M'],
})
