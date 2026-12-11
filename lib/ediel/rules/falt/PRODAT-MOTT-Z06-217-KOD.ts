// Läge aktiv: utfallet styr mottagningens APERAK.
// Z06F/G avvisades redan för ogiltig 217 men med A904 242 (V2-Z06-A904).
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'PRODAT-MOTT-Z06-217-KOD',
  namn: 'Z06F/G 217: mätmetod ur kodlistan med A904 217',
  beskrivning: 'Mätmetod (217) i mottaget Z06F eller Z06G ska vara Z01, Z02, Z03 eller Z04. Ett felaktigt värde ger ERC 42 med A904 217, inte 242. Mottagen Z02 avvisas inte.',
  gor: 'Prövar 217 i första registret; fel ger 42/217 för objektet.',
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
      params: { falt: '217', plats: 'CCI+Z04/CAV:0', tillatna: ['Z01', 'Z02', 'Z03', 'Z04'] },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'Uppgifter i PRODAT 26-A; P 26.A r4',
        avsnitt: 'Uppgifter i PRODAT 26-A, Uppgifter i PRODAT!rad 42; P 26.A r4 s. 19; P 26.A r4 s. 59; P 26.A r4 s. 20; P 26.A r4 s. 121–126; P 26.A r4 s. 93–96',
        citat: '217 | Measure method | Mätmetod | - | R | R | R | - | D | - | D | R | R | D | - | - | Anger om anläggningen har eller kommer få kvartsvis/timvis/månadsvis/årsvis mätning.',
        matrisId: 'FK-PF-Z06F-217',
      },
      matrisId: ['FK-PF-Z06F-217', 'FK-PF-Z06G-217', 'P26-R4-E2SE6A-Z06F-84fa2a1bd963'],
      lage: 'aktiv',
    },
    {
      giltigFran: '2027-04-01',
      giltigTill: null,
      params: { falt: '217', plats: 'CCI+Z04/CAV:0', tillatna: ['Z01', 'Z02', 'Z03', 'Z04'] },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'P 27.A r1',
        avsnitt: 'P 27.A r1 s. 19 (§2.2); P 27.A r1 s. 19; P 27.A r1 s. 20; P 27.A r1 s. 58; P 27.A r1 s. 121–126; P 27.A r1 s. 93–96',
        citat: '217 Measure method Mätmetod - R R R - D - D R R D - - kvartsvis/timvis/månadsvis/årsvis mätning. Z03: Anger antingen om elleverantören har avtal med elanvändaren om kvartsvis mätning (kod för kvart används), eller att elleverantören låter nätägaren avgöra mätmetoden. Z06: Obligatorisk i Z06F (transaktionstyp=E64). Frivillig i Z06E och Z06G. Anger om anläggningen har timvis mätning, eller kvartsvis',
        matrisId: 'FK-P27-PF-Z06F-217',
      },
      matrisId: ['FK-P27-PF-Z06F-217', 'FK-P27-PF-Z06G-217'],
      lage: 'aktiv',
    },
  ],
  vidFel: { typ: 'ERC', kod: '42', beskrivning: 'ERC 42 med A904 217: Felaktigt Mätmetod <värde>' },
  alias: ['err:V2-Z06-A904', 'err:C2-Z02-MOTTAG', 'err:C2-217-254-KOD'],
})
