// Läge logg: utfallet mäts och loggas men styr ingen kvittens förrän regeln jämförts och satts i läget aktiv.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'PRODAT-MOTT-217-KOD',
  namn: 'PRODAT 217: mätmetod ur kodlistan vid mottagning',
  beskrivning: 'Mätmetod (217) i ett mottaget PRODAT ska vara en giltig kod: Z01, Z02, Z03 eller Z04 (Bilaga 4 s. 123). Fel innehåll ger ERC 42 med A904 217.',
  gor: 'Prövar varje mottaget 217 i första registret mot kodlistan.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['PRODAT'],
    meddelanden: ['PRODAT Z02', 'PRODAT Z04', 'PRODAT Z06', 'PRODAT Z10', 'PRODAT Z14'],
    varianter: ['Z02L', 'Z02LK', 'Z04-Z25', 'Z04A', 'Z04C', 'Z04D', 'Z04L', 'Z04LK', 'Z06E', 'Z10M', 'Z14V', 'Z14VH'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: { typ: 'faltkontroll', kontroll: 'kodlista' },
  perioder: [
    {
      giltigFran: '2026-04-01',
      giltigTill: '2027-03-31',
      params: { falt: '217', plats: 'CCI+Z04/CAV:0', tillatna: ['Z01', 'Z02', 'Z03', 'Z04'] },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'Uppgifter i PRODAT 26-A; P 26.A r4',
        avsnitt: 'Uppgifter i PRODAT 26-A, Uppgifter i PRODAT!rad 42; P 26.A r4 s. 19; P 26.A r4 s. 121–126; P 26.A r4 s. 93–96',
        citat: '217 | Measure method | Mätmetod | - | R | R | R | - | D | - | D | R | R | D | - | - | Anger om anläggningen har eller kommer få kvartsvis/timvis/månadsvis/årsvis mätning.',
        matrisId: 'FK-PF-Z02L-217',
      },
      matrisId: [
        'FK-PF-Z02L-217',
        'FK-PF-Z02LK-217',
        'FK-PF-Z04-Z25-217',
        'FK-PF-Z04A-217',
        'FK-PF-Z04C-217',
        'FK-PF-Z04D-217',
        'FK-PF-Z04L-217',
        'FK-PF-Z04LK-217',
        'FK-PF-Z06E-217',
        'FK-PF-Z10M-217',
        'FK-PF-Z14V-217',
        'FK-PF-Z14VH-217',
      ],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'ERC', kod: '42', beskrivning: 'ERC 42 med A904 217: Felaktigt Mätmetod <värde>' },
  alias: ['err:C2-217-254-KOD', 'err:V2-KODLISTA-MOTT', 'err:V2-Z14-MOTT'],
})
