/** Ett och samma brev ska inte ställa samma fråga två gånger. Lever bara under ett brevs behandling och delas aldrig mellan brev. */
export type ManualInboundLookups = <T>(name: string, args: unknown, read: () => Promise<T>) => Promise<T>
export function createManualInboundLookups(): ManualInboundLookups {
  const answers = new Map<string, Promise<unknown>>()
  return async <T>(name: string, args: unknown, read: () => Promise<T>) => {
    const key = JSON.stringify([name, args])
    const answer = answers.get(key) as Promise<T> | undefined ?? read()
    answers.set(key, answer)
    return structuredClone(await answer)
  }
}
export const readDirectly: ManualInboundLookups = (_name, _args, read) => read()
