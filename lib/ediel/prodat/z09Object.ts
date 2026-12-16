// Z09D/F/G require both F209 and F260. A stale intent cannot supply either
// value when the selected operation is incomplete.
export function assertZ09Object(basis: { pointId: string; gridArea: string }): void {
  for (const field of ['pointId', 'gridArea'] as const) {
    const value = basis[field]
    if (typeof value !== 'string' || !value.trim()) {
      throw new Error('prodat_z09_object_required:' + field)
    }
  }
}
