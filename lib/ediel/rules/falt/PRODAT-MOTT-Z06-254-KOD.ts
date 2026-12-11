// Läge aktiv: utfallet styr mottagningens APERAK.
// Z06F/G avvisades redan för ogiltig 254 men med A904 242 (V2-Z06-A904).
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'PRODAT-MOTT-Z06-254-KOD',
  namn: 'Z06F/G 254: avräkningsmetod ur kodlistan med A904 254',
  beskrivning: 'Avräkningsmetod (254) i mottaget Z06F eller Z06G ska vara Z31 eller Z32. Ett felaktigt värde ger ERC 42 med A904 254, inte 242.',
  gor: 'Prövar 254 i första registret; fel ger 42/254 för objektet.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['PRODAT'],
    meddelanden: ['PRODAT Z06'],
    varianter: ['Z06F', 'Z06G'],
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
        matrisId: 'FK-PF-Z06F-254',
      },
      matrisId: ['FK-PF-Z06F-254', 'FK-PF-Z06G-254'],
      lage: 'aktiv',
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
        matrisId: 'FK-P27-PF-Z06F-254',
      },
      matrisId: ['FK-P27-PF-Z06F-254', 'FK-P27-PF-Z06G-254'],
      lage: 'aktiv',
    },
  ],
  vidFel: { typ: 'ERC', kod: '42', beskrivning: 'ERC 42 med A904 254: Felaktigt Avräkningsmetod <värde>' },
  alias: ['err:V2-Z06-A904', 'err:C2-217-254-KOD'],
})
