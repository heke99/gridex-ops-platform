// Läge logg: utfallet mäts och loggas men styr ingen kvittens förrän regeln jämförts och satts i läget aktiv.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'PRODAT-MOTT-310-KOD',
  namn: 'PRODAT 310: kundstatus ur kodlistan vid mottagning',
  beskrivning: 'Kundstatus (310) i ett mottaget PRODAT ska vara Z41 (Bilaga 4 s. 124). Fel innehåll ger ERC 42 med A904 310.',
  gor: 'Prövar varje mottaget 310 i första registret mot kodlistan.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['PRODAT'],
    meddelanden: ['PRODAT Z02', 'PRODAT Z04', 'PRODAT Z05', 'PRODAT Z06', 'PRODAT Z10', 'PRODAT Z14', 'PRODAT Z15'],
    varianter: ['Z05LK', 'Z06E'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: { typ: 'faltkontroll', kontroll: 'kodlista' },
  perioder: [
    {
      giltigFran: '2026-04-01',
      giltigTill: '2027-03-31',
      params: { falt: '310', plats: 'CCI+Z17/CAV:0', tillatna: ['Z41'] },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'Uppgifter i PRODAT 26-A; P 26.A r4',
        avsnitt: 'Uppgifter i PRODAT 26-A, Uppgifter i PRODAT!rad 78; P 26.A r4 s. 21; P 26.A r4 s. 73; P 26.A r4 s. 22; P 26.A r4 s. 67; P 26.A r4 s. 121–126; P 26.A r4 s. 93–96',
        citat: 'Description C889 CHARACTERISTIC M M VALUE 7111 Characteristic value, D an..3 R Kundstatus, fält 310. coded Z41 Death (dödsfall) 1131 Code list qualifier X an..3 3055 Code list responsible D an..3 X agency, coded 7110 Characteristic value D an..35 X 7110 Characteristic value X an..35 Exempel:',
        matrisId: 'FK-PF-Z05LK-310',
      },
      matrisId: ['FK-PF-Z05LK-310', 'FK-PF-Z06E-310', 'P-K-124-1-11'],
      lage: 'logg',
    },
    {
      giltigFran: '2027-04-01',
      giltigTill: null,
      params: { falt: '310', plats: 'CCI+Z17/CAV:0', tillatna: ['Z41'] },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'P 27.A r1',
        avsnitt: 'P 27.A r1 s. 21 (§2.2); P 27.A r1 s. 21; P 27.A r1 s. 22; P 27.A r1 s. 73; P 27.A r1 s. 121–126; P 27.A r1 s. 93–96',
        citat: '310 Kundstatus - - - - D D - D - - - - - Fältet används endast i anslutning till dödsfall. grid status PRODAT-APERAK Sida 21 av',
        matrisId: 'FK-P27-PF-Z05LK-310',
      },
      matrisId: ['FK-P27-PF-Z05LK-310', 'FK-P27-PF-Z06E-310', 'P-K-124-1-11'],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'ERC', kod: '42', beskrivning: 'ERC 42 med A904 310: Felaktigt Kundstatus <värde>' },
  alias: ['err:G2-PRODAT-BILAGA4'],
})
