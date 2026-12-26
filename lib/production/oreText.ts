/** Exakta belopp mellan formulär (kronor) och databas (öre). Inget går via decimaltal. */
export function oreFromKronor(input: string): string | null {
  const match = /^([-−+]?)(\d{1,12})(?:[.,](\d{1,2}))?$/.exec(input.replace(/\s/g, ''))
  if (!match) return null
  const value = BigInt(match[2] + (match[3] ?? '').padEnd(2, '0'))
  return String(match[1] === '-' || match[1] === '−' ? -value : value)
}
export function kronorFromOre(ore: string | number): string {
  const value = BigInt(ore), digits = String(value < BigInt(0) ? -value : value).padStart(3, '0')
  return `${value < BigInt(0) ? '-' : ''}${digits.slice(0, -2)},${digits.slice(-2)}`
}
