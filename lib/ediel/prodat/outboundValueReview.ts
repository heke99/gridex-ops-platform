import { outgoingCorrection, standardMidnightFields } from './render/outboundCorrection'
import { prodatDateField } from './prodatDateFields'
import { isProdatCalendarMinute } from './render/dates'
import { segmentComposite, tokenizeEdifact, type EdifactTokenizedSegment } from '@/lib/ediel/core/edifactTokenizer'
import { currentStockholmCalendarDate, strictIsoDate } from '@/lib/time/stockholm'
import { prodatRegisterReadingMarket } from './prodatRegisterReadings'

type Finding = { field:string, line:number, code:string, severity:'warning'|'error', description:string }

// NY.23–24, SV.01, R5.24. Never put wire values or customer identifiers in the work list.
export function reviewProdatValues(raw:string, direction:'inbound'|'outbound', today?:string):Finding[] {
  const {segments,una} = tokenizeEdifact(raw)
  const results:Finding[] = []
  const parts = (s:EdifactTokenizedSegment,n:number) => segmentComposite(s,n,una)
  let family = '', code = '', line = 0
  let market:ReturnType<typeof prodatRegisterReadingMarket> = null
  let envelope:EdifactTokenizedSegment|undefined
  let object:EdifactTokenizedSegment[] = []
  function flag(field:string, description:string, proven=true) {
    results.push({field,line,code:'PRODAT_VALUE_'+field,description,
      severity:direction==='outbound' && proven ? 'error' : 'warning'})
  }
  function evaluate() {
    if (!object.length || family!=='PRODAT') return
    const id = parts(object[0],3)[0]
    const methods:string[] = [], reasons:string[] = []
    const dates:Record<string,string[]> = {'302':[],'321':[]}
    let characteristic = ''
    for (const token of object) {
      if (token.tag==='CCI') characteristic = parts(token,2)[0]
      else if (token.tag==='CAV') {
        const value = parts(token,1)
        if (characteristic==='Z04') methods.push(value[0] ?? '')
        if (characteristic==='Z13') reasons.push(value[0] ?? '')
        if (direction==='outbound' && ['Z02','Z05'].includes(characteristic)) {
          const number = value[3] ?? ''
          if (!/^\d+(?:[.,]\d+)?$/.test(number) || !/[1-9]/.test(number))
            flag(characteristic==='Z02'?'214':'218','Ange ett numeriskt värde större än noll.')
        }
      } else characteristic = ''
      if (direction==='inbound') continue
      if (token.tag==='NAD' && parts(token,1)[0]==='IT') {
        const site = parts(token,2)[0]
        if (!id || !site) flag('233','Kontrollera att både anläggningen och radens id är angivna.',false)
        else if (site!==id) flag('233','Ange samma anläggning som i fält 209 på denna rad.')
      }
      if (code==='Z13' && token.tag==='DTM') {
        const [q,value,format] = parts(token,1)
        if (q==='90'||q==='91') dates[q==='90'?'302':'321'].push(format==='203'?value:'')
      }
    }
    const reason = reasons.length===1 ? reasons[0] : null
    for (const value of methods) {
      if (market==='gas') continue
      if (direction==='inbound') {
        if (market==='electricity' && value==='Z02') flag('217','Kontrollera den äldre mätmetoden med nätföretaget.')
        continue
      }
      if (!market) { flag('217','Kontrollera marknaden innan mätmetoden bedöms.',false); continue }
      if (!['Z01','Z03','Z04'].includes(value)) flag('217','Välj en mätmetod som gäller för el.')
      else if (code==='Z13' && reason==='S19' && value!=='Z04') flag('217','Ange Z04 för energidelning.')
      else if ((code==='Z03'||code==='Z13') && value==='Z01') flag('217','Kontrollera om mätmetoden ska vara Z03 eller Z04.')
      else if (code==='Z09') {
        if (reason==='E64' && value!=='Z04') flag('217','Ange Z04 för Z09F.')
        else if (reason==='E32' && value!=='Z03') flag('217','Ange Z03 för Z09G.')
        else if (!['E64','E32'].includes(reason ?? '')) flag('217','Stäm av mätmetoden mot undertypen för Z09.',false)
      }
    }
    if (reason!=='S18' || code!=='Z13' || direction!=='outbound') return
    const day = today ?? currentStockholmCalendarDate()
    const parsed:Record<string,string> = {}
    for (const [field,values] of Object.entries(dates)) {
      const value = values[0]
      if (values.length!==1 || !/^\d{8}([01]\d|2[0-3])[0-5]\d$/.test(value)) {
        flag(field,'Kontrollera datum, tid och antal förekomster i historikbegäran.',false)
        continue
      }
      try {
        const date = strictIsoDate(value.slice(0,4)+'-'+value.slice(4,6)+'-'+value.slice(6,8))
        if (date>day) flag(field,'Välj ett historikdatum som inte ligger efter dagens datum i Sverige.')
        parsed[field]=value
      } catch { flag(field,'Kontrollera datumet i historikbegäran.',false) }
    }
    if (parsed['302'] && parsed['321'] && parsed['302']>parsed['321']) flag('321','Slutet får inte ligga före rapportstarten.')
  }
  for (const token of segments) {
    if (['UNB','UNH','UNT','UNZ','LIN'].includes(token.tag)) { evaluate(); object=[] }
    if (token.tag==='UNB') envelope=token
    if (token.tag==='UNZ') envelope=undefined
    if (token.tag==='UNH') {
      family=parts(token,2)[0]
      code=''
      market=envelope?prodatRegisterReadingMarket([envelope,token],una):null
    } else if (token.tag==='UNT' || token.tag==='UNZ') family=''
    else if (token.tag==='BGM') code=parts(token,1)[0]
    if (family==='PRODAT' && direction==='outbound') {
      if (token.tag==='NAD') {
        const party=parts(token,1)[0]
        const country=parts(token,9)
        if ((party==='FR'||party==='DO') && (country.length!==1 || country[0]!=='SE')) {
          const field=party==='FR'?'207':'208'
          flag(field,outgoingCorrection(field).description)
        }
      } else if (token.tag==='DTM') {
        const [qualifier,value,format]=parts(token,1)
        const field=standardMidnightFields.find(id=>prodatDateField(id)?.dateQualifier===qualifier)
        if (field && (format!=='203' || !value || !isProdatCalendarMinute(value) || !value.endsWith('0000'))) {
          flag(field,outgoingCorrection(field).description)
        }
      }
    }
    if (family==='PRODAT' && token.tag==='LIN') line++
    if (family==='PRODAT' && (object.length || token.tag==='LIN')) object.push(token)
  }
  evaluate()
  return results
}
