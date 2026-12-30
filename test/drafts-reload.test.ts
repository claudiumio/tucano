import { parseHTML } from 'linkedom'
import { expect, it, vi } from 'vitest'

const { window, document } = parseHTML('<!doctype html><html><body><div id="root"></div></body></html>')
const kept = new Map<string, string>()
const localStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) }
Object.assign(globalThis, { window, document, localStorage, HTMLElement: window.HTMLElement, Node: window.Node, IS_REACT_ACT_ENVIRONMENT: true, matchMedia: () => ({ matches: false }), ResizeObserver: class { observe(): void {} unobserve(): void {} disconnect(): void {} } })
Object.assign(window, { tucano: {}, localStorage })

it('restores unsent text after a reload, apart per conversation and thread', async () => {
  const firstDrafts = await import('../src/renderer/src/drafts')
  firstDrafts.scopeDrafts('casa', 'ana')
  const first = await import('../src/renderer/src/components/Conversation')
  first.setComposerDraft('c1', 'texto nao enviado')
  first.setComposerDraft('root', 'na thread')

  vi.resetModules()
  const againDrafts = await import('../src/renderer/src/drafts')
  againDrafts.scopeDrafts('casa', 'ana')
  const again = await import('../src/renderer/src/components/Conversation')
  expect(again.composerDraft('c1')).toBe('texto nao enviado')
  expect(again.composerDraft('root')).toBe('na thread')
  expect(again.composerDraft('c2')).toBe('')
})
