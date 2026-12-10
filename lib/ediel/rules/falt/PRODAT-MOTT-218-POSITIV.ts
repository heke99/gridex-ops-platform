// Läge logg: utfallet mäts och loggas men styr ingen kvittens förrän regeln jämförts och satts i läget aktiv.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'PRODAT-MOTT-218-POSITIV',
  namn: 'PRODAT 218: antal siffror numeriskt och större än noll',
  beskrivning: 'Antal siffror, mätare (218) ska vara numeriskt och större än noll (Bilaga 4 s. 123). Fel innehåll ger ERC 42 med A904 218.',
  gor: 'Prövar varje mottaget 218 i första registret.',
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
      params: { falt: '218', plats: 'CCI+Z05/CAV:3' },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'Uppgifter i PRODAT 26-A; P 26.A r4',
        avsnitt: 'Uppgifter i PRODAT 26-A, Uppgifter i PRODAT!rad 50; P 26.A r4 s. 20; P 26.A r4 s. 60; P 26.A r4 s. 118; P 26.A r4 s. 123; P 26.A r4 s. 121–126; P 26.A r4 s. 93–96',
        citat: '218 Antal siffror, mätare D D D Kan variera för olika (SG14/CAV/C889/7110) register.',
        matrisId: 'FK-PF-Z04-Z25-218',
      },
      matrisId: [
        'FK-PF-Z04-Z25-218',
        'FK-PF-Z04A-218',
        'FK-PF-Z04C-218',
        'FK-PF-Z04D-218',
        'FK-PF-Z04L-218',
        'FK-PF-Z04LK-218',
        'FK-PF-Z06E-218',
        'FK-PF-Z06F-218',
        'FK-PF-Z06G-218',
        'FK-PF-Z10M-218',
        'P-K-123-1-19',
      ],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'ERC', kod: '42', beskrivning: 'ERC 42 med A904 218: Felaktigt Antal siffror, mätare <värde>' },
  alias: ['err:G2-PRODAT-BILAGA4'],
})
