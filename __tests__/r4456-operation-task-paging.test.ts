// r4456: 13.9: NY.68, TR.09, PM.14, NY.46
import { PGlite } from '@electric-sql/pglite'
import { createClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { listAllOperationTasks } from '@/lib/operations/db'

vi.mock('server-only', () => ({}))
const db = new PGlite()
const A = 'A', B = 'B'
beforeAll(async () => {
  await db.exec(`
    create table customer_operation_tasks(id int primary key,company_id text,status text,priority text,created_at int,resolved_at int,updated_at int);
    insert into customer_operation_tasks
      select i,'A','done','normal',i,501-i,501-i from generate_series(1,250) i
      union all select 251,'A','open','high',251,null,251
      union all select 1000+i,'B','open','normal',500,null,500 from generate_series(1,250) i
      union all select 1251,'B','blocked','high',501,null,501
      union all select 2000,'C','action_required','high',1,null,1
      union all select 2001,'C','in_progress','high',2,null,2;
  `)
}, 30000)
afterAll(() => db.close())

// En lokal GET/HEAD-port översätter bara läsarens filter. Databasen sorterar, räknar och bläddrar.
const client = createClient('http://127.0.0.1:54321', 'synthetic-test-key', {
  auth: { persistSession: false, autoRefreshToken: false },
  global: {
    fetch: async (url, init) => {
      const target = new URL(String(url))
      expect(target.pathname).toBe('/rest/v1/customer_operation_tasks')
      const params = target.searchParams, args: unknown[] = []
      const filters: string[] = []
      for (const column of ['company_id', 'status', 'priority', 'id']) {
        for (const filter of params.getAll(column)) {
          if (filter.startsWith('eq.')) filters.push(column + '=$' + args.push(filter.slice(3)))
          else if (filter.startsWith('in.(')) filters.push(column + '=any($' + args.push(filter.slice(4, -1).split(',')) + ')')
          else throw Error(filter)
        }
      }
      const source = ' from customer_operation_tasks' + (filters.length ? ' where ' + filters.join(' and ') : '')
      if (init?.method === 'HEAD') {
        expect(new Headers(init.headers).get('prefer')).toContain('count=exact')
        const { rows: [{ n }] } = await db.query<{ n: number }>('select count(*)::int n' + source, args)
        return new Response(null, { headers: { 'Content-Range': '*/' + n } })
      }
      expect(init?.method).toBe('GET')
      const order = params.get('order')!.split(',').map(term => {
        expect(term).toMatch(/^(created_at|resolved_at|updated_at|id)\.(asc|desc)(\.nullslast)?$/)
        return term.replace('.nullslast', ' nulls last').replace('.', ' ')
      })
      const limit = Number(params.get('limit'))
      expect(limit).toBeGreaterThan(0)
      expect(limit).toBeLessThanOrEqual(200)
      const result = await db.query('select *' + source + ' order by ' + order.join(',') + ' limit $' + args.push(limit) + ' offset $' + args.push(Number(params.get('offset'))), args)
      return Response.json(result.rows)
    }
  }
})
it('en ny öppen rad ligger först även efter 250 avslutade, sedan senast avslutad', async () => {
  const tasks = await listAllOperationTasks(client, { companyId: A })
  expect(tasks).toHaveLength(200)
  expect(tasks.slice(0, 3).map(t => t.id)).toEqual([251, 1, 2])
})
it('250 öppna och en blockerad räknas i databasen och ingen försvinner vid lika tidsstämplar', async () => {
  const first = await listAllOperationTasks(client, { companyId: B, page: 1 })
  const last = await listAllOperationTasks(client, { companyId: B, page: 2 })
  for (const page of [first, last]) expect(page).toMatchObject({ open: 251, blocked: 1, total: 251 })
  expect(first.tasks).toHaveLength(200)
  expect([...first.tasks, ...last.tasks].map(t => t.id)).toEqual(Array.from({ length: 251 }, (_, i) => 1001 + i))
})
it('plattformen ser hela kön, därefter avslutade utan överlapp', async () => {
  const pages = await Promise.all([1, 2, 3].map(page => listAllOperationTasks(client, { companyId: null, page })))
  for (const page of pages) expect(page).toMatchObject({ open: 254, blocked: 1, total: 504 })
  const tasks = pages.flatMap(p => p.tasks)
  expect(new Set(tasks.map(t => t.id)).size).toBe(504)
  expect(tasks.slice(0, 254).every(t => t.status !== 'done')).toBe(true)
  expect(tasks.slice(254).map(t => t.id)).toEqual(Array.from({ length: 250 }, (_, i) => i + 1))
})
it('samma bolag, prioritet och status styr antalen och listan', async () => {
  const result = await listAllOperationTasks(client, { companyId: B, priority: 'high', status: 'blocked', page: 1 })
  expect(result).toMatchObject({ open: 1, blocked: 1, total: 1, tasks: [{ company_id: B, id: 1251 }] })
})

it('visar de sista 50 öppna när filtret utesluter den blockerade', async () => {
  const result = await listAllOperationTasks(client, { companyId: B, status: 'open', page: 2 })
  expect(result).toMatchObject({ page: 2, pages: 2, total: 250, open: 250, blocked: 0 })
  expect(result.tasks).toHaveLength(50)
  expect(result.tasks.at(-1)?.id).toBe(1250)
})
