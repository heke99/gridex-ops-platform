// Läge logg: utfallet mäts och loggas men styr ingen kvittens förrän regeln jämförts och satts i läget aktiv.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'PRODAT-MOTT-513-KOD',
  namn: 'PRODAT 513: riktning ur kodlistan vid mottagning',
  beskrivning: 'Riktning (513, typ av anläggning) i ett mottaget Z14 ska vara E17, E18 eller E19 (Bilaga 4). Fel innehåll ger ERC 42 med A904 513.',
  gor: 'Prövar varje mottaget 513 i första registret mot kodlistan.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['PRODAT'],
    meddelanden: ['PRODAT Z14'],
    varianter: ['Z14V', 'Z14VH'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: { typ: 'faltkontroll', kontroll: 'kodlista' },
  perioder: [
    {
      giltigFran: '2026-04-01',
      giltigTill: '2027-03-31',
      params: { falt: '513', plats: 'CCI+Z22/CAV:0', tillatna: ['E17', 'E18', 'E19'] },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'Uppgifter i PRODAT 26-A; P 26.A r4',
        avsnitt: 'Uppgifter i PRODAT 26-A, Uppgifter i PRODAT!rad 82; P 26.A r4 s. 22; P 26.A r4 s. 74; P 26.A r4 s. 36; P 26.A r4 s. 121–126; P 26.A r4 s. 93–96',
        citat: 'Description C889 CHARACTERISTIC M M VALUE 7111 Characteristic value, D an..3 R Typ av anläggning, fält 513. coded E17 Consumption (förbrukning) E18 Production (produktion) E19 Combined (en kombination/ej spec.) 1131 Code list qualifier X an..3 3055 Code list responsible D an..3 X agency, coded 7110…',
        matrisId: 'FK-PF-Z14V-513',
      },
      matrisId: ['FK-PF-Z14V-513', 'FK-PF-Z14VH-513'],
      lage: 'logg',
    },
    {
      giltigFran: '2027-04-01',
      giltigTill: null,
      params: { falt: '513', plats: 'CCI+Z22/CAV:0', tillatna: ['E17', 'E18', 'E19'] },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'P 27.A r1',
        avsnitt: 'P 27.A r1 s. 22; P 27.A r1 s. 36; P 27.A r1 s. 74; P 27.A r1 s. 121–126; P 27.A r1 s. 93–96',
        citat: 'Anges i Z13 513 - - - - - - - - - R D - - Point (Flow Direction) anläggning) och i Z14 (utom i Z14N).',
        matrisId: 'FK-P27-PF-Z14V-513',
      },
      matrisId: ['FK-P27-PF-Z14V-513', 'FK-P27-PF-Z14VH-513'],
      lage: 'logg',
    },
  ],
  vidFel: {
    typ: 'ERC',
    kod: '42',
    beskrivning: 'ERC 42 med A904 513: Felaktigt Riktning (Typ av anläggning) <värde>',
  },
  alias: ['err:V2-Z14-MOTT'],
})
