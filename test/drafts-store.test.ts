import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CoreEvent } from '../src/shared/rpc'
import type { Conversation, Message } from '../src/shared/types'

let store: typeof import('../src/renderer/src/store')
let drafts: typeof import('../src/renderer/src/drafts')
let emit: (event: CoreEvent) => void
let kept: Map<string, string>

beforeEach(async () => {
  vi.resetModules()
  kept = new Map()
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k), get length() { return kept.size }, key: (i: number) => [...kept.keys()][i] ?? null })
  let listener: ((event: unknown) => void) | undefined
  const conv = (id: string): Conversation => ({ id, kind: 'channel', name: id, members: [], threads: true }) as Conversation
  const msg = (id: string, conversationId: string, at: number): Message => ({ id, conversationId, author: { kind: 'person', id: 'p1' }, text: id, at })
  const port = {
    onmessage: null as ((event: { data: unknown }) => void) | null,
    postMessage(request: { id: number; method: string }) {
      const result = request.method === 'snapshot'
        ? { settings: { workspaceName: 'Casa', language: 'pt', engines: {} }, agents: [], conversations: [conv('c1'), conv('c2')], messages: [msg('root', 'c1', 1), msg('x1', 'c2', 2)], since: {}, connectors: [], approvals: [], memories: [], artifacts: [], computers: [], browsers: [], routines: [], skills: [], platform: 'mac', packaged: false, isolatedComputers: true, people: [], you: 'ana' }
        : undefined
      queueMicrotask(() => port.onmessage!({ data: { id: request.id, result } }))
    }
  }
  const win = {
    addEventListener: (_name: string, next: (event: unknown) => void) => { listener = next },
    removeEventListener: () => {},
    tucano: {
      onNavigate: () => {},
      viewing: () => {},
      connect: () => queueMicrotask(() => listener!({ source: win, data: 'core:port', ports: [port] })),
      workspaces: { list: async () => ({ selected: 'casa' }) }
    }
  }
  Object.assign(globalThis, { window: win })
  store = await import('../src/renderer/src/store')
  await store.start()
  drafts = await import('../src/renderer/src/drafts')
  emit = (event) => port.onmessage!({ data: { event } })
})

describe('drafts follow their conversation and thread', () => {
  it('scopes them by the snapshot\'s workspace and person, and drops them with their conversation or message', () => {
    drafts.writeDraft('c1', 'no canal')
    drafts.writeDraft('root', 'na thread do canal')
    drafts.writeDraft('c2', 'no outro')
    drafts.writeDraft('x1', 'na thread do outro')
    expect([...kept.keys()].filter((k) => k.startsWith('tucano-drafts:'))).toEqual(['tucano-drafts:["casa","ana"]:c1', 'tucano-drafts:["casa","ana"]:root', 'tucano-drafts:["casa","ana"]:c2', 'tucano-drafts:["casa","ana"]:x1'])

    emit({ type: 'conversation_removed', id: 'c1' })
    expect(drafts.readDraft('c1')).toBe('')
    expect(drafts.readDraft('root')).toBe('')
    expect(drafts.readDraft('c2')).toBe('no outro')
    expect(drafts.readDraft('x1')).toBe('na thread do outro')

    emit({ type: 'messages_removed', conversationId: 'c2', ids: ['x1'], artifacts: [] })
    expect(drafts.readDraft('x1')).toBe('')
    expect(drafts.readDraft('c2')).toBe('no outro')
  })
})
