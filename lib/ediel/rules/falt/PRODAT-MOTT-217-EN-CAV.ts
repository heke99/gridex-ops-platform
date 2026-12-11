// Läge logg: utfallet mäts och loggas men styr ingen kvittens förrän regeln jämförts och satts i läget aktiv.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'PRODAT-MOTT-217-EN-CAV',
  namn: 'PRODAT 217: ett värde per objekt (en CAV i en CCI)',
  beskrivning: 'Fält 217 anges med en CAV i en CCI per register. Två CAV eller motstridiga SG14 för fältet ger ERC 42 med A904 217 (P 26.A r4 §2.5 s. 40).',
  gor: 'Räknar CAV efter CCI+Z04 i första registret.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['PRODAT'],
    meddelanden: ['PRODAT Z04', 'PRODAT Z06', 'PRODAT Z10', 'PRODAT Z14'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: { typ: 'faltkontroll', kontroll: 'maxAntal' },
  perioder: [
    {
      giltigFran: null,
      giltigTill: '2027-03-31',
      params: { falt: '217', plats: 'CCI+Z04/CAV', max: 1 },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'P 26.A r4; P 27.A r1',
        avsnitt: 'P 26.A r4 s. 25; P 27.A r1 s. 25; P 26.A r4 s. 26; P 27.A r1 s. 26; P 26.A r4 s. 40; P 27.A r1 s. 40; P 26.A r4 s. 57; P 27.A r1 s. 56; P 26.A r4 s. 67; P 27.A r1 s. 66; P 26.A r4 s. 17; P 27.A r1 s. 17; P 26.A r4 s. 49; P 27.A r1 s. 48; P 26.A r4 s. 116; P 27.A r1 s. 116; P 26.A r4 s. 117; P 27.A r1 s. 117',
        citat: '17 O 1 D 5 O 1 D 1 D 18 D 10 D 4 RFF QTY CCI RFF NAD M 1 M 1 M 1 M 1 M 1 CAV R 1 Huvudet innehåller övergripande information. ◼ BGM – PRODAT-funktion, PRODAT identifikation ◼ DTM – meddelandedatum, tidzon ◼ FTX – fritext kopplat till huvudet ◼ SG4-NAD – uppgifter om avsändare och mottagare.',
        matrisId: 'Z03C-Z04C-G-GEM-SG8-SG14',
      },
      matrisId: ['Z03C-Z04C-G-GEM-SG8-SG14'],
      lage: 'logg',
    },
    {
      giltigFran: '2027-04-01',
      giltigTill: null,
      params: { falt: '217', plats: 'CCI+Z04/CAV', max: 1 },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'P 26.A r4; P 27.A r1',
        avsnitt: 'P 26.A r4 s. 25; P 27.A r1 s. 25; P 26.A r4 s. 26; P 27.A r1 s. 26; P 26.A r4 s. 40; P 27.A r1 s. 40; P 26.A r4 s. 57; P 27.A r1 s. 56; P 26.A r4 s. 67; P 27.A r1 s. 66; P 26.A r4 s. 17; P 27.A r1 s. 17; P 26.A r4 s. 49; P 27.A r1 s. 48; P 26.A r4 s. 116; P 27.A r1 s. 116; P 26.A r4 s. 117; P 27.A r1 s. 117',
        citat: '17 O 1 D 5 O 1 D 1 D 18 D 10 D 4 RFF QTY CCI RFF NAD M 1 M 1 M 1 M 1 M 1 CAV R 1 Huvudet innehåller övergripande information. ◼ BGM – PRODAT-funktion, PRODAT identifikation ◼ DTM – meddelandedatum, tidzon ◼ FTX – fritext kopplat till huvudet ◼ SG4-NAD – uppgifter om avsändare och mottagare.',
        matrisId: 'Z03C-Z04C-G-GEM-SG8-SG14',
      },
      matrisId: ['Z03C-Z04C-G-GEM-SG8-SG14'],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'ERC', kod: '42', beskrivning: 'ERC 42 med A904 217: Fältet anges mer än en gång' },
  alias: ['err:G2-SG14-KARDINALITET', 'err:V2-Z14-MOTT'],
})
