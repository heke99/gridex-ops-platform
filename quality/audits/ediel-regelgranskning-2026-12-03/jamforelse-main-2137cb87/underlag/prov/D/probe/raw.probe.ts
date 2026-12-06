import { it, vi } from 'vitest'
const io = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
import { msg } from '@/__tests__/fixtures/prodat-prior-flow'
it('raw', () => { for (const [c,r] of [['Z14','S17'],['Z14','Z96'],['Z15','S17']]) console.log('#### '+c+r+'\n'+msg(c,r).raw_payload!.split("'").join("'\n")) })
