// Service assignments currently authorize V and VH only. RPC data and
// retained snapshots cross a runtime boundary even when statically typed.
export function servicePermissionRequestReason(mode: unknown): 'S17' | 'S18' {
  if (mode === 'V') return 'S17'
  if (mode === 'VH') return 'S18'
  throw new Error('ediel_permission_origin_result_invalid')
}
