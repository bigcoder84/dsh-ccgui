import { describe, expect, it } from 'vitest'
import { addTokens, readTurnTokens } from '../../src/session/token-usage.ts'

describe('readTurnTokens', () => {
  it('reads the counters ACP names', () => {
    expect(
      readTurnTokens({
        totalTokens: 135,
        inputTokens: 10,
        outputTokens: 20,
        cachedReadTokens: 100,
        cachedWriteTokens: 5,
      }),
    ).toEqual({ input: 10, cachedRead: 100, cachedWrite: 5, output: 20 })
  })

  it('counts a missing or broken cache counter as zero', () => {
    expect(readTurnTokens({ inputTokens: 1, outputTokens: 2, cachedReadTokens: null, cachedWriteTokens: -1 })).toEqual({
      input: 1,
      cachedRead: 0,
      cachedWrite: 0,
      output: 2,
    })
  })

  it.each([
    ['nothing', undefined],
    ['null', null],
    ['no input count', { outputTokens: 2 }],
    ['a count that is not a number', { inputTokens: '1', outputTokens: 2 }],
  ])('reads %s as no figures', (_name, usage) => {
    expect(readTurnTokens(usage)).toBeUndefined()
  })
})

describe('addTokens', () => {
  const one = { input: 1, cachedRead: 2, cachedWrite: 3, output: 4 }

  it('adds each counter', () => {
    expect(addTokens(one, one)).toEqual({ input: 2, cachedRead: 4, cachedWrite: 6, output: 8 })
  })

  it('takes either side alone when the other is missing', () => {
    expect(addTokens(undefined, one)).toBe(one)
    expect(addTokens(one, undefined)).toBe(one)
    expect(addTokens(undefined, undefined)).toBeUndefined()
  })
})
