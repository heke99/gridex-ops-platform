// E-FEL-MOTTAGARE-208 (ägarbeslut) för UTILTS: när NAD+MR är ett korrekt formaterat juridiskt id som
// inget bolag bakom ombudet har, svarar ombudet med negativt APERAK (BGM 313) på meddelandenivå med
// ERC 42 och A904 208, med vänd UNB. Meddelandet ligger kvar i teknisk förvaring utan affärseffekt.
// Läge logg: svaret planeras och sparas på tolkningsraden (lib/ediel/ack/ombudFelMottagare.ts) men skickas inte.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-208-FEL-MOTTAGARE',
  namn: 'Fel juridisk mottagare (NAD+MR) ger negativt APERAK 42/208 från ombudet',
  beskrivning: 'Ett UTILTS till fel mottagare besvaras med negativt APERAK även när kvittens inte begärts. Källan anger ingen kod; Gridex använder ERC 42 med A904 208 på meddelandenivå med BGM/1001=313, och kvittensen sänds från den adress och aktör som originalet var adresserat till.',
  gor: 'Planerar ett APERAK 313 med ERC 42/208 och vänd UNB när meddelandets enda NAD+MR inte tillhör något bolag hos ombudet; inget bolag väljs och ingen affärseffekt uppstår.',
  kategori: 'process',
  steg: 'kvittens',
  scope: {
    familj: ['UTILTS'],
    meddelanden: ['UTILTS'],
    roller: ['OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: { typ: 'faltkontroll', kontroll: 'krav' },
  perioder: [
    {
      giltigFran: null,
      giltigTill: null,
      params: { falt: '208', plats: 'NAD', saknas: 'fel' },
      sakerhet: 'HÄRLEDD',
      kalla: {
        dokument: 'P 27.A r1; APERAK 05.B.5; U 25.A-5; T 24.A r7; EDI-avtal 2016 och 2026',
        avsnitt: 'PRODAT 27.A rev 1 §3.2 s.90, §3.3 s.92–95, bilaga 4 s.122; PRODAT 26.A s.90; APERAK 05.B.5 §3.2 s.9; UTILTS 25-A-5 §5.2 s.106–107, bilaga 1 s.121–122; T 24.A rev 7 §5.2.2 s.27, §5.4.4 s.30; EDI-avtal 2016 och 2026 §4.3 s.5',
        citat: 'Fel mottagare (PRODAT: NAD+DO, fält 208; UTILTS: NAD+MR) med ett korrekt formaterat Ediel-id som tillhör en annan aktör: sänd negativt APERAK (applikationsfel) även när kvittens inte begärts, inom 30 minuter.',
        matrisId: 'P-35',
        matrisFalt: 'regel',
      },
      matrisId: ['P-35'],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'ERC', kod: '42', beskrivning: 'Negativt APERAK (BGM 313) från ombudet med ERC 42 och A904 208 på meddelandenivå.' },
  alias: ['err:E-FEL-MOTTAGARE-208-UTILTS'],
})
