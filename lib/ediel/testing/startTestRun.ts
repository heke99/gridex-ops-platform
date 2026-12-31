import { findSupplierAgtRun } from '@/lib/ediel/rulebook/testCaseMatcher'
import { getSupplierAgtUtiltsSetupPackage } from '@/lib/ediel/systemTestPackages'
import { createEdielTestRun } from '@/lib/ediel/db'
import { assertEdielEnvironmentGate } from '@/lib/ediel/testing/environmentGate'
import { supabaseService } from '@/lib/supabase/service'
import type { EdielTestRunRow } from '@/lib/ediel/types'

type StartInput = Parameters<typeof createEdielTestRun>[0]

const REFUSALS: Record<string, string> = {
  ediel_tgt_data_inactive: 'Testdata är inaktiva. Aktivera testdata innan du startar en ny körning.',
  agt_test_already_active: 'Ett AGT-test är redan aktivt. Avsluta eller markera det som misslyckat innan du startar ett nytt.',
  agt_test_replacement_changed: 'Den tidigare körningen har ändrats. Läs in sidan på nytt och försök igen.',
  active_role_scoped_test_configuration_required: 'Aktiv testinställning saknas för testfallet. Spara testinställningarna och försök igen.',
  active_role_scoped_test_configuration_ambiguous: 'Flera testinställningar passar testfallet. Behåll en och försök igen.',
}

/**
 * The one way to start a test run. An actor test passes the environment gate first.
 * The database takes the lock in the same transaction as the run, so a failed start leaves nothing behind.
 */
export async function startEdielTestRun(input: StartInput): Promise<EdielTestRunRow> {
  const environmentType = input.environmentType ?? 'agt_test'
  return startThroughGate({ ...input, environmentType }, () => createEdielTestRun({ ...input, environmentType }))
}

type GateInput = Pick<StartInput, 'companyId' | 'roleCode' | 'testSuite'> & Partial<Pick<StartInput, 'messageFamily' | 'environmentType' | 'testCaseCode' | 'setupPackage'>>

/** Same gate, refusals and lock check for a caller that creates the run itself. */
export async function startThroughGate(input: GateInput, create: () => Promise<EdielTestRunRow>): Promise<EdielTestRunRow> {
  const environmentType = input.environmentType ?? 'agt_test'
  if (environmentType === 'agt_test') {
    const supplierCase = input.roleCode === 'supplier' && input.testCaseCode ? findSupplierAgtRun(input.testCaseCode) : null
    const supplierPackage = supplierCase?.messageFamily === 'UTILTS' ? getSupplierAgtUtiltsSetupPackage(supplierCase.messageCode) : null
    await assertEdielEnvironmentGate({
      testSuite: input.testSuite,
      setupPackage: supplierPackage ?? input.setupPackage ?? input.testSuite,
      companyId: input.companyId,
      actorRole: input.roleCode,
      messageFamily: input.messageFamily ?? input.testSuite,
      environmentType,
    })
  }

  let run: EdielTestRunRow
  try {
    run = await create()
  } catch (error) {
    const code = String((error as { message?: unknown } | null)?.message ?? '')
    if (REFUSALS[code]) throw new Error(REFUSALS[code], { cause: error })
    throw error
  }

  if (environmentType === 'agt_test' && run.status === 'running') await requireHeldLock(run, input.companyId)
  return run
}

/** Never continue with an actor test that does not hold its own active lock. */
async function requireHeldLock(run: EdielTestRunRow, companyId: string) {
  const { data, error } = await supabaseService
    .from('ediel_test_run_locks')
    .select('id')
    .eq('company_id', companyId)
    .eq('active_test_run_id', run.id)
    .is('released_at', null)
    .gt('expires_at', new Date().toISOString())
    .limit(2)
  if (error) throw error
  if (!Array.isArray(data) || data.length !== 1) {
    throw new Error('AGT-låsningen kunde inte verifieras för den skapade testkörningen.')
  }
}
