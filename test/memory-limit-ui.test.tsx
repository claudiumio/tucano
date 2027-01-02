import { parseHTML } from 'linkedom'
import { act } from 'react'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLang } from '../src/shared/lang'
import type { Agent, Memory } from '../src/shared/types'
import type { State } from '../src/renderer/src/store'

const { window, document } = parseHTML('<html><body><div id="root"></div></body></html>')
Object.assign(globalThis, { window, document, HTMLElement: window.HTMLElement, Node: window.Node, IS_REACT_ACT_ENVIRONMENT: true })
Object.assign(document, { oninput: null })

const you = { id: 'p1', name: 'Apo' }
const note = (id: string, text: string): Memory => ({ id, scope: 'person:p1', text, state: 'active', origin: 'me', messageIds: [], createdAt: 1, confirmedAt: 1 })
let memories: Memory[] = []
const fake = { memories, agents: [] as Agent[], conversations: [], you, me: you } as unknown as State

vi.mock('../src/renderer/src/store', () => ({
  useStore: (select: (s: State) => unknown) => select(fake),
  addMemory: vi.fn(async () => true),
  agentById: (s: State, id: string) => s.agents.find((a) => a.id === id),
  confirmMemory: () => {},
  decideMemory: () => {},
  editMemory: vi.fn(async () => true),
  forgetMemory: () => {},
  isStale: () => false,
  navigate: () => {},
  purgeMemory: () => {},
  splitForPrompt: (m: Memory[]) => ({ prompt: m, searchable: [] }),
  isTeam: (a: Agent) => !a.archived,
  personScope: (person: { id: string }) => `person:${person.id}`,
  STALE_DAYS: 60
}))
vi.mock('../src/renderer/src/components/Pages', () => ({ Sheet: ({ title, children }: { title: string; children: unknown }) => <section data-title={title}>{children as never}</section> }))
vi.mock('../src/renderer/src/components/ui', () => ({
  AgentAvatar: () => null,
  Icon: () => null,
  ago: () => 'now'
}))

const { addMemory, editMemory } = await import('../src/renderer/src/store')
const { createRoot } = await import('react-dom/client')
const { MemoryPage } = await import('../src/renderer/src/components/Memory')
let root: Root

beforeEach(async () => {
  setLang('en')
  memories = [note('m1', 'Prefers small pull requests.')]
  fake.memories = memories
  root = createRoot(document.getElementById('root')!)
  await act(async () => root.render(<MemoryPage />))
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.innerHTML = '<div id="root"></div>'
  vi.clearAllMocks()
})

const type = async (input: HTMLInputElement | HTMLTextAreaElement, value: string): Promise<void> => {
  const props = Object.entries(input).find(([k]) => k.startsWith('__reactProps'))![1] as { onChange: (e: unknown) => void }
  await act(async () => props.onChange({ target: { value } }))
}
const submit = async (form: Element): Promise<void> => {
  await act(async () => void form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })))
  await act(async () => new Promise((r) => setTimeout(r, 5)))
}
const text = (): string => document.body.textContent ?? ''

