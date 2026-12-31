import { TECHNICAL_WORDS } from '@/lib/ui/plainStaffText'

/** Det en läsare eller skärmläsare får: texten och etiketterna, men inte adresser, dolda fält och klasser. */
export function visibleText(html: string): string {
  const labels = [...html.matchAll(/\s(?:aria-label|placeholder|title|alt)="([^"]*)"/g)].map(match => match[1])
  return [html.replace(/<(script|style)[^]*?<\/\1>/g, ' ').replace(/<[^>]*>/g, ' '), ...labels].join(' ').replace(/\s+/g, ' ')
}
export const visibleTechnicalWords = (html: string) => visibleText(html).match(new RegExp(TECHNICAL_WORDS.source, 'giu')) ?? []
