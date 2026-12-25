const ESCAPED: Record<string, string> = { '\\': '\\\\\\\\', '%': '\\\\%', _: '\\\\_', '"': '\\"' }

/**
 * Fritext inom citattecken i ett ilike-villkor för PostgREST. Först tolkas citattecknen, sedan jokertecknen i LIKE.
 * Därför får %, _ och bakstreck dubbel skydd, men citattecknet bara ett.
 */
export function quotedIlikeText(text: string): string {
  return text.replace(/[\\%_"]/g, character => ESCAPED[character])
}
