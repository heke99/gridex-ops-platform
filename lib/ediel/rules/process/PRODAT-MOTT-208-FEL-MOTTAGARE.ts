// E-FEL-MOTTAGARE-208 (ägarbeslut): när NAD+DO (fält 208) är ett korrekt formaterat juridiskt id som
// inget bolag bakom ombudet har, svarar ombudet (originalets UNB-mottagare) med negativt APERAK 42/208
// med vänd UNB. Felet står i huvudet och gäller hela meddelandet: BGM 27 och ett enda ERC. Meddelandet ligger kvar i teknisk förvaring utan affärseffekt.
// Läge aktiv: databasen beslutar (ediel_decide_prodat_wrong_recipient_v1) och lib/ediel/ack/wrongRecipientAck.ts köar svaret.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'PRODAT-MOTT-208-FEL-MOTTAGARE',
  namn: 'Fel juridisk mottagare (NAD+DO) ger negativt APERAK 42/208 från ombudet',
  beskrivning: 'Om PRODAT-meddelandet skickas till fel mottagare ska ett negativt APERAK sändas även när kvittens inte begärts (P 27.A r1 s. 90; APERAK 05.B.5 s. 9). Koden är 42 (felaktigt innehåll i fältet) med A904 208 och ett enda ERC för hela meddelandet (P 27.A r1 s. 95–96, 100, 105). Källan har inget färdigt exempel på just detta svar; koden följer SV.11. Kvittensen sänds från den adress och aktör som originalet var adresserat till.',
  gor: 'Köar ett APERAK 42/208 med vänd UNB när meddelandets enda NAD+DO inte tillhör något bolag hos ombudet; inget bolag väljs och ingen affärseffekt uppstår.',
  kategori: 'process',
  steg: 'kvittens',
  scope: {
    familj: ['PRODAT'],
    meddelanden: ['PRODAT'],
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
        avsnitt: 'PRODAT 27.A rev 1 §3.2 s.90, §3.3 s.92–96, s.100, s.105, bilaga 4 s.122; PRODAT 26.A s.90; APERAK 05.B.5 §3.2 s.9; UTILTS 25-A-5 §5.2 s.106–107, bilaga 1 s.121–122; T 24.A rev 7 §5.2.2 s.27, §5.4.4 s.30; EDI-avtal 2016 och 2026 §4.3 s.5',
        citat: 'Fel mottagare (PRODAT: NAD+DO, fält 208; UTILTS: NAD+MR) med ett korrekt formaterat Ediel-id som tillhör en annan aktör: sänd negativt APERAK (applikationsfel) även när kvittens inte begärts, inom 30 minuter.',
        matrisId: 'P-35',
        matrisFalt: 'regel',
      },
      matrisId: ['P-35'],
      lage: 'aktiv',
    },
  ],
  vidFel: { typ: 'ERC', kod: '42', beskrivning: 'Negativt APERAK (BGM 27) från ombudet med ett ERC 42 och A904 208 för hela meddelandet.' },
  alias: ['err:E-FEL-MOTTAGARE-208'],
})
