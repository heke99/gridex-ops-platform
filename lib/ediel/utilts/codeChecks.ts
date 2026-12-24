// r4456: F07, F19
import { segmentComposite, segmentUntrimmedRaw, type EdifactTokenizedSegment as Segment } from '@/lib/ediel/core/edifactTokenizer'
import { resolveEdielGuideAcceptance } from '@/lib/ediel/rulebook/guideRegistry'
import { canonicalUtiltsDecimal } from './exactDecimal'
import { UTILTS_HEADER_IDENTITY_GUIDE_CONSTRAINTS as identity, validUtiltsEdielIdentity, validUtiltsGs1Identity } from './headerIdentityGuide'
import type { utiltsReasonChecks } from './reasonChecks'

export type UtiltsCodeFinding = {
  rule: 'F07' | 'F19'
  field: string
  transactionIndex: number | null
  transactionId: string | null
  segmentIndex: number
  problem: 'code' | 'missing' | 'format' | 'list' | 'agency' | 'checksum'
}
type Input = Omit<Parameters<typeof utiltsReasonChecks>[0], 'receiverRole'> & {
  header: readonly Segment[]
  referenceDate?: string | null
}

const f07 = new Set(['208','513','521','525','526','527','529'])
const documents = new Set(['E30','E31','E66','E72','E73','E74','S01','S02','S03','S04','S05','S06','S07'])
const parties = new Map([['DDK','262'],['DDQ','510'],['BY','524'],['SE','525'],['EZ','526']])
const areas = new Map([['239','260a'],['232','260b'],['233','260c']])
const quantities = new Map([['135','515'],['136','516'],['220','517'],['42','521']])

function gs1(value: string) {
  return /^\d{2,}$/.test(value) && [...value].reverse().reduce((n,c,i) => n + Number(c) * (i % 2 ? 3 : 1), 0) % 10 === 0
}

function acceptedVersions(referenceDate: string | null | undefined) {
  if (!referenceDate) return null
  try {
    return resolveEdielGuideAcceptance({ family: 'UTILTS', referenceDate }).acceptedInbound.map(g => g.associationAssignedCode)
  } catch {
    // An unresolved edition cannot prove an invalid code.
    return null
  }
}

/** Check supplied fields only. Presence, role, master data and response
 * selection remain with their respective owners. Never log the wire value. */
