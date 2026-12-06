import { type Seg, tag, q, S } from './wire'
export type Op = { kind: 'del' | 'add' | 'bad'; apply: (segs: Seg[]) => Seg[] | null }
const linIdx = (s: Seg[]) => s.findIndex(x => tag(x) === 'LIN')
const objEnd = (s: Seg[]) => { const i = s.findIndex((x, k) => k > linIdx(s) && ['LIN','UNT'].includes(tag(x))); return i }
const firstIn = (s: Seg[], pred: (x: Seg) => boolean) => { const a = linIdx(s), b = objEnd(s); for (let i = a + 1; i < b; i++) if (pred(s[i])) return i; return -1 }
const lastIn = (s: Seg[], pred: (x: Seg) => boolean) => { const a = linIdx(s), b = objEnd(s); let r = -1; for (let i = a; i < b; i++) if (pred(s[i])) r = i; return r }
const ins = (s: Seg[], at: number, ...n: Seg[]) => { const c = [...s]; c.splice(at, 0, ...n); return c }
const isCci = (qq: string) => (x: Seg) => tag(x) === 'CCI' && x[2]?.[0] === qq
function cavVal(pos: number, v: string) { const a = Array(Math.max(pos + 1, 1)).fill(''); a[pos] = v; return a }
function cci(qq: string, pos: number, good: string, bad?: string) {
  const ops: Record<string, Op> = {
    del: { kind: 'del', apply: s => { const i = s.findIndex(isCci(qq)); if (i < 0) return null; const c = [...s]; c.splice(i, tag(c[i + 1]) === 'CAV' ? 2 : 1); return c } },
    add: { kind: 'add', apply: s => { if (s.some(isCci(qq))) return null; let at = firstIn(s, x => ['RFF','NAD'].includes(tag(x))); if (at < 0) at = objEnd(s); return ins(s, at, S('CCI', '', qq), S('CAV', cavVal(pos, good))) } },
  }
  if (bad) ops.bad = { kind: 'bad', apply: s => { const i = s.findIndex(isCci(qq)); if (i < 0 || tag(s[i + 1]) !== 'CAV') return null; const c = [...s]; c[i + 1] = S('CAV', cavVal(pos, bad)); return c } }
  return ops
}
const isDtm = (qq: string) => (x: Seg) => tag(x) === 'DTM' && q(x) === qq
function dtm(qq: string, value: string, fmt: string, header = false, bad?: string) {
  const ops: Record<string, Op> = {
    del: { kind: 'del', apply: s => { const i = s.findIndex(isDtm(qq)); if (i < 0) return null; const c = [...s]; c.splice(i, 1); return c } },
    add: { kind: 'add', apply: s => { if (s.some(isDtm(qq))) return null; if (header) return null; let at = lastIn(s, x => ['LIN','DTM'].includes(tag(x))); return ins(s, at + 1, S('DTM', [qq, value, fmt])) } },
  }
  if (bad) ops.bad = { kind: 'bad', apply: s => { const i = s.findIndex(isDtm(qq)); if (i < 0) return null; const c = [...s]; c[i] = S('DTM', [qq, bad, fmt]); return c } }
  return ops
}
const isRff = (qq: string) => (x: Seg) => tag(x) === 'RFF' && q(x) === qq
function rff(qq: string, value = 'EXTRA1', sender = false) {
  return {
    del: { kind: 'del', apply: (s: Seg[]) => { const i = s.findIndex(isRff(qq)); if (i < 0) return null; const c = [...s]; c.splice(i, 1); return c } },
    add: { kind: 'add', apply: (s: Seg[]) => { if (s.some(isRff(qq))) return null
      if (sender) { const i = s.findIndex(x => tag(x) === 'NAD' && q(x) === 'FR'); return ins(s, i + 1, S('RFF', [qq, value])) }
      let at = firstIn(s, x => tag(x) === 'NAD'); if (at < 0) at = objEnd(s); return ins(s, at, S('RFF', [qq, value])) } },
  } as Record<string, Op>
}
const isNad = (r: string) => (x: Seg) => tag(x) === 'NAD' && q(x) === r
const NADFULL: Record<string, Seg> = {
  UD: S('NAD','UD',['001','','89'],'','Synthetic','Street','City','','12345','SE'),
  IT: S('NAD','IT',['735123456789012345','','9'],'','','Street','City','','12345','SE'),
  IV: S('NAD','IV',['002','','89'],'','Payer','Paystreet','Paycity','','54321','SE'),
  Z02: S('NAD','Z02',['54321','160','SVK'],'','','','','','','SE'),
}
function group(r: string) {
  return {
    del: { kind: 'del', apply: (s: Seg[]) => { const i = s.findIndex(isNad(r)); if (i < 0) return null; const c = [...s]; c.splice(i, 1); return c } },
    add: { kind: 'add', apply: (s: Seg[]) => { if (s.some(isNad(r))) return null; return ins(s, objEnd(s), NADFULL[r]) } },
  } as Record<string, Op>
}
function nadEl(r: string, el: number, value: string | string[], bad?: string[] | string) {
  const set = (s: Seg[], v: string | string[]) => { const i = s.findIndex(isNad(r)); if (i < 0) return null; const c = [...s]; const n = c[i].map(e => [...e]); while (n.length <= el) n.push(['']); n[el] = Array.isArray(v) ? v : [v]; c[i] = n; return c }
  const ops: Record<string, Op> = {
    del: { kind: 'del', apply: s => { const i = s.findIndex(isNad(r)); if (i < 0) return null; if (!(s[i][el] ?? []).some(Boolean)) return null; return set(s, el === 2 ? ['', '', ''] : '') } },
    add: { kind: 'add', apply: s => { const i = s.findIndex(isNad(r)); if (i < 0) { return ins(s, objEnd(s), NADFULL[r]) } if ((s[i][el] ?? []).some(Boolean)) return null; return set(s, value) } },
  }
  if (bad) ops.bad = { kind: 'bad', apply: s => set(s, bad) }
  return ops
}
function header(fn: (s: Seg[]) => Seg[] | null, badfn?: (s: Seg[]) => Seg[] | null) { const o: Record<string, Op> = { del: { kind: 'del', apply: fn } }; if (badfn) o.bad = { kind: 'bad', apply: badfn }; return o }
const bgm = (el: number, v: string) => (s: Seg[]) => { const i = s.findIndex(x => tag(x) === 'BGM'); const c = [...s]; const n = c[i].map(e => [...e]); while (n.length <= el) n.push(['']); n[el] = [v]; c[i] = n; return c }
export const FIELDS: Record<string, Record<string, Op>> = {
  '203': header(bgm(2, '')), '204': header(bgm(3, ''), bgm(3, '7')), '313': header(bgm(4, ''), bgm(4, 'XX')),
  '205': header(s => s.filter(x => !isDtm('137')(x))), '206': header(s => s.filter(x => !isDtm('ZZZ')(x)), s => s.map(x => isDtm('ZZZ')(x) ? S('DTM', ['ZZZ', '2', '805']) : x)),
  '207': header(s => s.filter(x => !isNad('FR')(x))), '208': header(s => s.filter(x => !isNad('DO')(x))),
  '312': header(s => s.map(x => tag(x) === 'UNH' ? S('UNH', x[1], ['PRODAT', 'D', '97A', 'UN', '']) : x), s => s.map(x => tag(x) === 'UNH' ? S('UNH', x[1], ['PRODAT', 'D', '97A', 'UN', 'E2SE9Z']) : x)),
  '311': header(s => s.map(x => tag(x) === 'UNB' ? [...x.slice(0, 7)] : x), s => s.map(x => tag(x) === 'UNB' ? [...x.slice(0, 7), ['99-XXX-PRODAT'], ...x.slice(8)] : x)),
  '209': { del: { kind: 'del', apply: s => { const i = linIdx(s); const c = [...s]; const n = c[i].map(e => [...e]); if (!n[3]) return null; n[3] = ['', '', '', n[3][3] ?? '']; c[i] = n; return c } } },
  '210': dtm('92', '202610010000', '203', false, '202613010000'), '211': dtm('93', '202610010000', '203', false, '202613010000'),
  '302': dtm('90', '202610010000', '203', false, '202613010000'), '321': dtm('91', '202611010000', '203', false, '202613010000'),
  '216': dtm('157', '202610010000', '203', false, '202613010000'), '212': dtm('51', '202610010000', '203', false, '202613010000'),
  '249': dtm('329', '19800101', '102', false, '19801301'), '508': dtm('354', '15', '806', false, '0'),
  '326': dtm('693', '202609171200', '203', false, '202613010000'), '327': dtm('164', '202610010000', '203', false, '202613010000'),
  '213': { del: { kind: 'del', apply: s => { const i = s.findIndex(x => tag(x) === 'QTY'); if (i < 0) return null; const c = [...s]; c.splice(i, 1); return c } },
           add: { kind: 'add', apply: s => { if (s.some(x => tag(x) === 'QTY')) return null; const at = lastIn(s, x => ['LIN','DTM'].includes(tag(x))); return ins(s, at + 1, S('QTY', ['31', '1000', 'KWH'])) } },
           bad: { kind: 'bad', apply: s => s.some(x => tag(x) === 'QTY') ? s.map(x => tag(x) === 'QTY' ? S('QTY', ['31', '-5', 'KWH']) : x) : null } },
  '214': cci('Z02', 3, '1'), '215': cci('Z03', 3, '1'), '217': cci('Z04', 0, 'Z04', 'Z99'), '218': cci('Z05', 3, '6'), '219': cci('Z06', 3, '6'),
  '306': cci('Z07', 0, 'Z11', 'Z99'), '307': cci('Z08', 0, 'X1'), '220': cci('Z09', 0, 'P', 'Q'), '222': cci('Z12', 3, 'M', 'X'),
  '259': cci('Z16', 3, '101', 'ZZZZ'), '254': cci('Z15', 0, 'Z32', 'Z99'), '242': cci('Z14', 3, 'L639Q', 'XXXX'), '506': cci('Z14', 4, '8716867000030', '999'),
  '310': cci('Z17', 0, 'Z41', 'Z99'), '513': cci('Z22', 0, 'E19', 'E99'), '322': cci('Z23', 0, 'A74', 'A99'), '323': cci('Z24', 0, 'B72', 'B99'), '324': cci('Z25', 0, 'B79', 'B99'),
  '224': rff('MG'), '225': rff('Z02'), '308': rff('VC'), '260': rff('Z05', 'NET'), '320': rff('Z08'), '240': rff('Z06'), '319': rff('Z07', '735123456789012345'),
  '261': rff('ANJ'), '226': rff('LI'), '325': rff('Z09'), '315': rff('XA', '5560000000', true),
  'END_USER_GROUP': group('UD'), 'INSTALLATION_GROUP': group('IT'), 'INVOICEE_GROUP': group('IV'),
  '227': nadEl('UD', 2, ['001', '', '89'], ['001', 'XX', '89']), '228': nadEl('UD', 4, 'Name'), '229': nadEl('UD', 5, 'Street'), '231': nadEl('UD', 8, '12345'), '232': nadEl('UD', 6, 'City'), '316': nadEl('UD', 9, 'SE', 'S1'),
  '233': nadEl('IT', 2, ['735123456789012345', '', '9'], ['735123456789012345', '', '7']), '234': nadEl('IT', 5, 'Street'), '235': nadEl('IT', 8, '12345'), '236': nadEl('IT', 6, 'City'), '237': nadEl('IT', 9, 'SE', 'S1'),
  '250': nadEl('IV', 2, ['002', '', '89']), '251': nadEl('IV', 4, 'Payer'), '252': nadEl('IV', 5, 'Paystreet'), '253': nadEl('IV', 8, '54321'), '317': nadEl('IV', 6, 'Paycity'), '318': nadEl('IV', 9, 'SE', 'S1'),
  '262': nadEl('Z02', 2, ['54321', '160', 'SVK'], ['54321', '161', 'SVK']),
}
