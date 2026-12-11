// Läge logg: utfallet mäts och loggas men styr ingen kvittens förrän regeln jämförts och satts i läget aktiv.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'PRODAT-MOTT-Z06-210-DATUM',
  namn: 'Z06 210: avtalets startdatum är ett giltigt datum',
  beskrivning: 'Avtal, startdatum (210) i Z06 ska vara ett giltigt datum enligt Handboken (Bilaga 4 s. 121). Fel innehåll ger ERC 42 med A904 210. När ändringen gäller före leveransstart krävs fältet; det villkoret prövas inte här.',
  gor: 'Prövar format och datum i DTM+92 i första registret.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['PRODAT'],
    meddelanden: ['PRODAT Z06'],
    varianter: ['Z06E', 'Z06F', 'Z06G'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: { typ: 'faltkontroll', kontroll: 'giltigtDatum' },
  perioder: [
    {
      giltigFran: '2026-04-01',
      giltigTill: '2027-03-31',
      params: { falt: '210', plats: 'DTM+92' },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'Uppgifter i PRODAT 26-A; P 26.A r4',
        avsnitt: 'Uppgifter i PRODAT 26-A, Uppgifter i PRODAT!rad 17; P 26.A r4 s. 17; P 26.A r4 s. 52; P 26.A r4 s. 121–126; P 26.A r4 s. 93–96',
        citat: 'Description C507 DATE/TIME/PERIOD M M 2005 Date/time/period M an..3 M 92 Contract start date qualifier 2380 Date/time/period R an..35 R Avtal, startdatum, fält 210.',
        matrisId: 'FK-PF-Z06E-210',
      },
      matrisId: ['FK-PF-Z06E-210', 'FK-PF-Z06F-210', 'FK-PF-Z06G-210'],
      lage: 'logg',
    },
    {
      giltigFran: '2027-04-01',
      giltigTill: null,
      params: { falt: '210', plats: 'DTM+92' },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'P 27.A r1',
        avsnitt: 'P 27.A r1 s. 17 (§2.2); P 27.A r1 s. 17; P 27.A r1 s. 18; P 27.A r1 s. 51; P 27.A r1 s. 121–126; P 27.A r1 s. 93–96',
        citat: '210 Contract start date Avtal, startdatum R - R R - D - D D - - - - startdatum, se Handboken. PRODAT-APERAK Sida 17 av',
        matrisId: 'FK-P27-PF-Z06E-210',
      },
      matrisId: ['FK-P27-PF-Z06E-210', 'FK-P27-PF-Z06F-210', 'FK-P27-PF-Z06G-210'],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'ERC', kod: '42', beskrivning: 'ERC 42 med A904 210: Felaktigt Avtal, startdatum <värde>' },
  alias: ['err:G2-Z06-210'],
})
