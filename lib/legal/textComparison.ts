export type TextComparisonLine = { kind: 'same' | 'removed' | 'added'; text: string }

function lines(value: string): string[] {
  return value.replace(/\r\n?/g, '\n').split('\n').map((line) => line.trim()).filter(Boolean)
}

/** Which lines the finished text keeps, removes from and adds to the standard text, in reading order. */
export function compareLegalTexts(standard: string, finished: string): TextComparisonLine[] {
  const before = lines(standard)
  const after = lines(finished)
  // Longest common subsequence from the end: lengths[i][j] covers before[i..] and after[j..].
  const lengths = Array.from({ length: before.length + 1 }, () => new Uint16Array(after.length + 1))
  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) {
      lengths[i][j] = before[i] === after[j] ? lengths[i + 1][j + 1] + 1 : Math.max(lengths[i + 1][j], lengths[i][j + 1])
    }
  }
  const result: TextComparisonLine[] = []
  let i = 0, j = 0
  while (i < before.length || j < after.length) {
    if (i < before.length && j < after.length && before[i] === after[j]) {
      result.push({ kind: 'same', text: before[i] })
      i += 1
      j += 1
    } else if (i < before.length && (j === after.length || lengths[i + 1][j] >= lengths[i][j + 1])) {
      result.push({ kind: 'removed', text: before[i] })
      i += 1
    } else {
      result.push({ kind: 'added', text: after[j] })
      j += 1
    }
  }
  return result
}

/** The fields {{like_this}} that the system cannot fill in; such a text can never be published to a customer. */
export function unknownLegalFields(text: string, known: readonly string[]): string[] {
  const found = new Set<string>()
  for (const match of text.matchAll(/\{\{\s*([^{}]*?)\s*\}\}/g)) {
    // The renderer replaces exactly {{name}}, without spaces.
    if (match[0] !== `{{${match[1]}}}` || !known.includes(match[1])) found.add(match[0])
  }
  return [...found]
}
