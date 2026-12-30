import { parseHTML } from 'linkedom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readDraft, scopeDrafts, writeDraft } from '../src/renderer/src/drafts'

let kept: Map<string, string>
let failWrite = false
let writes = 0
const storage = {
  getItem: (k: string) => kept.get(k) ?? null,
  setItem: (k: string, v: string) => {
    if (failWrite) throw new Error('quota')
    writes++
    kept.set(k, v)
  },
  removeItem: (k: string) => void kept.delete(k),
  get length() {
    return kept.size
  },
  key: (i: number) => [...kept.keys()][i] ?? null
}
const SCOPE = 'tucano-drafts:["casa","ana"]:'

beforeEach(() => {
  kept = new Map()
  failWrite = false
  writes = 0
  vi.stubGlobal('localStorage', storage)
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
    expect([...kept.keys()]).toEqual(['tucano-drafts:["casa","ana"]:c1', 'tucano-drafts:["casa","bia"]:c1', 'tucano-drafts:["","bia"]:c1'])
    scopeDrafts('casa', 'ana')
    expect(readDraft('c1')).toBe('da ana')
  })

  it('keeps at most 100 entries, dropping the oldest added', () => {
    for (let i = 0; i < 100; i++) writeDraft(`k${i}`, `texto ${i}`)
    writeDraft('k0', 'atualizado')
    writeDraft('k100', 'novo')
    expect(readDraft('k0')).toBe('')
    expect(readDraft('k1')).toBe('texto 1')
    expect(readDraft('k100')).toBe('novo')
    expect(readDraft('k99')).toBe('texto 99')
    expect([...kept.keys()].filter((k) => k.startsWith(SCOPE))).toHaveLength(100)
  })

  it('keeps other tabs\' drafts and survives storage that refuses writes', () => {
    writeDraft('c1', 'primeiro')
    kept.set(SCOPE + 'outra', 'de outra aba')
    writeDraft('c1', 'atualizado')
    expect(readDraft('outra')).toBe('de outra aba')
    expect(readDraft('c1')).toBe('atualizado')

    failWrite = true
    expect(() => writeDraft('c2', 'nao cabe')).not.toThrow()
    expect(readDraft('c2')).toBe('')
    expect(readDraft('c1')).toBe('atualizado')
  })

  it('does not write again when the text is the same', () => {
    writeDraft('c1', 'mesmo')
    expect(writes).toBe(1)
    writeDraft('c1', 'mesmo')
    expect(writes).toBe(1)
  })

  it('does not keep an empty key', () => {
    writeDraft('', 'sem chave')
    expect(readDraft('')).toBe('')
    expect(kept.size).toBe(0)
  })
})

it('restores unsent text after a reload, apart per conversation and thread', async () => {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="root"></div></body></html>')
  const reloaded = new Map<string, string>()
  const localStorage = {
    getItem: (k: string) => reloaded.get(k) ?? null,
    setItem: (k: string, v: string) => void reloaded.set(k, v),
    removeItem: (k: string) => void reloaded.delete(k),
    get length() {
      return reloaded.size
    },
    key: (i: number) => [...reloaded.keys()][i] ?? null
  }
  Object.assign(globalThis, { window, document, localStorage, HTMLElement: window.HTMLElement, Node: window.Node, IS_REACT_ACT_ENVIRONMENT: true, matchMedia: () => ({ matches: false }), ResizeObserver: class { observe(): void {} unobserve(): void {} disconnect(): void {} } })
  Object.assign(window, { tucano: {}, localStorage })

  vi.resetModules()
  const firstDrafts = await import('../src/renderer/src/drafts')
  firstDrafts.scopeDrafts('casa', 'ana')
  const first = await import('../src/renderer/src/components/Conversation')
  first.setComposerDraft('c1', 'texto nao enviado')
  first.setComposerDraft('root', 'na thread')
  expect(reloaded.get('tucano-drafts:["casa","ana"]:c1')).toBe('texto nao enviado')

  vi.resetModules()
  const againDrafts = await import('../src/renderer/src/drafts')
  againDrafts.scopeDrafts('casa', 'ana')
  const again = await import('../src/renderer/src/components/Conversation')
  expect(again.composerDraft('c1')).toBe('texto nao enviado')
  expect(again.composerDraft('root')).toBe('na thread')
  expect(again.composerDraft('c2')).toBe('')
})
