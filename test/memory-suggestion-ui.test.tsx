// A pending suggestion over a memory that changed shows the current value and only applies on an
// explicit new decision, instead of silently replacing the edit.
import { parseHTML } from 'linkedom'
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setLang } from '../src/shared/lang'
import type { Memory } from '../src/shared/types'
import type { State } from '../src/renderer/src/store'

const { window, document } = parseHTML('<html><body><div id="root"></div></body></html>')
Object.assign(globalThis, { window, document, HTMLElement: window.HTMLElement, Node: window.Node, IS_REACT_ACT_ENVIRONMENT: true })
Object.assign(document, { oninput: null })

const you = 'p1'
const me = { name: 'Apo', initials: 'A' }
const note = (id: string, text: string, state: Memory['state'] = 'active'): Memory => ({ id, scope: 'person:p1', text, state, origin: 'me', messageIds: [], createdAt: 1, confirmedAt: 1 })
const base: Memory[] = [{ ...note('m1', 'Delivery is at 12pm'), rev: 'r12' }, { ...note('m2', 'Delivery is at 10am', 'pending'), replaces: 'm1', replacesRev: 'r9' }]
let memories: Memory[] = base

vi.mock('../src/renderer/src/store', async (original) => {
  const real = await original<typeof import('../src/renderer/src/store')>()
  return {
    ...real,
    useStore: <T,>(select: (s: State) => T): T => select({ ...real.getState(), memories, agents: [], conversations: [], you, me }),
    decideMemory: vi.fn()
  }
})
vi.mock('../src/renderer/src/components/Pages', () => ({ Sheet: ({ title, children }: { title: string; children: unknown }) => <section data-title={title}>{children as never}</section> }))
vi.mock('../src/renderer/src/components/ui', () => ({
  AgentAvatar: () => null,
  Icon: () => null,
  ago: () => 'now'
}))

const { decideMemory } = await import('../src/renderer/src/store')
const { createRoot } = await import('react-dom/client')
const { MemoryPage } = await import('../src/renderer/src/components/Memory')
let root: ReturnType<typeof createRoot>

beforeEach(() => {
  setLang('pt')
  memories = base
  root = createRoot(document.getElementById('root')!)
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.clearAllMocks()
  document.body.innerHTML = '<div id="root"></div>'
})

const click = async (el: Element): Promise<void> => {
  await act(async () => el.dispatchEvent(new window.Event('click', { bubbles: true })))
}
const button = (label: string): Element => {
  const b = [...document.querySelectorAll('button')].find((x) => x.textContent?.trim() === label)
  if (!b) throw new Error(`no button "${label}"`)
  return b
}

it('shows the current value and needs a new decision to use the suggestion', async () => {
  await act(async () => root.render(<MemoryPage />))
  await click(button('Revisar'))
  expect(document.body.textContent).toContain('A memória original mudou ou não está mais ativa.')
  expect(document.body.textContent).toContain('Atual: Delivery is at 12pm')

  await click(button('Usar esta sugestão'))
  expect(decideMemory).toHaveBeenCalledWith('m2', true, true)
  await click(button('Manter a atual'))
  expect(decideMemory).toHaveBeenCalledWith('m2', false)
})

it('shows the current value at the end of a longer replacement chain', async () => {
  memories = [
    note('a', 'Delivery is at 9am', 'archived'),
    { ...note('b', 'Delivery is at 10am', 'archived'), replaces: 'a' },
    { ...note('d', 'Delivery is at 11am'), replaces: 'b' },
    { ...note('p', 'Delivery is at 12pm', 'pending'), replaces: 'a', replacesRev: 'r9' }
  ]
  await act(async () => root.render(<MemoryPage />))
  await click(button('Revisar'))
  expect(document.body.textContent).toContain('Atual: Delivery is at 11am')
})
