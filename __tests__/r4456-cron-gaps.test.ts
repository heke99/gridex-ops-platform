// r4456: 14.5
import { expect, it } from 'vitest'
import { crons } from '../vercel.json'

// Utvärdera just de UTC-uttryck som används av Vercel. Nya varianter kräver
// ställningstagande i stället för att tolkas som fria fält.
function values(expression: string, last: number) {
  const result = new Set<number>()
  for (const part of expression.split(',')) {
    const parsed = /^(\*|\d+)(?:-(\d+))?(?:\/(\d+))?$/.exec(part)
    if (!parsed) throw Error(expression)
    const start = parsed[1] === '*' ? 0 : Number(parsed[1])
    const end = parsed[1] === '*' ? last : Number(parsed[2] ?? start)
    const step = Number(parsed[3] ?? 1)
    if (!step || start > end || end > last) throw Error(expression)
    for (let n=start; n<=end; n+=step) result.add(n)
  }
  return [...result].sort((a,b)=>a-b)
}

const stockholm = new Intl.DateTimeFormat('sv-SE', { timeZone:'Europe/Stockholm', hour:'2-digit' })
const hour = 3600000
function gap({schedule,path}: typeof crons[number], start: number) {
  const [minute,hours,day,month,weekday] = schedule.split(' ')
  if (month!=='*' || (day!=='*' && weekday!=='*')) throw Error(schedule)
  const minutes = values(minute,59)
  const times = values(hours,23)
  const lost: number[] = []
  for (let d=0; d<=32; d++) {
    const date = new Date(start+d*24*hour)
    date.setUTCHours(0,0,0,0)
    if (day !== '*' && date.getUTCDate() !== Number(day)) continue
    if (weekday !== '*' && date.getUTCDay() !== Number(weekday)) continue
    for (const h of times) for (const m of minutes) {
      const t = date.getTime()+h*hour+m*60000
      if (t<start) continue
      if (path==='/api/cron/metering/deadline' && stockholm.format(t)!=='09') continue
      if (t>=start+6*hour) return {lost, next:t, delayHours:(t-start)/hour-6}
      lost.push(t)
    }
  }
  throw Error(path)
}

const start = Date.parse('2027-02-01T01:00Z')
const gaps = crons.map(cron=>({path:cron.path,...gap(cron,start)}))
it('täcker alla scheman i två sex timmars avbrott och fångar de längsta luckorna', () => {
  expect(new Set(gaps.map(r=>r.path)).size).toBe(36)
  const missed = gaps.filter(r=>r.lost.length>0)
  expect(missed).toHaveLength(35)
  expect(missed.filter(r=>r.delayHours>24).map(r=>[r.path,new Date(r.next).toISOString()])).toEqual([
    ['/api/cron/analytics/monthly','2027-03-01T04:50:00.000Z'],
    ['/api/cron/forecast/run','2027-02-08T04:05:00.000Z'],
  ])
  expect(gaps.find(r=>r.path==='/api/ediel/outbox/process')?.lost).toHaveLength(180)
  expect(gaps.find(r=>r.path==='/api/cron/billing/monthly')?.lost).toHaveLength(1)
  expect(gaps.find(r=>r.path==='/api/cron/ediel/ack-deadlines')?.lost).toHaveLength(360)
})

it.each([['02',8],['07',7]] as const)('båda UTC-anropen uteblir i månad %s, bara ett hade körts', (month,utc) => {
  const sweep = crons.find(c=>c.path==='/api/cron/metering/deadline')!
  const {lost,next} = gap(sweep,Date.parse('2027-'+month+'-01T03:00Z'))
  expect(lost).toEqual([Date.UTC(2027,Number(month)-1,1,utc)])
  expect(next).toBe(lost[0]+24*hour)
})
