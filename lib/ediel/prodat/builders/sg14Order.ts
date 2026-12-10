// SG14 (CCI/CAV) i egen PRODAT skrivs i stigande kodordning: Z02-Z09, sedan
// Z12-Z17 och därefter högre koder (EGNA_BESLUT 1, G2-E1-SG14-ORDNING).
// Sorteringen är stabil: en CCI följs alltid av sin CAV, och segment som inte
// hör till ett CCI-par behåller sin ordning efter paren.

function qualifierRank(cci: string): number {
  const match = /^CCI\+\+Z(\d+)(?:[+:'].*)?$/.exec(cci)
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER
}

export function orderSg14Pairs(segments: readonly string[]): string[] {
  const pairs: { rank: number; index: number; group: string[] }[] = []
  const rest: string[] = []
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index]
    if (segment.startsWith('CCI+')) {
      const group = [segment]
      const next = segments[index + 1]
      if (next?.startsWith('CAV+')) {
        group.push(next)
        index += 1
      }
      pairs.push({ rank: qualifierRank(segment), index: pairs.length, group })
    } else {
      rest.push(segment)
    }
  }
  pairs.sort((a, b) => a.rank - b.rank || a.index - b.index)
  return [...pairs.flatMap((pair) => pair.group), ...rest]
}
