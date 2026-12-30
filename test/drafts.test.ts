import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readDraft, scopeDrafts, writeDraft } from '../src/renderer/src/drafts'

let kept: Map<string, string>
let failWrite = false
beforeEach(() => {
  kept = new Map()
  failWrite = false
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => { if (failWrite) throw new Error('quota'); kept.set(k, v) },
    removeItem: (k: string) => void kept.delete(k)
  })
  scopeDrafts('casa', 'ana')
})

describe('drafts kept on the device', () => {
  it('keeps an unsent text per conversation and thread, and removes it when emptied', () => {
    writeDraft('c1', '  primeira linha\n')
    writeDraft('root', 'na thread')
    expect(readDraft('c1')).toBe('  primeira linha\n')
    expect(readDraft('root')).toBe('na thread')
    expect(readDraft('c2')).toBe('')

    writeDraft('c1', '')
    expect(readDraft('c1')).toBe('')
    expect(readDraft('root')).toBe('na thread')

    writeDraft('root', '   ')
    expect(readDraft('root')).toBe('')
    expect(kept.size).toBe(0)
  })

  it('keeps drafts apart by workspace and person, including a server page with no workspace', () => {
    writeDraft('c1', 'da ana')
    scopeDrafts('casa', 'bia')
    expect(readDraft('c1')).toBe('')
    writeDraft('c1', 'da bia')
    scopeDrafts('outra', 'bia')
    expect(readDraft('c1')).toBe('')
    scopeDrafts(undefined, 'bia')
    writeDraft('c1', 'no servidor')
    expect(readDraft('c1')).toBe('no servidor')
    expect([...kept.keys()]).toEqual(['tucano-drafts:["casa","ana"]', 'tucano-drafts:["casa","bia"]', 'tucano-drafts:["","bia"]'])
    scopeDrafts('casa', 'ana')
    expect(readDraft('c1')).toBe('da ana')
  })

  it('keeps at most 100 entries, dropping the oldest written, and writing again refreshes one', () => {
    for (let i = 0; i < 100; i++) writeDraft(`k${i}`, `texto ${i}`)
    writeDraft('k0', 'atualizado')
    writeDraft('k100', 'novo')
    expect(readDraft('k1')).toBe('')
    expect(readDraft('k0')).toBe('atualizado')
    expect(readDraft('k100')).toBe('novo')
    expect(readDraft('k99')).toBe('texto 99')
    expect(JSON.parse(kept.get('tucano-drafts:["casa","ana"]')!)).toHaveLength(100)
  })

  it('ignores corrupt entries, keeps other tabs\' drafts, and survives storage that refuses writes', () => {
    kept.set('tucano-drafts:["casa","ana"]', '{not json')
    expect(readDraft('c1')).toBe('')
    kept.set('tucano-drafts:["casa","ana"]', JSON.stringify([['ok', 'texto'], ['bad', 7], 'x']))
    expect(readDraft('ok')).toBe('texto')
    expect(readDraft('bad')).toBe('')

    writeDraft('c1', 'primeiro')
    kept.set('tucano-drafts:["casa","ana"]', JSON.stringify([...JSON.parse(kept.get('tucano-drafts:["casa","ana"]')!), ['outra', 'de outra aba']]))
    writeDraft('c1', 'atualizado')
    expect(readDraft('outra')).toBe('de outra aba')
    expect(readDraft('c1')).toBe('atualizado')

    failWrite = true
    expect(() => writeDraft('c2', 'nao cabe')).not.toThrow()
    expect(readDraft('c2')).toBe('')
    expect(readDraft('c1')).toBe('atualizado')
  })

  it('does not keep an empty key', () => {
    writeDraft('', 'sem chave')
    expect(readDraft('')).toBe('')
    expect(kept.size).toBe(0)
  })
})