describe('memory length limit in the form', () => {
  it('shows a live count and limit, and keeps an oversized draft instead of saving it', async () => {
    const input = document.querySelector('.read-add input') as HTMLInputElement
    await type(input, 'a'.repeat(499))
    expect(text()).toContain('499/500')
    await type(input, 'a'.repeat(501))
    expect(text()).toContain('501/500')
    expect(text()).toContain('Remove 1 character')
    await submit(document.querySelector('.read-add')!)
    expect(addMemory).not.toHaveBeenCalled()
    expect((document.querySelector('.read-add input') as HTMLInputElement).value).toBe('a'.repeat(501))

    await type(input, 'a'.repeat(500))
    await submit(document.querySelector('.read-add')!)
    expect(addMemory).toHaveBeenCalledWith('me', 'a'.repeat(500))
    expect((document.querySelector('.read-add input') as HTMLInputElement).value).toBe('')
  })

  it('counts emoji as one character each', async () => {
    const input = document.querySelector('.read-add input') as HTMLInputElement
    await type(input, '😀'.repeat(500))
    expect(text()).toContain('500/500')
    await submit(document.querySelector('.read-add')!)
    expect(addMemory).toHaveBeenCalledWith('me', '😀'.repeat(500))
  })

  it('saves on Enter and keeps an oversized draft on Enter', async () => {
    const input = document.querySelector('.read-add input') as HTMLInputElement
    const enter = async (): Promise<void> => {
      await act(async () => void input.dispatchEvent(Object.assign(new window.Event('keydown', { bubbles: true, cancelable: true }), { key: 'Enter' })))
      await act(async () => new Promise((r) => setTimeout(r, 5)))
    }
    await type(input, 'a'.repeat(501))
    await enter()
    expect(addMemory).not.toHaveBeenCalled()
    expect(input.value).toBe('a'.repeat(501))
    await type(input, 'a'.repeat(500))
    await enter()
    expect(addMemory).toHaveBeenCalledWith('me', 'a'.repeat(500))
  })

  it('keeps newer text typed while an earlier save is still pending', async () => {
    let done: (ok: boolean) => void = () => {}
    vi.mocked(addMemory).mockImplementationOnce(() => new Promise<boolean>((r) => (done = r)))
    const input = document.querySelector('.read-add input') as HTMLInputElement
    await type(input, 'first')
    await submit(document.querySelector('.read-add')!)
    await type(input, 'second')
    await act(async () => done(true))
    expect((document.querySelector('.read-add input') as HTMLInputElement).value).toBe('second')
  })

  it('keeps the draft when the save fails', async () => {
    vi.mocked(addMemory).mockResolvedValueOnce(false)
    const input = document.querySelector('.read-add input') as HTMLInputElement
    await type(input, 'Prefers small pull requests.')
    await submit(document.querySelector('.read-add')!)
    expect(addMemory).toHaveBeenCalled()
    expect((document.querySelector('.read-add input') as HTMLInputElement).value).toBe('Prefers small pull requests.')
  })

  it('rejects an oversized edit, keeping the editor and the stored memory intact', async () => {
    const edit = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Edit')!
    await act(async () => void edit.dispatchEvent(new window.Event('click', { bubbles: true })))
    const area = document.querySelector('.read-line.is-editing textarea') as HTMLTextAreaElement
    await type(area, 'b'.repeat(501))
    expect(text()).toContain('501/500')
    expect(text()).toContain('Remove 1 character')
    await submit(document.querySelector('.read-line.is-editing')!)
    expect(editMemory).not.toHaveBeenCalled()
    expect((document.querySelector('.read-line.is-editing textarea') as HTMLTextAreaElement).value).toBe('b'.repeat(501))

    await type(area, 'b'.repeat(500))
    await submit(document.querySelector('.read-line.is-editing')!)
    expect(editMemory).toHaveBeenCalledWith('m1', 'b'.repeat(500))
    expect(document.querySelector('.read-line.is-editing')).toBeNull()
  })

  it('saves an edit from the Save button and blocks it while over the limit', async () => {
    const edit = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Edit')!
    await act(async () => void edit.dispatchEvent(new window.Event('click', { bubbles: true })))
    const area = document.querySelector('.read-line.is-editing textarea') as HTMLTextAreaElement
    const save = (): HTMLButtonElement => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Save')! as HTMLButtonElement
    await type(area, 'c'.repeat(501))
    expect(save().disabled).toBe(true)
    await act(async () => void save().dispatchEvent(new window.Event('click', { bubbles: true })))
    expect(editMemory).not.toHaveBeenCalled()
    await type(area, 'c'.repeat(500))
    expect(save().disabled).toBe(false)
    await act(async () => void save().dispatchEvent(new window.Event('click', { bubbles: true })))
    await act(async () => new Promise((r) => setTimeout(r, 5)))
    expect(editMemory).toHaveBeenCalledWith('m1', 'c'.repeat(500))
    expect(document.querySelector('.read-line.is-editing')).toBeNull()
  })

  it('keeps newer edits typed while an earlier save is still pending', async () => {
    let done: (ok: boolean) => void = () => {}
    vi.mocked(editMemory).mockImplementationOnce(() => new Promise<boolean>((r) => (done = r)))
    const edit = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Edit')!
    await act(async () => void edit.dispatchEvent(new window.Event('click', { bubbles: true })))
    const area = document.querySelector('.read-line.is-editing textarea') as HTMLTextAreaElement
    await type(area, 'first')
    await submit(document.querySelector('.read-line.is-editing')!)
    await type(area, 'second')
    await act(async () => done(true))
    expect((document.querySelector('.read-line.is-editing textarea') as HTMLTextAreaElement).value).toBe('second')
  })

  it('keeps the editor open when the edit save fails', async () => {
    vi.mocked(editMemory).mockResolvedValueOnce(false)
    const edit = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Edit')!
    await act(async () => void edit.dispatchEvent(new window.Event('click', { bubbles: true })))
    const area = document.querySelector('.read-line.is-editing textarea') as HTMLTextAreaElement
    await type(area, 'b'.repeat(500))
    await submit(document.querySelector('.read-line.is-editing')!)
    expect(editMemory).toHaveBeenCalled()
    expect((document.querySelector('.read-line.is-editing textarea') as HTMLTextAreaElement).value).toBe('b'.repeat(500))
  })
})