export function utiltsCodeChecks({ header, transactions, una, messageCode, referenceDate }: Input): UtiltsCodeFinding[] {
  const findings: UtiltsCodeFinding[] = []
  function read(s: Segment, element: number) {
    return segmentComposite({ ...s, raw: segmentUntrimmedRaw(s) }, element, una)
  }
  function scan(segments: readonly Segment[], transactionIndex: number | null, transactionId: string | null) {
    let observation = false
    let direct = false
    for (const [index, s] of segments.entries()) {
      if (s.tag === 'SEQ') observation = direct = true
      else if (s.tag !== 'RFF' && s.tag !== 'DTM') direct = false
      if (!['UNH','BGM','NAD','LOC','PIA','QTY','RFF','CCI'].includes(s.tag)) continue
      const report = (field: string, problem: UtiltsCodeFinding['problem'], segmentIndex = s.index) => {
        findings.push({ rule: f07.has(field) ? 'F07' : 'F19', field, problem, segmentIndex, transactionId, transactionIndex })
      }
      const [code, value = '', agency] = read(s, 1)
      const [id, list, issuer] = read(s, 2)
      const authority = (field: string, owner: string, source: string, local: boolean) => {
        if (source !== '260') report(field, 'agency')
        if (local && owner !== 'SVK') report(field, 'list')
      }
      if (transactionIndex === null) {
        if (s.tag === 'UNH') {
          const versions = acceptedVersions(referenceDate)
          if (versions && !versions.includes(read(s, 2)[4])) report('312','code')
        } else if (s.tag === 'BGM') {
          if (!documents.has(code) && code !== 'ERR') report('202','code')
          authority('202',value,agency,/^S0[1-7]$/.test(code))
        } else if (s.tag === 'NAD') {
          if (identity.legalRoles.includes(code)) {
            const field = code === 'MR' ? '208' : '207'
            if (!identity.legalAgencies.includes(issuer)) report(field,'agency')
            if (issuer === '260' && list !== 'SVK') report(field,'list')
            if (list === 'SVK' && !validUtiltsEdielIdentity(id)) report(field,'format')
            if (identity.gs1Agencies.includes(issuer) && !validUtiltsGs1Identity(id)) report(field,'checksum')
          } else if (!identity.ancillaryRoles.includes(code)) report('509','code')
        }
        continue
      }
      if (!observation && s.tag === 'NAD') {
        const field = parties.get(code)
        if (!field) report('NAD/3035','code')
        else {
          authority(field,list,issuer,true)
          if (!validUtiltsEdielIdentity(id)) report(field,'format')
        }
      } else if (!observation && s.tag === 'LOC') {
        const area = areas.get(code)
        if (area) {
          authority(area,list,issuer,true)
          if (id.length !== 3 || !id.trim()) report(area,'format')
        } else if (code === '172' || code === '175') {
          const field = code === '172' ? '209' : '533'
          if (!['9','89'].includes(issuer)) report(field,'agency')
          if (!id.trim()) report(field,'missing')
          else if (issuer === '9' && (id.length !== 18 || !gs1(id))) report(field,'checksum')
        }
      } else if (!observation && s.tag === 'PIA') {
        if (code !== '1') report('511','code')
        for (let i = 2; i < Math.min(7,s.elements.length); i++) {
          const [item, type, owner, source] = read(s,i)
          const field = '511' + 'abcde'[i-2]
          if (!item.trim()) report(field,'missing')
          if (!item && !type && !owner && !source) continue
          if (type !== ['PC','PT','OT','LOD','BAP'][i-2]) report(field,'code')
          authority(field,owner,source,true)
        }
      } else if (s.tag === 'RFF') {
        if (direct && code === 'AES' && !value.trim()) report('527','missing')
        if (direct && code === 'SE' && !gs1(value)) report('224','checksum')
        if (!observation && code === 'TN') {
          if (messageCode === 'ERR' && !value.trim()) report('529','missing')
        } else if (!observation && ['ERR','E72','E73','E74','S06'].includes(messageCode)) {
          if (!documents.has(code)) report('503','code')
          if (messageCode === 'ERR' && !value.trim()) report('504','missing')
        }
      } else if (observation && s.tag === 'QTY') {
        const field = quantities.get(code)
        if (!field && code !== '194' && code !== '195') report('QTY/6063','code')
        if (value !== 'NULL') {
          try { canonicalUtiltsDecimal(value,una.decimalMark) } catch { report(field ?? 'QTY/6060','format') }
        }
      } else if (s.tag === 'CCI') {
        const [type,owner,source] = read(s,3)
        const field = type === 'Z01' ? observation ? '507b' : '507a'
          : observation ? type === 'E07' ? '259' : null
          : type === 'E02' ? '254' : type === 'E12' ? '513' : null
        if (!field) continue
        authority(field,owner,source,type === 'Z01')
        const child = segments[index+1]
        if (child?.tag !== 'CAV') continue
        const [item,,origin,count] = read(child,1)
        if (type === 'Z01') {
          if (!/^\d+$/.test(count ?? '')) report(field,'format',child.index)
        } else {
          const allowed = type === 'E02' ? ['E01','E02'] : type === 'E12' ? ['E17','E18','E19','E20'] : ['E12']
          if (!allowed.includes(item)) report(field,'code',child.index)
          if (origin !== '260') report(field,'agency',child.index)
        }
      }
    }
  }
  scan(header,null,null)
  transactions.forEach((tx,i) => scan(tx.segment,i,tx.transaktion))
  return findings
}
