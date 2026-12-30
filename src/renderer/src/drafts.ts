// Unsent text, kept on this device so closing or reloading the app doesn't lose it. Text only:
// pictures and files are attached again. Apart by workspace and person, so whoever signs in next
// on the same browser doesn't get it in their fields.
const MAX_KEPT = 100 // oldest-added go first
let scope = ''

export function scopeDrafts(workspace: string | undefined, viewer: string): void {
  scope = `tucano-drafts:${JSON.stringify([workspace ?? '', viewer])}:`
}

export function readDraft(key: string): string {
  if (!scope || !key) return ''
  try { return localStorage.getItem(scope + key) ?? '' } catch { return '' }
}

export function writeDraft(key: string, text: string): void {
  if (!scope || !key) return
  try {
    const full = scope + key
    if (!text.trim()) return void localStorage.removeItem(full)
    if (localStorage.getItem(full) === text) return
    localStorage.setItem(full, text)
    const keys: string[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const kept = localStorage.key(i)
      if (kept?.startsWith(scope) && kept !== full) keys.push(kept)
    }
    for (const gone of keys.slice(0, Math.max(0, keys.length - (MAX_KEPT - 1)))) localStorage.removeItem(gone)
  } catch { /* Storage may be disabled or full: the draft stays in memory. */ }
}
