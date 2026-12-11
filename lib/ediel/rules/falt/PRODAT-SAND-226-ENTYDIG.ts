// G2-SANDKONTROLL: sändkontrollen för egen Z08H och Z09B kräver en entydig ärendereferens
// (226, RFF+LI) per objekt. Renderarna skriver aldrig en upprepad RFF+LI; skyddet mäts i
// läget logg innan det blir en spärr före kön.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'PRODAT-SAND-226-ENTYDIG',
  namn: 'Egen Z08H och Z09B har en entydig ärendereferens (226)',
  beskrivning: 'Ärendereferensen (226) är en unik referens mellan ärenden och förekommer en gång per objekt i egen Z08H och Z09B (P 26.A r4 §2.6, s. 23, 121–126).',
  gor: 'Räknar RFF+LI i varje objekt i byggd Z08H och Z09B och jämför med 1.',
  kategori: 'falt',
  steg: 'sandning',
  scope: {
    familj: ['PRODAT'],
    meddelanden: ['PRODAT Z08', 'PRODAT Z09'],
    varianter: ['Z08H', 'Z09B'],
    roller: ['DDQ', 'OMBUD'],
    riktning: 'skickar',
  },
  utvardering: { typ: 'faltkontroll', kontroll: 'maxAntal' },
  perioder: [
    {
      giltigFran: '2026-04-01',
      giltigTill: '2027-03-31',
      params: { falt: '226', plats: 'RFF+LI', max: 1 },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'Uppgifter i PRODAT 26-A; P 26.A r4',
        avsnitt: 'Uppgifter i PRODAT 26-A, Uppgifter i PRODAT!rad 101; P 26.A r4 s. 23; P 26.A r4 s. 121–126; P 26.A r4 s. 93–96',
        citat: 'Unik referens mellan ärenden, t ex Z03 - Z04.',
        matrisId: 'FK-PF-Z08H-226',
      },
      matrisId: ['FK-PF-Z08H-226', 'FK-PF-Z09B-226'],
      lage: 'logg',
    },
    {
      giltigFran: '2027-04-01',
      giltigTill: null,
      params: { falt: '226', plats: 'RFF+LI', max: 1 },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'P 27.A r1',
        avsnitt: 'P 27.A r1 s. 23 (§2.2); P 27.A r1 s. 23; P 27.A r1 s. 80; P 27.A r1 s. 121–126; P 27.A r1 s. 93–96',
        citat: 'Unik referens mellan ärenden, t ex Z03 - Z04.',
        matrisId: 'FK-P27-PF-Z08H-226',
      },
      matrisId: ['FK-P27-PF-Z08H-226', 'FK-P27-PF-Z09B-226'],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'IGNORE', beskrivning: 'Ingen kvittenskod: meddelandet stoppas före kön när regeln blir aktiv.' },
  alias: ['err:G2-SANDKONTROLL'],
})
