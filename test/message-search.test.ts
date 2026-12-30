// Searching the messages from ⌘K. Only in the conversations the person reaches and only what they see of
// them (the history's rule: People.pageFor): someone else's closed channel, another person's DM and what came
// before someone joined a channel don't show. Ported from the redesign Lucas Cappellanes sent.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { Db, SEARCH_BATCH_ROWS, SEARCH_SCAN_ROWS } from '../src/core/db'
import { People } from '../src/core/people'
import { SearchGate, searchMessages, snippetOf } from '../src/core/message-search'
import type { Agent, Message, Person } from '../src/shared/types'

const agent = (id: string): Agent => ({ id, name: id === 'lia' ? 'Lia' : id, handle: id, role: '', color: 'sky', instructions: '', modelId: 'sonnet', effort: 'low', limit: 1_000_000, used: 0, grants: {}, memory: 'auto', computer: false, archived: false })
function team(): { db: Db; people: People; ana: Person; bia: Person } {
  const db = new Db(':memory:')
  db.renamePerson(db.ownerId(), 'Ana')
  const people = new People(db)
  const ana = db.owner()
  const r = people.join(people.createInvite(ana, { role: 'member' }).code, 'Bia')
  if (!('person' in r)) throw new Error(r.error)
  db.saveAgent(agent('lia'))
  return { db, people, ana, bia: r.person }
}
let n = 0
const say = (db: Db, conversationId: string, text: string, author: Message['author'], at = Date.now() + n++): Message => {
  const m: Message = { id: `m${n++}`, conversationId, author, text, at }
  db.saveMessage(m)
  return m
}

describe('searching the messages', () => {
  it('limits a conversation search before ranking and still checks membership', async () => {
    const { db, people, ana, bia } = team()
    for (const id of ['a', 'b']) {
      db.createConversation({ id, kind: 'channel', name: id, members: ['lia'], createdBy: ana.id })
      say(db, id, 'girassol', { kind: 'person', id: ana.id })
    }
    db.setChannelPeople('a', [ana.id])
    expect((await searchMessages(db, people, ana, 'girassol', 1, 'a')).map((h) => h.conversationId)).toEqual(['a'])
    expect(await searchMessages(db, people, bia, 'girassol', 1, 'a')).toEqual([])
    expect(await searchMessages(db, people, ana, 'girassol', 1, 'missing')).toEqual([])
  })

  it('finds the text, with the words around it, who wrote it and where', async () => {
    const { db, people, ana } = team()
    db.createConversation({ id: 'g', kind: 'channel', name: 'geral', members: ['lia'] })
    const m = say(db, 'g', 'O fechamento do dia saiu com o relatório do ETF de bitcoin anexado.', { kind: 'agent', id: 'lia' })
    say(db, 'g', 'nada a ver', { kind: 'person', id: ana.id })
    const hits = await searchMessages(db, people, ana, 'etf de bitcoin')
    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({ conversationId: 'g', messageId: m.id, where: '#geral', author: 'Lia' })
    expect(hits[0]!.snippet).toContain('ETF de bitcoin')
  })

  it('ignores accents and case, like the rest of ⌘K', async () => {
    const { db, people, ana } = team()
    db.createConversation({ id: 'g', kind: 'channel', name: 'geral', members: ['lia'] })
    say(db, 'g', 'O último relatório das Ações saiu.', { kind: 'agent', id: 'lia' })
    for (const q of ['último', 'Último', 'ULTIMO', 'ultimo', 'relatorio', 'RELATÓRIO', 'AÇÕES', 'acoes']) expect((await searchMessages(db, people, ana, q)).map((h) => h.snippet), q).toEqual(['O último relatório das Ações saiu.'])
  })

  it('centres the snippet on what was found, even searched without accents', () => {
    const long = `${'a'.repeat(200)} o relatório final ${'b'.repeat(200)}`
    expect(snippetOf(long, 'RELATORIO')).toContain('o relatório final')
  })

  it('shows neither someone else\'s closed channel nor what came before the person joined', async () => {
    const { db, people, ana, bia } = team()
    db.createConversation({ id: 'secreto', kind: 'channel', name: 'diretoria', members: ['lia'], createdBy: ana.id })
    db.setChannelPeople('secreto', [ana.id])
    say(db, 'secreto', 'salário do time', { kind: 'person', id: ana.id })
    expect(await searchMessages(db, people, bia, 'salário')).toEqual([])
    expect(await searchMessages(db, people, ana, 'salário')).toHaveLength(1)
  })

  it('finds nothing under 2 letters and caps the hits', async () => {
    const { db, people, ana } = team()
    db.createConversation({ id: 'g', kind: 'channel', name: 'geral', members: ['lia'] })
    for (let i = 0; i < 40; i++) say(db, 'g', `relatório ${i}`, { kind: 'agent', id: 'lia' })
    expect(await searchMessages(db, people, ana, 'r')).toEqual([])
    expect((await searchMessages(db, people, ana, 'relatório')).length).toBeLessThanOrEqual(20)
  })

  it('reads % and _ as letters, not wildcards', async () => {
    const { db, people, ana } = team()
    db.createConversation({ id: 'g', kind: 'channel', name: 'geral', members: ['lia'] })
    say(db, 'g', 'subiu 5% hoje', { kind: 'agent', id: 'lia' })
    say(db, 'g', 'subiu 50 hoje', { kind: 'agent', id: 'lia' })
    expect((await searchMessages(db, people, ana, '5%')).map((h) => h.snippet)).toEqual(['subiu 5% hoje'])
  })
})

