// The server rechecks codes and meanings against the selected original objects.
export function registerMeaningsFromForm(form: FormData): Record<string, string> | undefined {
  const values = new Map<string, string>()
  const prefix = 'registerMeaning.'
  for (const [name, value] of form) {
    if (!name.startsWith(prefix)) continue
    const code = name.slice(prefix.length)
    if (!code || values.has(code) || typeof value !== 'string') {
      throw new Error('PRODAT_REGISTER_INVESTIGATION_REQUIRED')
    }
    values.set(code, value.trim())
  }
  return values.size ? Object.fromEntries(values) : undefined
}
