import { describe, expect, it } from 'vitest'
import { foldText } from '../src/shared/fold-text'

// foldText skips work on text that is mostly ASCII. The result must not depend on which way it went.
const whole = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

describe('folding text for a search', () => {
  it('takes accents and case away', () => {
    expect(foldText('AÇÕES do Último mês ✅')).toBe('acoes do ultimo mes ✅')
  })

  it('reads every character as if the whole text were normalized', () => {
    const differ: string[] = []
    for (let code = 0; code <= 0x10ffff; code++) {
      const char = String.fromCodePoint(code)
      // Among ASCII letters and accents, then among Greek ones, which go the other way.
      for (const text of [`a${char}\u0301 b${char}`, `aΣ${char}\u0301Σ ${char}`]) if (foldText(text) !== whole(text)) differ.push(code.toString(16))
    }
    expect(differ).toEqual([])
  })

  it('folds accented text faster than normalizing the whole text', () => {
    const text = 'O relatório das vendas está pronto, revisei os números e anexei o arquivo com as correções pedidas. '.repeat(200)
    const best = (run: (s: string) => string): number => {
      let answer = ''
      let bestMs = Infinity
      for (let round = 0; round < 5; round++) {
        const start = performance.now()
        for (let i = 0; i < 50; i++) answer = run(text)
        bestMs = Math.min(bestMs, performance.now() - start)
      }
      if (!answer) throw new Error('empty fold')
      return bestMs
    }
    foldText(text)
    whole(text)
    const before = best(whole)
    const after = best(foldText)
    expect(after).toBeLessThan(before * 0.8)
  })
})