describe('searching the messages: what the security review asked for', () => {
  it('does not name an agent a restricted person does not see', async () => {
    const { db, people, ana } = team()
    db.saveAgent(agent('sec'))
    db.createConversation({ id: 'g', kind: 'channel', name: 'geral', members: ['lia'] }) // sec responde ali sem ser membro (um pedido passado a ele)
    const r = people.join(people.createInvite(ana, { role: 'member', access: { mode: 'picked', sectors: [], agents: ['lia'], channels: ['g'] } }).code, 'Carl')
    if (!('person' in r)) throw new Error(r.error)
    say(db, 'g', 'plano secreto do trimestre', { kind: 'agent', id: 'sec' })
    const hits = await searchMessages(db, people, r.person, 'plano secreto')
    for (const h of hits) expect(h.author).not.toBe('sec')
    expect((await searchMessages(db, people, ana, 'plano secreto'))[0]?.author).toBe('sec')
  })

  it('shows a channel by its chosen label', async () => {
    const { db, people, ana } = team()
    db.createConversation({ id: 'g', kind: 'channel', name: 'fechamento-do-dia', members: ['lia'] })
    db.setLabel('g', 'Fechamento do dia')
    say(db, 'g', 'fechou em alta', { kind: 'agent', id: 'lia' })
    expect((await searchMessages(db, people, ana, 'fechou'))[0]?.where).toBe('#Fechamento do dia')
  })

  it('does not read the whole history: only the last months', async () => {
    const { db, people, ana } = team()
    db.createConversation({ id: 'g', kind: 'channel', name: 'geral', members: ['lia'] })
    say(db, 'g', 'mensagem antiga de 2025', { kind: 'agent', id: 'lia' }, Date.now() - 400 * 86_400_000)
    say(db, 'g', 'mensagem nova', { kind: 'agent', id: 'lia' })
    expect((await searchMessages(db, people, ana, 'mensagem')).map((h) => h.snippet)).toEqual(['mensagem nova'])
  })
  it('signs a routine\'s message with the routine\'s name, not "Tucano"', async () => {
    const { db, people, ana } = team()
    db.createConversation({ id: 'g', kind: 'channel', name: 'geral', members: ['lia'] })
    const m: Message = { id: `m${n++}`, conversationId: 'g', author: { kind: 'routine', id: 'r1' }, text: 'resumo da manhã pronto', at: Date.now() + n++, routine: { name: 'Resumo da manhã', scheduledAt: Date.now(), late: false } }
    db.saveMessage(m)
    expect((await searchMessages(db, people, ana, 'resumo da manhã'))[0]?.author).toBe('Resumo da manhã')
  })
})

