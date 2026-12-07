// Exempelregel för registret. Inte inkopplad i produktionskod (läge: logg).
import { defineRule, type Period, type Tidpunkt } from '../defineRule'
import { beraknaFrist, fristUtfall, type FristDetalj } from '../fristberakning'

export type AckFristParams = { langd: number; enhet: 'minuter' }

export type AckFristFakta = {
  /** När kvittensen skickades, om den har skickats. */
  kvitteradAt?: Tidpunkt | null
  /** Tidpunkt för kontrollen; används bara när kvittens saknas. */
  kontrolleradAt?: Tidpunkt | null
}

const perioder: readonly Period<AckFristParams>[] = [
  {
    giltigFran: null,
    giltigTill: null,
    params: { langd: 30, enhet: 'minuter' },
    sakerhet: 'KÄLLA',
    kalla: {
      dokument: 'EIFS 2025:1; T 24.A r7; Elmarknadshandboken',
      avsnitt: 'EIFS 2025:1 s. 2; T 24.A r7 s. 11; Elmarknadshandboken s. 197; T 24.A r7 s. 12; Elmarknadshandboken s. 190',
      citat:
        'Mottagaren av Ediel-meddelanden ska kvittera mottagna meddelanden inom 30 minuter efter att rapporter och underrättelser har kommit mottagaren tillhanda.',
      matrisId: 'EIFS-D-01-04-002',
    },
    matrisId: ['EIFS-D-01-04-002'],
    lage: 'logg',
  },
]

export default defineRule<'ACK-FRIST-30MIN', AckFristParams, AckFristFakta, FristDetalj>({
  id: 'ACK-FRIST-30MIN',
  namn: 'Kvittensfrist 30 minuter',
  beskrivning:
    'Mottagaren av Ediel-meddelanden ska kvittera mottagna meddelanden inom 30 minuter efter att de har kommit mottagaren tillhanda. Fristen räknas från den tidpunkten.',
  gor: 'Räknar fram kvittensfristen från tidpunkten då meddelandet kom tillhanda och avgör om kvittensen skickades i tid, saknas efter fristen eller fortfarande kan skickas.',
  kategori: 'kvittens',
  steg: 'kvittens',
  scope: {
    familj: ['CONTRL', 'APERAK', 'UTILTS_ERR'],
    meddelanden: ['CONTRL', 'APERAK', 'UTILTS ERR'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'bada',
  },
  helgflytt: 'ingen',
  perioder,
  vidFel: {
    typ: 'IGNORE',
    beskrivning: 'Ingen kvittenskod skickas för en överskriden frist; avvikelsen loggas för uppföljning.',
  },
  evaluate(fakta, params, at) {
    const fristTill = beraknaFrist(at, params.langd, params.enhet, 'ingen')
    return fristUtfall(fristTill, fakta.kvitteradAt, fakta.kontrolleradAt)
  },
})
