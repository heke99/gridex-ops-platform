// r4456: NY.41
import { expect, it } from 'vitest'
import { prodatPartyState, prodatPartyValue, readProdatParty } from '@/lib/ediel/prodat/prodatPartyFields'

const first = 'Å'.repeat(33) + ':'

it.each(['UD','IV'] as const)('fogar ihop namnet i NAD+%s efter avkodning utan att ändra underlaget', role => {
  const field = role === 'UD' ? '228' : '251'
  const raw = 'NAD+' + role + '+A:SE1:260++' + first.replace(':','?:') + ':Del  två+Gatan:Box 2:Omsorg+Ort++12345+SE'
  const party = readProdatParty(role,[raw])
  expect(party.name).toBe(first + ' Del  två')
  expect(party.nameLines).toEqual([first,'Del  två'])
  expect(party.raw).toBe(raw)
  expect(party.addressLines).toEqual(['Gatan','Box 2','Omsorg'])
  expect(prodatPartyValue(field + '-1',[raw])).toBe(first)
  expect(prodatPartyValue(field + '-2',[raw])).toBe('Del  två')
  expect(prodatPartyState(field,[raw])).toMatchObject({
    value:first + '\nDel  två', values:[first,'Del  två'],malformed:false,tooLong:false,
  })
})

it('bevarar separata korta namnrader, kräver första raden och lägger aldrig till avslutande blanksteg', () => {
  const read = (name:string) => readProdatParty('UD',['NAD+UD+A::89++' + name]).name
  expect(read('Lind:Eva')).toBe('Lind\nEva')
  expect(read(':Eva')).toBeNull()
  expect(read('A'.repeat(34) + ':')).toBe('A'.repeat(34))
})
