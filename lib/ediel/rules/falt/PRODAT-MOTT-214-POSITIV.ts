// Läge logg: utfallet mäts och loggas men styr ingen kvittens förrän regeln jämförts och satts i läget aktiv.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'PRODAT-MOTT-214-POSITIV',
  namn: 'PRODAT 214: mätarkonstant numerisk och större än noll',
  beskrivning: 'Konstant för mätaren (214) ska vara numerisk och större än noll (Bilaga 4 s. 123). Fel innehåll ger ERC 42 med A904 214.',
  gor: 'Prövar varje mottaget 214 i första registret.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['PRODAT'],
    meddelanden: ['PRODAT Z04', 'PRODAT Z06', 'PRODAT Z10'],
    varianter: ['Z04-Z25', 'Z04A', 'Z04C', 'Z04D', 'Z04L', 'Z04LK', 'Z06E', 'Z06F', 'Z06G', 'Z10M'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: { typ: 'faltkontroll', kontroll: 'storreAnNoll' },
  perioder: [
    {
      giltigFran: '2026-04-01',
      giltigTill: '2027-03-31',
      params: { falt: '214', plats: 'CCI+Z02/CAV:3' },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'Uppgifter i PRODAT 26-A; P 26.A r4',
        avsnitt: 'Uppgifter i PRODAT 26-A, Uppgifter i PRODAT!rad 37; P 26.A r4 s. 19; P 26.A r4 s. 57; P 26.A r4 s. 118; P 26.A r4 s. 123; P 26.A r4 s. 121–126; P 26.A r4 s. 93–96',
        citat: '214 Konstant för mätaren D D D Kan variera för olika (SG14/CAV/C889/7110) register.',
        matrisId: 'FK-PF-Z04-Z25-214',
      },
      matrisId: [
        'FK-PF-Z04-Z25-214',
        'FK-PF-Z04A-214',
        'FK-PF-Z04C-214',
        'FK-PF-Z04D-214',
        'FK-PF-Z04L-214',
        'FK-PF-Z04LK-214',
        'FK-PF-Z06E-214',
        'FK-PF-Z06F-214',
        'FK-PF-Z06G-214',
        'FK-PF-Z10M-214',
        'P-K-123-1-16',
      ],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'ERC', kod: '42', beskrivning: 'ERC 42 med A904 214: Felaktigt Konstant för mätare <värde>' },
  alias: ['err:G2-PRODAT-BILAGA4', 'err:G2-Z10M-214'],
})
