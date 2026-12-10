// G2-E73-SVAR: ett svar på egen E73 (ERR, negativ APERAK eller E66) registreras med status:
// utan data eller med saknade delperioder larmar, och delperioderna efterfrågas igen.
// Läge logg: utfallet mäts (lib/ediel/sla/bevakning.ts).
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'E73-SVAR-DATA',
  namn: 'Svaret på egen E73 täcker hela den begärda perioden',
  beskrivning: 'Ett svar på ett UTILTS-Request ska skickas oavsett om exakt samma information redan har sänts; APERAK och UTILTS-ERR skickas som för andra UTILTS-meddelanden (U 25.A-5 §3.3 s. 28). Gridex registrerar svaret och larmar när data saknas.',
  gor: 'Jämför svarets täckning med den begärda perioden och mäter besvarad utan data eller delvis besvarad.',
  kategori: 'process',
  steg: 'bevakning',
  scope: {
    familj: ['UTILTS'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    meddelanden: ['E73'],
    riktning: 'tar_emot',
  },
  utvardering: { typ: 'faltkontroll', kontroll: 'krav' },
  perioder: [
    {
      giltigFran: null,
      giltigTill: null,
      params: { falt: '245', plats: 'DTM+324', saknas: 'fel' },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25.A-5, 28 (§3.3)',
        citat: 'Ett svar på ett UTILTS-Request ska skickas oavsett om exakt samma information redan har sänts till motparten. APERAK och UTILTS-ERR skickas på samma sätt som för andra UTILTS-meddelanden.',
        matrisId: 'V43-REQ-R10',
      },
      matrisId: ['V43-REQ-R10', 'U-06-S3'],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'IGNORE', beskrivning: 'Begäran registreras som besvarad utan (alla) data, larm går och delperioderna efterfrågas igen.' },
  alias: ['err:G2-E73-SVAR'],
})
