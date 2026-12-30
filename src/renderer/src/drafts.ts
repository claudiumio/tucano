// Unsent text, kept on this device so closing or reloading the app doesn't lose it. Text only:
// pictures and files are attached again. Apart by workspace and person, so whoever signs in next
// on the same browser doesn't get it in their fields.
const MAX_KEPT = 100 // oldest-written go first
let scope = ''

export function scopeDrafts(workspace: string | undefined, viewer: string): void {
  scope = `tucano-drafts:${JSON.stringify([workspace ?? '', viewer])}`
}

type Entry = [key: string, text: string]
function entries(): Entry[] {
  if (!scope) return []
  try {
    const value: unknown = JSON.parse(localStorage.getItem(scope) ?? '[]')
    return Array.isArray(value) ? value.filter((e): e is Entry => Array.isArray(e) && typeof e[0] === 'string' && typeof e[1] === 'string') : []
  } catch {
    return []
  }
}

export const readDraft = (key: string): string => entries().find((e) => e[0] === key)?.[1] ?? ''

// Read again on every write: two tabs of the same server must not drop each other's drafts.
export function writeDraft(key: string, text: string): void {
  if (!scope || !key) return
  const was = entries()
  const others = was.filter((e) => e[0] !== key)
  if (!text.trim() && others.length === was.length) return
  const next: Entry[] = text.trim() ? [...others, [key, text]] : others
  try {
    if (next.length) localStorage.setItem(scope, JSON.stringify(next.slice(-MAX_KEPT)))
    else localStorage.removeItem(scope)
  } catch {
    /* Storage may be disabled or full: the draft stays in memory. */
  }
}
