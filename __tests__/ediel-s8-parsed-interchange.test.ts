// Rättningsplanen steg 8 (ParsedInterchange: tolka en gång, en post per UNH)
import { afterEach, describe, expect, it } from 'vitest'
import { parseInterchange, splitInterchangePerMessage } from '@/lib/ediel/core/parsedInterchange'
import { edifactTokenizerStats, observeCompletedEdifactSegments, resetEdifactTokenizerStats, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { validateEdifactEnvelope } from '@/lib/ediel/core/edifactValidation'

const UNA = "UNA:+.? '"
const UNB = 'UNB+UNOC:3+7350000000001:14+7365560000000:14+261210:1000+IC?+1++23-DDQ-PRODAT++++1'
const message = (reference: string, code: string) =>
  `UNH+${reference}+PRODAT:D:96B:UN:E2SE6A'BGM+${code}+DOC${reference}+9'DTM+137:202612101000:203'UNT+4+${reference}'`
const two = `${UNA}${UNB}'${message('1', 'Z04')}${message('2', 'Z05')}UNZ+2+IC?+1'`

afterEach(() => resetEdifactTokenizerStats())

describe('ParsedInterchange', () => {
  it('gives one post per UNH with its own reference, type and segments', () => {
    const parsed = parseInterchange(two)
    expect(parsed.hasUna).toBe(true)
    expect(parsed.unb?.tag).toBe('UNB')
    expect(parsed.messages.map(item => [item.reference, item.family, item.typeToken, item.segments.map(segment => segment.tag)])).toEqual([
      ['1', 'PRODAT', 'PRODAT:D:96B:UN:E2SE6A', ['UNH', 'BGM', 'DTM', 'UNT']],
      ['2', 'PRODAT', 'PRODAT:D:96B:UN:E2SE6A', ['UNH', 'BGM', 'DTM', 'UNT']],
    ])
    // No field of one message is read from another.
    expect(parsed.messages[1].segments[1].raw).toBe('BGM+Z05+DOC2+9')
  })

  it('splits a multi-message interchange into one valid single-message interchange per UNH', () => {
    const posts = splitInterchangePerMessage(parseInterchange(two))
    expect(posts).toHaveLength(2)
    for (const [index, post] of posts.entries()) {
      expect(validateEdifactEnvelope(post)).toMatchObject({ ok: true, issues: [] })
      expect(post).toContain(`BGM+${index ? 'Z05' : 'Z04'}+DOC${index + 1}+9`)
      expect(post.endsWith("UNZ+1+IC?+1'")).toBe(true)
    }
  })

  it('is memoized and frozen: every reader shares one tokenization of the same text', () => {
    resetEdifactTokenizerStats({ recordInputs: true })
    const first = parseInterchange(two)
    expect(parseInterchange(two)).toBe(first)
    expect(tokenizeEdifact(two)).toBe(tokenizeEdifact(two))
    expect(observeCompletedEdifactSegments(two).segments).toBe(first.segments)
    validateEdifactEnvelope(two)
    expect(edifactTokenizerStats(two)).toMatchObject({ tokenizations: 1 })
    expect(Object.isFrozen(first.segments)).toBe(true)
    expect(Object.isFrozen(first.segments[0])).toBe(true)
    expect(() => { (first.segments as unknown as unknown[]).push(null) }).toThrow()
  })

  it('an incomplete tail keeps its own completed-only observation; a dangling release is never cached', () => {
    const tail = `${UNA}${UNB}'${message('1', 'Z04')}UNZ+1+IC?+1`
    expect(observeCompletedEdifactSegments(tail).segments.at(-1)?.tag).toBe('UNT')
    expect(tokenizeEdifact(tail).segments.at(-1)?.tag).toBe('UNZ')
    expect(() => tokenizeEdifact(`${UNB}?`)).toThrow('edifact_dangling_release_character')
    expect(() => tokenizeEdifact(`${UNB}?`)).toThrow('edifact_dangling_release_character')
  })
})
