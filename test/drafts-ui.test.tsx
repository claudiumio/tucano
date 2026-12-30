import { parseHTML } from 'linkedom'
import { act } from 'react'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Conversation } from '../src/shared/types'
import type { State } from '../src/renderer/src/store'

const { window, document } = parseHTML('<!doctype html><html><body><div id="root"></div></body></html>')
const kept = new Map<string, string>()
const localStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k), get length() { return kept.size }, key: (i: number) => [...kept.keys()][i] ?? null }
Object.assign(globalThis, { window, document, localStorage, HTMLElement: window.HTMLElement, Node: window.Node, IS_REACT_ACT_ENVIRONMENT: true, matchMedia: () => ({ matches: false }), ResizeObserver: class { observe(): void {} unobserve(): void {} disconnect(): void {} } })
Object.assign(window, { tucano: {}, localStorage })
Object.assign(document, { oninput: null })

let fake: State
let deliver = true
const { sent } = vi.hoisted(() => ({ sent: [] as unknown[][] }))
vi.mock('../src/renderer/src/store', async (original) => {
  const real = await original<typeof import('../src/renderer/src/store')>()
  return {
    ...real,
    useStore: <T,>(select: (s: State) => T): T => select(fake),
    getState: () => fake,
    voiceStatus: vi.fn(() => new Promise(() => {})),
    typing: vi.fn(),
    sendMessage: async (...args: unknown[]): Promise<boolean> => {
      sent.push(args)
      return deliver
    }
  }
})
const { createRoot } = await import('react-dom/client')
const { Composer, composerDraft } = await import('../src/renderer/src/components/Conversation')
const { readDraft, scopeDrafts, writeDraft } = await import('../src/renderer/src/drafts')
const base = (await vi.importActual<typeof import('../src/renderer/src/store')>('../src/renderer/src/store')).getState()
const dm = (id: string): Conversation => ({ id, kind: 'dm', name: id, members: [] }) as unknown as Conversation

let root: Root
let seq = 0
beforeEach(() => {
  seq++
  kept.clear()
  deliver = true
  sent.length = 0
  scopeDrafts('casa', 'ana')
  fake = { ...base, ready: true, people: [{ id: 'ana', name: 'Ana', role: 'owner', about: '' }], you: 'ana', agents: [], conversations: ['c1', 'c2'].map(dm), messages: {}, settings: {} } as unknown as State
  root = createRoot(document.getElementById('root')!)
})
afterEach(async () => {
  await act(async () => root.unmount())
})

const open = async (conversationId: string, threadId?: string): Promise<void> => {
  await act(async () => root.render(<Composer conversationId={conversationId} {...(threadId ? { threadId } : {})} members={[]} placeholder="Mensagem" />))
}

const focusField = async (): Promise<void> => {
  const field = document.querySelector('textarea')!
  const proto = window.HTMLTextAreaElement.prototype as unknown as { attachEvent?: () => void; detachEvent?: () => void }
  proto.attachEvent ??= () => {}
  proto.detachEvent ??= () => {}
  await act(async () => {
    field.dispatchEvent(new window.Event('focusin', { bubbles: true }))
  })
}

const type = async (text: string): Promise<void> => {
  const field = document.querySelector('textarea') as unknown as { value: string; dispatchEvent: (e: unknown) => boolean }
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype as object, 'value')?.set
  await focusField()
  await act(async () => {
    if (setter) setter.call(field, text)
    else field.value = text
    field.dispatchEvent(new window.Event('input', { bubbles: true }))
  })
}

const pressEnter = async (): Promise<void> => {
  const field = document.querySelector('textarea')!
  const e = new window.Event('keydown', { bubbles: true, cancelable: true })
  Object.assign(e, { key: 'Enter', shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, isComposing: false, preventDefault: () => {} })
  await act(async () => {
    field.dispatchEvent(e)
    await Promise.resolve()
  })
}

describe('the message field keeps its draft', () => {
  it('brings back the text kept for this conversation or thread, and nothing from another one', async () => {
    const c1 = `c1-${seq}`
    const c2 = `c2-${seq}`
    const m1 = `m1-${seq}`
    writeDraft(c1, 'rascunho salvo')
    writeDraft(m1, 'na thread')
    await open(c1)
    expect(composerDraft(c1)).toBe('rascunho salvo')
    expect(document.querySelector('.composer__mirror')!.textContent!.trim()).toBe('rascunho salvo')
    await open(c2)
    expect(composerDraft(c2)).toBe('')
    expect(document.querySelector('.composer__mirror')!.textContent!.trim()).toBe('')
    await open(c2, m1)
    expect(composerDraft(m1)).toBe('na thread')
    expect(document.querySelector('.composer__mirror')!.textContent!.trim()).toBe('na thread')
    await type('resposta na thread')
    expect(readDraft(m1)).toBe('resposta na thread')
    expect(readDraft(c2)).toBe('')
    expect(readDraft(c1)).toBe('rascunho salvo')
  })

  it('writes what is typed for its own key, and removes it when erased', async () => {
    const c1 = `c1-${seq}`
    const c2 = `c2-${seq}`
    await open(c1)
    await type('oi')
    expect(readDraft(c1)).toBe('oi')
    expect(readDraft(c2)).toBe('')
    await type('oi, tudo?')
    expect(readDraft(c1)).toBe('oi, tudo?')
    await type('   ')
    expect(readDraft(c1)).toBe('')
    expect(kept.get('tucano-drafts:["casa","ana"]:' + c1)).toBeUndefined()
  })

  it('clears the kept text after a successful send, and keeps it when the send fails', async () => {
    const c1 = `c1-${seq}`
    await open(c1)
    deliver = false
    await type('nao saiu')
    await pressEnter()
    expect(sent).toHaveLength(1)
    expect(readDraft(c1)).toBe('nao saiu')
    deliver = true
    await pressEnter()
    expect(sent).toHaveLength(2)
    expect(readDraft(c1)).toBe('')
    expect(composerDraft(c1)).toBe('')
    expect(document.querySelector('.composer__mirror')!.textContent!.trim()).toBe('')
  })

  it('sees a kept draft before the field opens, so a prefill does not write over it', async () => {
    const key = `prefill-${seq}`
    writeDraft(key, 'ja estava aqui')
    expect(composerDraft(key)).toBe('ja estava aqui')
    expect(readDraft(key)).toBe('ja estava aqui')
  })
})
