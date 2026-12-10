// Läge logg: utfallet mäts och loggas men styr ingen kvittens förrän regeln jämförts och satts i läget aktiv.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'PRODAT-MOTT-220-KOD',
  namn: 'PRODAT 220: prioritet ur kodlistan vid mottagning',
  beskrivning: 'Prioritet (220) i ett mottaget PRODAT ska vara P eller A (Bilaga 4). Fel innehåll ger ERC 42 med A904 220.',
  gor: 'Prövar varje mottaget 220 i första registret mot kodlistan.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['PRODAT'],
    meddelanden: ['PRODAT Z04', 'PRODAT Z06'],
    varianter: ['Z04-Z25', 'Z04A', 'Z04C', 'Z04D', 'Z04L', 'Z04LK', 'Z06E', 'Z06F', 'Z06G'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: { typ: 'faltkontroll', kontroll: 'kodlista' },
  perioder: [
    {
      giltigFran: '2026-04-01',
      giltigTill: '2027-03-31',
      params: { falt: '220', plats: 'CCI+Z09/CAV:0', tillatna: ['P', 'A'] },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'Uppgifter i PRODAT 26-A; P 26.A r4',
        avsnitt: 'Uppgifter i PRODAT 26-A, Uppgifter i PRODAT!rad 58; P 26.A r4 s. 20; P 26.A r4 s. 64; P 26.A r4 s. 93; P 26.A r4 s. 105; P 26.A r4 s. 106; P 26.A r4 s. 121–126; P 26.A r4 s. 93–96',
        citat: 'Anger om anläggningen är prioriterad eller 220 Priority Prioritet - - - O - O - - - - - - - avkopplingsbar.',
        matrisId: 'FK-PF-Z04-Z25-220',
      },
      matrisId: [
        'FK-PF-Z04-Z25-220',
        'FK-PF-Z04A-220',
        'FK-PF-Z04C-220',
        'FK-PF-Z04D-220',
        'FK-PF-Z04L-220',
        'FK-PF-Z04LK-220',
        'FK-PF-Z06E-220',
        'FK-PF-Z06F-220',
        'FK-PF-Z06G-220',
      ],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'ERC', kod: '42', beskrivning: 'ERC 42 med A904 220: Felaktigt Prioritet <värde>' },
  alias: ['err:V2-KODLISTA-MOTT'],
})
