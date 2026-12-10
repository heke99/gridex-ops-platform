// Läge aktiv: utfallet styr mottagningens APERAK.
// Rättar V2-Z15-C829: registerstrukturkontrollen gav 42/258.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'PRODAT-MOTT-258-EXTRA',
  namn: 'Z15 258: medskickat C829 ignoreras vid mottagning',
  beskrivning: 'Fält 258 (sekvensnummer, LIN/C829) används inte i Z15. Ett medskickat C829 får inte ge negativ APERAK eller negativt CONTRL; mottagaren får bortse från det (T 24.A r7 §7.5 s. 37; Bilaga 4 s. 121).',
  gor: 'Gör att registerstrukturkontrollen inte avvisar ett mottaget Z15 för ett ensamt C829; fältet loggas som ignorerat.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['PRODAT'],
    meddelanden: ['PRODAT Z15'],
    varianter: ['Z15C', 'Z15V', 'Z15VH'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: { typ: 'faltkontroll', kontroll: 'krav' },
  perioder: [
    {
      giltigFran: '2026-04-01',
      giltigTill: '2027-03-31',
      params: { falt: '258', plats: 'LIN:4:1', saknas: 'inget_fel', extra: 'ignoreras' },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'Uppgifter i PRODAT 26-A; P 26.A r4',
        avsnitt: 'Uppgifter i PRODAT 26-A, Uppgifter i PRODAT!rad 16; P 26.A r4 s. 17; P 26.A r4 s. 121–126; P 26.A r4 s. 93–96',
        citat: '258 | Sub-line number | Sekvensnummer | - | - | - | D | - | D | - | - | D | - | - | - | - | Sekvensnummer för varje register för aktuell anläggning/mätare. Obligatorisk för anläggningar (mätare) med fler register. Anges ej för anläggningar med endast ett register. För detaljerad information om uppgifter för register 2 och högre, se bilaga 2.',
        matrisId: 'FK-PF-Z15V-258',
      },
      matrisId: ['FK-PF-Z15V-258', 'FK-PF-Z15VH-258', 'FK-PF-Z15C-258', 'Z1518-K-REG-EXTRA'],
      lage: 'aktiv',
    },
    {
      giltigFran: '2027-04-01',
      giltigTill: null,
      params: { falt: '258', plats: 'LIN:4:1', saknas: 'inget_fel', extra: 'ignoreras' },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'P 27.A r1',
        avsnitt: 'P 27.A r1 s. 17 (§2.2); P 27.A r1 s. 17; P 27.A r1 s. 48; P 27.A r1 s. 121–126; P 27.A r1 s. 93–96',
        citat: '258 Sub-line number Sekvensnummer - - - D - D - - D - - - - anläggningar med endast ett register. För detaljerad information om uppgifter för register 2 och högre, se bilaga 2. Avser det datum som leverans startar. Giltigt',
        matrisId: 'FK-P27-PF-Z15V-258',
      },
      matrisId: ['FK-P27-PF-Z15V-258', 'FK-P27-PF-Z15VH-258', 'FK-P27-PF-Z15C-258', 'Z1518-K-REG-EXTRA'],
      lage: 'aktiv',
    },
  ],
  vidFel: { typ: 'IGNORE', beskrivning: 'Extra information i ett oanvänt fält ger ingen negativ kvittens.' },
  alias: ['err:V2-Z15-C829'],
})
