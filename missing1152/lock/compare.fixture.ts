import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { missingValuesBinding } from '../lib/metering/missingValues/escalation'
const rows=JSON.parse(readFileSync('lock/vectors.json','utf8'))
for(const [i,row] of rows.entries()){
  it('jämför kanonisk provgrund '+(i+1),()=>{
    expect(missingValuesBinding(row.request)).toEqual(row.expected)
  })
}
