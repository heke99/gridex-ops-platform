// Läge logg: utfallet mäts och loggas men styr ingen kvittens förrän regeln jämförts och satts i läget aktiv.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'PRODAT-MOTT-Z10-224-225',
  namn: 'Z10 224: nytt mätarnummer får inte vara lika med gammalt (225)',
  beskrivning: 'I Z10 får fält 224 (mätarnummer) inte ha samma värde som fält 225 (gammalt mätarnummer) (Bilaga 4 s. 125). Fel innehåll ger ERC 42 med A904 224.',
  gor: 'Jämför RFF+MG med RFF+Z02 i samma objekt.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['PRODAT'],
    meddelanden: ['PRODAT Z10'],
    varianter: ['Z10M'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: { typ: 'faltkontroll', kontroll: 'skildFran' },
  perioder: [
    {
      giltigFran: '2026-04-01',
      giltigTill: '2027-03-31',
      params: { falt: '224', plats: 'RFF+MG', annatFalt: '225', annanPlats: 'RFF+Z02' },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'Uppgifter i PRODAT 26-A; P 26.A r4',
        avsnitt: 'Uppgifter i PRODAT 26-A, Uppgifter i PRODAT!rad 86; P 26.A r4 s. 22; P 26.A r4 s. 125; P 26.A r4 s. 78; P 26.A r4 s. 121–126; P 26.A r4 s. 93–96',
        citat: 'Mätarnummer Ej blankt Z10: fält 224 får ej ha samma värde som fält 225 225 Old Meter no.',
        matrisId: 'FK-PF-Z10M-224',
      },
      matrisId: ['FK-PF-Z10M-224', 'P26-R4-10-SAME-METERS', 'P-K-125-1-05'],
      lage: 'logg',
    },
    {
      giltigFran: '2027-04-01',
      giltigTill: null,
      params: { falt: '224', plats: 'RFF+MG', annatFalt: '225', annanPlats: 'RFF+Z02' },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'P 27.A r1',
        avsnitt: 'P 27.A r1 s. 22 (§2.2); P 27.A r1 s. 22; P 27.A r1 s. 78; P 27.A r1 s. 121–126; P 27.A r1 s. 93–96',
        citat: '224 Meter no. Mätarnummer - - - R O O O - R - - - - Mätarnummer.',
        matrisId: 'FK-P27-PF-Z10M-224',
      },
      matrisId: ['FK-P27-PF-Z10M-224', 'P26-R4-10-SAME-METERS', 'P-K-125-1-05'],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'ERC', kod: '42', beskrivning: 'ERC 42 med A904 224: Felaktigt Mätarnummer <värde>' },
  alias: ['err:E-Z10-224-225', 'err:C2-Z10M'],
})
