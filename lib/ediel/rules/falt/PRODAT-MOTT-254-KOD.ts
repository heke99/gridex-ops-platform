// Läge logg: utfallet mäts och loggas men styr ingen kvittens förrän regeln jämförts och satts i läget aktiv.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'PRODAT-MOTT-254-KOD',
  namn: 'PRODAT 254: avräkningsmetod ur kodlistan vid mottagning',
  beskrivning: 'Avräkningsmetod (254) i ett mottaget PRODAT ska vara Z31 eller Z32 (Bilaga 4). Fel innehåll ger ERC 42 med A904 254.',
  gor: 'Prövar varje mottaget 254 i första registret mot kodlistan.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['PRODAT'],
    meddelanden: ['PRODAT Z04', 'PRODAT Z06', 'PRODAT Z10'],
    varianter: ['Z04-Z25', 'Z04A', 'Z04C', 'Z04D', 'Z04L', 'Z04LK', 'Z06E', 'Z10M'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: { typ: 'faltkontroll', kontroll: 'kodlista' },
  perioder: [
    {
      giltigFran: '2026-04-01',
      giltigTill: '2027-03-31',
      params: { falt: '254', plats: 'CCI+Z15/CAV:0', tillatna: ['Z31', 'Z32'] },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'Uppgifter i PRODAT 26-A; P 26.A r4',
        avsnitt: 'Uppgifter i PRODAT 26-A, Uppgifter i PRODAT!rad 66; P 26.A r4 s. 21; P 26.A r4 s. 69; P 26.A r4 s. 93; P 26.A r4 s. 105; P 26.A r4 s. 106; P 26.A r4 s. 121–126; P 26.A r4 s. 93–96',
        citat: '254 | Method for balance | Avräkningsmetod | - | - | - | R | - | D | - | - | D | - | - | - | - | Anger om dygnsavräkning (balansavräkning) eller månadsavräkning skall användas.',
        matrisId: 'FK-PF-Z04-Z25-254',
      },
      matrisId: [
        'FK-PF-Z04-Z25-254',
        'FK-PF-Z04A-254',
        'FK-PF-Z04C-254',
        'FK-PF-Z04D-254',
        'FK-PF-Z04L-254',
        'FK-PF-Z04LK-254',
        'FK-PF-Z06E-254',
        'FK-PF-Z10M-254',
      ],
      lage: 'logg',
    },
    {
      giltigFran: '2027-04-01',
      giltigTill: null,
      params: { falt: '254', plats: 'CCI+Z15/CAV:0', tillatna: ['Z31', 'Z32'] },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'P 27.A r1',
        avsnitt: 'P 27.A r1 s. 21 (§2.2); P 27.A r1 s. 21; P 27.A r1 s. 69; P 27.A r1 s. 121–126; P 27.A r1 s. 93–96',
        citat: '254 Method for balance Avräkningsmetod - - - R - D - - D - - - - Anger om dygnsavräkning (balansavräkning) eller månadsavräkning skall användas. Settlement (dygns/månads) Z10: Obligatorisk om avräkningsmetod har ändrats för ny mätare och/eller nya mätare är under gränsen för schablon. Z06: Obligatorisk i Z06F (transaktionstyp=E64) och Z06G (transaktionstyp=E32). Frivillig i Z06E. För anläggningar',
        matrisId: 'FK-P27-PF-Z04-Z25-254',
      },
      matrisId: [
        'FK-P27-PF-Z04-Z25-254',
        'FK-P27-PF-Z04A-254',
        'FK-P27-PF-Z04C-254',
        'FK-P27-PF-Z04D-254',
        'FK-P27-PF-Z04L-254',
        'FK-P27-PF-Z04LK-254',
        'FK-P27-PF-Z06E-254',
        'FK-P27-PF-Z10M-254',
      ],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'ERC', kod: '42', beskrivning: 'ERC 42 med A904 254: Felaktigt Avräkningsmetod <värde>' },
  alias: ['err:C2-217-254-KOD', 'err:V2-KODLISTA-MOTT'],
})