// The query and fold searchMessages had before it read the table in batches.
const previousIds = (raw: DatabaseSync, q: string, conversationIds: string[], limit: number, since = 0, scan = SEARCH_SCAN_ROWS): string[] => {
  const bare = q.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  const like = `%${bare.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
  const rows = raw
    .prepare(
      `SELECT m.id AS id FROM (
         SELECT rowid AS r, at FROM messages WHERE conversation_id IN (SELECT value FROM json_each(?)) AND at > ? ORDER BY at DESC LIMIT ?
       ) AS recent CROSS JOIN messages m ON m.rowid = recent.r
       WHERE tucano_fold(m.text) LIKE ? ESCAPE '\\' ORDER BY recent.at DESC LIMIT ?`
    )
    .all(JSON.stringify(conversationIds), since, scan, like, limit) as { id: string }[]
  return rows.map((r) => r.id)
}

describe('searching the messages: while the core keeps running', () => {
  it('does not follow a saved rowid to another message after a delete and insert', async () => {
    const { db, ana } = team()
    db.createConversation({ id: 'g', kind: 'channel', name: 'geral', members: ['lia'] })
    db.createConversation({ id: 'other', kind: 'channel', name: 'outro', members: ['lia'], createdBy: ana.id })
    const base = Date.now() - 10_000
    db.tx(() => {
      for (let i = 0; i < SEARCH_BATCH_ROWS; i++) db.saveMessage({ id: `pad-${i}`, conversationId: 'g', author: { kind: 'agent', id: 'lia' }, text: `palha ${i}`, at: base + i })
      db.saveMessage({ id: 'target', conversationId: 'g', author: { kind: 'agent', id: 'lia' }, text: 'segredo antigo', at: base - 1_000 })
    })
    const raw = (db as unknown as { db: DatabaseSync }).db
    const targetRow = raw.prepare("SELECT rowid AS r FROM messages WHERE id = 'target'").get() as { r: number }
    const pending = db.searchMessages('segredo', ['g'], 10, 0, SEARCH_BATCH_ROWS * 2)
    db.deleteMessages(['target'])
    db.saveMessage({ id: 'other-secret', conversationId: 'other', author: { kind: 'agent', id: 'lia' }, text: 'segredo no outro', at: base + SEARCH_BATCH_ROWS + 1 })
    expect((raw.prepare("SELECT rowid AS r FROM messages WHERE id = 'other-secret'").get() as { r: number }).r).toBe(targetRow.r)
    expect(await pending).toEqual([])
    expect((await db.searchMessages('segredo', ['other'], 10, 0)).map((m) => m.id)).toEqual(['other-secret'])
  })

  it('does not show a message after the person loses the channel during the search', async () => {
    const { db, people, ana, bia } = team()
    db.createConversation({ id: 'private', kind: 'channel', name: 'private', members: ['lia'], createdBy: ana.id })
    db.setChannelPeople('private', [ana.id, bia.id])
    const base = Date.now() - 10_000
    db.tx(() => {
      for (let i = 0; i < SEARCH_BATCH_ROWS; i++) db.saveMessage({ id: `pad-${i}`, conversationId: 'private', author: { kind: 'agent', id: 'lia' }, text: `nada ${i}`, at: base + i })
      db.saveMessage({ id: 'alvo', conversationId: 'private', author: { kind: 'agent', id: 'lia' }, text: 'alvo privado', at: base - 1_000 })
    })
    const pending = searchMessages(db, people, bia, 'alvo', 10, 'private')
    db.setChannelPeople('private', [ana.id])
    expect(await pending).toEqual([])
    expect((await searchMessages(db, people, ana, 'alvo', 10, 'private')).map((h) => h.messageId)).toEqual(['alvo'])
  })
})

describe('searching the messages: folded text is kept with the message', () => {
  it('keeps the fold on save, edit and version swap, and reads older rows without it', async () => {
    const { db, people, ana } = team()
    db.createConversation({ id: 'g', kind: 'channel', name: 'geral', members: ['lia'] })
    const m = say(db, 'g', 'Último relatório', { kind: 'person', id: ana.id })
    const raw = (db as unknown as { db: DatabaseSync }).db
    const foldOf = (id: string): string | null => (raw.prepare('SELECT text_fold FROM messages WHERE id = ?').get(id) as { text_fold: string | null }).text_fold
    expect(foldOf(m.id)).toBe('ultimo relatorio')
    db.editMessage(m.id, 'Ações novas', Date.now())
    expect(foldOf(m.id)).toBe('acoes novas')
    db.swapVersion(m.id, [], [], { text: 'Outra versão' }, Date.now())
    expect(foldOf(m.id)).toBe('outra versao')
    db.swapVersion(m.id, [], [], { n: 1 }, Date.now())
    expect(foldOf(m.id)).toBe('acoes novas')
    expect((await db.searchMessages('acoes', ['g'], 10, 0)).map((x) => x.id)).toEqual([m.id])
    raw.prepare("INSERT INTO messages (id, conversation_id, author_kind, author_id, text, at) VALUES ('raw', 'g', 'agent', 'lia', 'Relatório cru', ?)").run(Date.now())
    expect(foldOf('raw')).toBeNull()
    expect((await db.searchMessages('relatorio', ['g'], 10, 0)).map((x) => x.id)).toEqual(['raw'])
  })

  it('fills the fold of messages from a database that did not have the column', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tucano-search-fold-'))
    const file = join(dir, 'tucano.db')
    try {
      const first = new Db(file)
      first.createConversation({ id: 'g', kind: 'channel', name: 'geral', members: [] })
      first.saveMessage({ id: 'old', conversationId: 'g', author: { kind: 'person', id: first.ownerId() }, text: 'Último relatório', at: Date.now() })
      first.close()
      const raw = new DatabaseSync(file)
      raw.exec('ALTER TABLE messages DROP COLUMN text_fold')
      raw.close()
      const upgraded = new Db(file)
      expect((upgraded as unknown as { db: DatabaseSync }).db.prepare("SELECT text_fold FROM messages WHERE id = 'old'").get()).toEqual({ text_fold: 'ultimo relatorio' })
      expect((await upgraded.searchMessages('ultimo', ['g'], 10, 0)).map((x) => x.id)).toEqual(['old'])
      upgraded.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('searching the messages: it does not hold the core up', () => {
  it('the database reads only the newest messages (a cap on rows), not the whole history', async () => {
    const { db } = team()
    db.createConversation({ id: 'g', kind: 'channel', name: 'geral', members: ['lia'] })
    const base = Date.now() - 10_000
    say(db, 'g', 'agulha antiga', { kind: 'agent', id: 'lia' }, base)
    for (let i = 1; i <= 5; i++) say(db, 'g', `palha ${i}`, { kind: 'agent', id: 'lia' }, base + i)
    expect(await db.searchMessages('agulha', ['g'], 10, 0, 5)).toEqual([])
    expect((await db.searchMessages('agulha', ['g'], 10, 0, 6)).map((m) => m.text)).toEqual(['agulha antiga'])
    expect((await db.searchMessages('palha', ['g'], 2, 0, 5)).map((m) => m.text)).toEqual(['palha 5', 'palha 4'])
  })

  it('finds the same messages, in the same order, as the previous SQL fold across batches', async () => {
    const { db, people, ana } = team()
    db.createConversation({ id: 'g', kind: 'channel', name: 'geral', members: ['lia'] })
    const base = Date.now() - 500_000
    const texts = ['Relatório das Ações', 'relatorio simples', '5% de alta', 'subiu 50%', 'a_b e a\\b', 'sem relação', '✅ pronto', 'outra linha']
    const total = SEARCH_BATCH_ROWS * 2 + 37
    db.tx(() => {
      for (let i = 0; i < total; i++) {
        const m: Message = { id: `extra-${String(total - i).padStart(4, '0')}`, conversationId: 'g', author: { kind: 'agent', id: 'lia' }, text: `${texts[i % texts.length]} #${i}`, at: base + i }
        db.saveMessage(m)
      }
    })
    const raw = (db as unknown as { db: DatabaseSync }).db
    raw.function('tucano_fold', { deterministic: true }, (t: unknown) => (typeof t === 'string' ? t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase() : t) as string | null)
    const since = base - 1
    for (const q of ['relatorio', 'RELATÓRIO', 'acoes', 'AÇÕES', '5%', 'a_b', 'a\\b', 'nada']) {
      const expected = previousIds(raw, q, ['g'], 12, since)
      expect((await db.searchMessages(q, ['g'], 12, since)).map((m) => m.id), q).toEqual(expected)
    }
    const window = Date.now() - 180 * 86_400_000
    expect((await searchMessages(db, people, ana, 'relatório', 3)).map((h) => h.messageId)).toEqual(previousIds(raw, 'RELATÓRIO', ['g'], 3, window))
  })

  it('lets other work run while it scans a long history', async () => {
    const { db, people, ana } = team()
    db.createConversation({ id: 'g', kind: 'channel', name: 'geral', members: ['lia'] })
    const base = Date.now() - 500_000
    db.tx(() => {
      for (let i = 0; i < SEARCH_BATCH_ROWS * 3; i++) {
        const m: Message = { id: `batch-${String(SEARCH_BATCH_ROWS * 3 - i).padStart(4, '0')}`, conversationId: 'g', author: { kind: 'agent', id: 'lia' }, text: `mensagem ${i}`, at: base + i }
        db.saveMessage(m)
      }
    })
    let turns = 0
    let live = true
    const spin = (): void => {
      if (!live) return
      turns++
      setImmediate(spin)
    }
    setImmediate(spin)
    const hits = await searchMessages(db, people, ana, 'nao existe')
    live = false
    expect(hits).toEqual([])
    expect(turns).toBeGreaterThan(0)
  })

  it('held back by the same person\'s gap, it rejects busy (never an empty list)', async () => {
    let t = 1_000
    const gate = new SearchGate(250, () => t)
    expect(await gate.run('ana', () => ['achou'])).toEqual(['achou'])
    t += 100
    await expect(gate.run('ana', () => ['achou'])).rejects.toThrow(/^busy$/)
    t += 200
    expect(await gate.run('ana', () => ['achou'])).toEqual(['achou'])
  })

  it('one search at a time in the whole core: someone else waits too', async () => {
    let t = 1_000
    const gate = new SearchGate(250, () => t)
    // Called from inside another (running): held back for anyone.
    expect(await gate.run('ana', async () => { try { await gate.run('bia', () => 1); return 'entrou' } catch (e) { return (e as Error).message } })).toBe('busy')
    // A 400 ms search leaves the core free for another 400 ms before the next one, anyone's.
    t += 1_000
    await gate.run('ana', async () => { await Promise.resolve(); t += 400 })
    t += 100
    await expect(gate.run('bia', () => 1)).rejects.toThrow('busy')
    t += 301
    expect(await gate.run('bia', () => 1)).toBe(1)
  })

  it('an error inside the search does not leave the gate shut', async () => {
    let t = 1_000
    const gate = new SearchGate(250, () => t)
    await expect(gate.run('ana', () => { throw new Error('falhou') })).rejects.toThrow('falhou')
    t += 10
    expect(await gate.run('bia', () => 2)).toBe(2)
  })
})
