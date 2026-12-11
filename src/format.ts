// Card ⇄ note. Pure functions (no Obsidian imports), so they run in tests too.
//
// A card note:
//   ---
//   bh_id: <card id>            (never edit)
//   bh_board: <board id>
//   bh_updated: <dateLastActivity when last synced>
//   name: <exact card name>     (only when the file name can't hold it)
//   list: "[[BoardHydra/My board/Lists/To do|To do]]"   (links the card to its list note)
//   tags: [bh/Bug, idea]       (bh/... tags are the card's labels; other tags are yours and stay put)
//   members: ["[[Sam Lee]]"]
//   start: 2026-11-20T15:00:00Z
//   due: 2026-11-21T17:00:00Z
//   done: false
//   pinned: true                (only on a pinned card, which stays at the top of its list; `pinned: false` unpins it)
//   new_labels: [{ name: High priority, color: orange }]   (optional: name and color for a bh/ tag the board lacks)
//   Priority: High              (one property per custom field of the board, by the field's name)
//   bh_fields: [Priority]       (which properties are fields, so renamed or deleted ones can be removed)
//   waits_for: ["[[Other card]]"]   (cards this one waits for)
//   signoff: true               (only on a card that needs every member's sign-off)
//   bh_signed_off: ["[[Sam Lee]]"]  (who has signed; read-only)
//   bh_drive: [https://…]       (Google Drive files on the card; read-only)
//   bh_commits: [https://…]     (pinned GitHub commits; read-only)
//   ---
//   <description>
//
//   ## Checklist: <name>
//   - [ ] item
//     - [x] sub-item
//
//   ## Links
//   - [title](https://…)

import type { BHCard, BHCheckItem, BHChecklist, BHCloudFile, BHCommit, BHDep, BHField, BHLabel, BHLink, BHList, BHMember, BHNote, CardPatch } from './types'

export interface Yaml {
  parse(s: string): unknown
  stringify(o: unknown): string
}

export interface BoardCtx {
  lists: BHList[]
  labels: BHLabel[]
  members: BHMember[]
  /** wiki link for a list's note; without it the list is written by name */
  listLink?: (l: BHList) => string
  fields?: BHField[]
  deps?: BHDep[]
  /** wiki link (or name) for a card, to write what a card waits for */
  cardLink?: (cardId: string) => string | undefined
  /** the card a link target or a name points at */
  findCard?: (target: string) => string | undefined
  cloudFiles?: BHCloudFile[]
  commits?: BHCommit[]
}

/** Tag prefix for labels. Tags without it belong to the user. */
export const TAG_PREFIX = 'bh/'

/** Frontmatter keys the plugin writes; everything else in a note's frontmatter is the user's and is kept. */
// `archived` is set on notes in _archive/; a live card's note drops it (the card was restored)
// `new_labels` only asks for labels to be made; it's dropped once they exist
const OWN_KEYS = new Set(['bh_id', 'bh_board', 'bh_updated', 'name', 'list', 'labels', 'tags', 'members', 'start', 'due', 'done', 'pinned', 'archived', 'new_labels',
  'waits_for', 'signoff', 'bh_signed_off', 'bh_drive', 'bh_commits', 'bh_fields'])

// ---------- custom fields: one property each, under the field's name ----------

// a field with one of these names gets "(field)" added, so it can't collide with the plugin's or Obsidian's own
const RESERVED = new Set([...OWN_KEYS, 'aliases', 'alias', 'tag', 'cssclasses', 'cssclass'])

/** The property each of a board's fields is written under, in board order. */
export function fieldKeys(fields: BHField[] = []): { field: BHField; key: string }[] {
  const used = new Set<string>()
  return [...fields].sort((a, b) => a.pos - b.pos).map((field) => {
    const base = field.name.trim() || 'Field'
    let key = RESERVED.has(base.toLowerCase()) ? `${base} (field)` : base
    for (let n = 2; used.has(key.toLowerCase()); n++) key = `${base} (${n})`
    used.add(key.toLowerCase())
    return { field, key }
  })
}

/** A card's value as the note shows it; an unset field is empty (a tick box: false). */
export function fieldToNote(field: BHField, value: unknown): string | number | boolean {
  if (field.kind === 'checkbox') return value === true
  if (field.kind === 'number') return typeof value === 'number' ? value : ''
  if (typeof value !== 'string') return ''
  return field.kind === 'select' ? field.options?.find((o) => o.id === value)?.name ?? '' : value
}

/** What a property asks the field to be (null = no value), or why it can't be. */
export function fieldFromNote(field: BHField, raw: unknown): { value: unknown; error?: string } {
  const v: unknown = Array.isArray(raw) ? raw.flat(2).join(', ') : raw
  const bad = (what: string) => ({ value: null, error: `“${field.name}” needs ${what}` })
  if (v === null || v === undefined || v === '') return { value: null }
  if (field.kind === 'checkbox') {
    const b = asBool(v)
    return b === undefined ? bad('true or false') : { value: b || null }
  }
  if (field.kind === 'number') {
    const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN
    return Number.isFinite(n) ? { value: n } : bad('a number')
  }
  const text = v instanceof Date ? v.toISOString().slice(0, 10) : typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v).trim() : ''
  if (!text) return { value: null }
  if (field.kind === 'date') return /^\d{4}-\d{2}-\d{2}$/.test(text) ? { value: text } : bad('a date like 2026-11-30')
  if (field.kind === 'select') {
    const name = unlink(text)
    const option = field.options?.find((o) => o.name === name) ?? field.options?.find((o) => lc(o.name) === lc(name))
    return option ? { value: option.id } : bad(`one of: ${(field.options ?? []).map((o) => o.name).join(', ')}`)
  }
  return { value: text }
}

// ---------- what a card waits for ----------

/** The cards to start and stop waiting for, so the card matches the note's `waits_for`. A missing property changes nothing. */
export function depChanges(parsed: ParsedNote, card: BHCard | null, ctx: BoardCtx): { add: string[]; remove: string[]; warnings: string[] } {
  if (!('waits_for' in parsed.fm)) return { add: [], remove: [], warnings: [] }
  const raw: unknown = parsed.fm.waits_for
  const entries: unknown[] = Array.isArray(raw) ? raw : typeof raw === 'string' && raw.trim() ? [raw] : []
  const current = card ? (ctx.deps ?? []).filter((d) => d.idCard === card.id).map((d) => d.idBlocker) : []
  const wanted: string[] = []
  const warnings: string[] = []
  for (const e of entries) {
    const target = linkTarget(e)
    if (!target) continue
    const id = ctx.findCard?.(target)
    if (!id) warnings.push(`No card on this board matches “${target}”`)
    else if (id !== card?.id && !wanted.includes(id)) wanted.push(id)
  }
  // with a link that can't be matched, nothing is taken away: it may be the very card that's already there
  const remove = warnings.length ? [] : current.filter((id) => !wanted.includes(id))
  return { add: wanted.filter((id) => !current.includes(id)), remove, warnings }
}

/** Label colors anyone can use (the others are unlocked in BoardHydra's Shop). */
export const LABEL_COLORS = ['green', 'yellow', 'orange', 'red', 'purple', 'blue', 'sky', 'lime', 'pink', 'black']

/** A color for a new label: the first free one the board doesn't use yet, else the next in turn. */
export function pickLabelColor(labels: BHLabel[]): string {
  const used = new Set(labels.map((l) => l.color))
  return LABEL_COLORS.find((c) => !used.has(c)) ?? LABEL_COLORS[labels.length % LABEL_COLORS.length]
}

const CHECKLIST = '## Checklist: '
const LINKS = '## Links'

/** A file name that works on every OS and in wiki links. */
export function safeName(name: string): string {
  const s = name.replace(/[\\/:*?"<>|#^[\]]/g, '-').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 100).trim()
  return s || 'Untitled'
}

/**
 * The folder name a board should have after it was renamed in BoardHydra, or null to keep the current one: the name
 * is the same apart from case (file names ignore case on Windows and macOS), or something in the root folder
 * already has it. `taken` is every name there (folders, and notes without .md), the board's own included.
 */
export function folderRename(current: string, boardName: string, taken: string[]): string | null {
  const want = safeName(boardName)
  const low = want.toLowerCase()
  if (!current || low === current.toLowerCase()) return null
  return taken.some((n) => n.toLowerCase() === low) ? null : want
}

/** `path` after the folder `from` was renamed to `to` (unchanged when it isn't inside it) */
export function moveUnder(path: string, from: string, to: string): string {
  if (path === from) return to
  return path.startsWith(from + '/') ? to + path.slice(from.length) : path
}

export function splitFrontmatter(text: string): { fm: string | null; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text)
  if (!m) return { fm: null, body: text }
  return { fm: m[1], body: text.slice(m[0].length) }
}

function labelName(l: BHLabel): string {
  return l.name || l.color || 'label'
}

/** A label as an Obsidian tag: no spaces, only letters, digits, _ and -. */
export function labelTag(l: BHLabel): string {
  const t = labelName(l).trim().replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/-+/g, '-').replace(/^-|-$/g, '')
  return TAG_PREFIX + (t || 'label')
}

/** "[[path|alias]]" -> alias (or the path's last part); plain text stays as it is. */
export function unlink(v: string): string {
  const m = /^\s*\[\[([^\]|]+)(?:\|([^\]]+))?\]\]\s*$/.exec(v)
  if (!m) return v.trim()
  return (m[2] ?? m[1].split('/').pop() ?? m[1]).trim()
}

export function wikiLink(target: string, label: string): string {
  const clean = label.replace(/[[\]|]/g, '')
  return target === clean ? `[[${target}]]` : `[[${target}|${clean}]]`
}

function memberName(m: BHMember): string {
  return m.fullName || m.username
}

function renderItems(items: BHCheckItem[], indent: string): string[] {
  const out: string[] = []
  for (const it of [...items].sort((a, b) => a.pos - b.pos)) {
    out.push(`${indent}- [${it.state === 'complete' ? 'x' : ' '}] ${it.name}`)
    if (it.children?.length) out.push(...renderItems(it.children, indent + '  '))
  }
  return out
}

/**
 * existing: the note's current frontmatter, if any. Keys the plugin doesn't own are kept, and so are the
 * user's own tags (any tag without the bh/ prefix).
 */
export function renderCard(c: BHCard, ctx: BoardCtx, yaml: Yaml, existing: Record<string, unknown> = {}): string {
  const fm: Record<string, unknown> = { bh_id: c.id, bh_board: c.idBoard, bh_updated: c.dateLastActivity }
  if (safeName(c.name) !== c.name) fm.name = c.name
  const list = ctx.lists.find((l) => l.id === c.idList)
  fm.list = list ? (ctx.listLink ? ctx.listLink(list) : list.name) : ''
  const own = asList(existing.tags).filter((t) => !t.replace(/^#/, '').startsWith(TAG_PREFIX))
  fm.tags = [...c.idLabels.map((id) => ctx.labels.find((l) => l.id === id)).filter((l): l is BHLabel => !!l).map(labelTag), ...own]
  fm.members = c.idMembers.map((id) => ctx.members.find((m) => m.id === id)).filter((m): m is BHMember => !!m)
    .map((m) => wikiLink(safeName(memberName(m)), memberName(m)))
  fm.start = c.start ?? ''
  fm.due = c.due ?? ''
  fm.done = c.dueComplete
  if (c.pinned) fm.pinned = true
  if (c.signoff) {
    fm.signoff = true
    fm.bh_signed_off = (c.signoffs ?? []).map((s) => ctx.members.find((m) => m.id === s.idMember)).filter((m): m is BHMember => !!m)
      .map((m) => wikiLink(safeName(memberName(m)), memberName(m)))
  }
  const waits = (ctx.deps ?? []).filter((d) => d.idCard === c.id).map((d) => ctx.cardLink?.(d.idBlocker)).filter((x): x is string => !!x)
  if (waits.length) fm.waits_for = waits
  const drive = (ctx.cloudFiles ?? []).filter((f) => f.idCard === c.id).map((f) => f.url)
  if (drive.length) fm.bh_drive = drive
  const commits = (ctx.commits ?? []).filter((x) => x.idCard === c.id).map((x) => x.url)
  if (commits.length) fm.bh_commits = commits
  const before = asList(existing.bh_fields) // properties that were fields last time
  const managed: string[] = []
  for (const { field, key } of fieldKeys(ctx.fields)) {
    const value = c.fields?.[field.id] ?? null
    // a property of your own with a field's name stays while the card has no value, so nothing you wrote is lost
    const yours = value === null && !before.includes(key) && existing[key] !== undefined && existing[key] !== null && existing[key] !== ''
    fm[key] = yours ? existing[key] : fieldToNote(field, value)
    if (!yours) managed.push(key)
  }
  if (managed.length) fm.bh_fields = managed
  for (const [k, v] of Object.entries(existing)) if (!OWN_KEYS.has(k) && !(k in fm) && !before.includes(k)) fm[k] = v
  const parts: string[] = [`---\n${yaml.stringify(fm).trimEnd()}\n---\n`]
  const desc = (c.desc ?? '').trim()
  if (desc) parts.push(desc + '\n')
  for (const cl of c.checklists ?? []) {
    parts.push(`\n${CHECKLIST}${cl.name}\n${renderItems(cl.checkItems ?? [], '').join('\n')}\n`)
  }
  if (c.links?.length) {
    parts.push(`\n${LINKS}\n${c.links.map((l) => `- [${(l.title || l.url).replace(/[[\]]/g, '')}](${l.url})`).join('\n')}\n`)
  }
  return parts.join('')
}

export interface ParsedItem { name: string; done: boolean; children: ParsedItem[] }
export interface ParsedNote {
  fm: Record<string, unknown>
  desc: string
  checklists: { name: string; items: ParsedItem[] }[]
  links: { url: string; title: string }[]
}

export function parseNote(text: string, yaml: Yaml): ParsedNote {
  const { fm, body } = splitFrontmatter(text)
  let meta: Record<string, unknown> = {}
  if (fm !== null) {
    try {
      const v = yaml.parse(fm)
      if (v && typeof v === 'object') meta = v as Record<string, unknown>
    } catch {
      meta = {}
    }
  }
  const out: ParsedNote = { fm: meta, desc: '', checklists: [], links: [] }
  const desc: string[] = []
  let section: 'desc' | 'checklist' | 'links' = 'desc'
  for (const line of body.split(/\r?\n/)) {
    if (line.startsWith(CHECKLIST)) {
      section = 'checklist'
      out.checklists.push({ name: line.slice(CHECKLIST.length).trim(), items: [] })
      continue
    }
    if (line.trim() === LINKS) {
      section = 'links'
      continue
    }
    if (section === 'desc') {
      desc.push(line)
    } else if (section === 'checklist') {
      const m = /^(\s*)[-*] \[([ xX])\] (.*)$/.exec(line)
      if (!m) continue
      const item: ParsedItem = { name: m[3].trim(), done: m[2] !== ' ', children: [] }
      const items = out.checklists[out.checklists.length - 1].items
      if (m[1].length >= 2 && items.length) items[items.length - 1].children.push(item) // one level of sub-items
      else items.push(item)
    } else {
      const m = /^\s*[-*] \[([^\]]*)\]\((\S+?)\)\s*$/.exec(line) ?? /^\s*[-*] (https?:\/\/\S+)\s*$/.exec(line)
      if (!m) continue
      if (m.length === 3) out.links.push({ title: m[1].trim(), url: m[2] })
      else out.links.push({ title: '', url: m[1] })
    }
  }
  out.desc = desc.join('\n').trim()
  return out
}

/** The card's name as the note gives it: the file name, unless `name:` still matches it. */
export function noteName(parsed: ParsedNote, basename: string): string {
  const n = typeof parsed.fm.name === 'string' ? parsed.fm.name : ''
  return n && safeName(n) === basename ? n : basename
}

function asList(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => String(x).trim()).filter(Boolean)
  if (typeof v === 'string' && v.trim()) return v.split(',').map((x) => x.trim()).filter(Boolean)
  return []
}

function asDate(v: unknown): string | null {
  if (v instanceof Date) return v.toISOString()
  if (typeof v === 'string' && v.trim()) return v.trim()
  return null
}

/** Same moment, whatever the spelling (YAML may turn dates into Date objects, which print with milliseconds). */
function sameDate(a: string | null, b: string | null): boolean {
  if (a === b) return true
  if (!a || !b) return false
  const x = Date.parse(a), y = Date.parse(b)
  return !Number.isNaN(x) && x === y
}

function asBool(v: unknown): boolean | undefined {
  if (v === true || v === 'true') return true
  if (v === false || v === 'false') return false
  return undefined
}

const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const lc = (s: string) => s.toLowerCase()

export type GenId = () => string

function toItems(parsed: ParsedItem[], old: BHCheckItem[], genId: GenId): BHCheckItem[] {
  const sorted = [...old].sort((a, b) => a.pos - b.pos)
  const used = new Set<string>()
  // reuse ids: same name first, then same position
  const pick = (name: string, i: number): BHCheckItem | undefined => {
    const byName = sorted.find((o) => !used.has(o.id) && o.name === name)
    const byPos = sorted[i] && !used.has(sorted[i].id) ? sorted[i] : undefined
    const o = byName ?? byPos
    if (o) used.add(o.id)
    return o
  }
  return parsed.map((p, i) => {
    const o = pick(p.name, i)
    const item: BHCheckItem = { id: o?.id ?? genId(), name: p.name, state: p.done ? 'complete' : 'incomplete', pos: (i + 1) * 65536 }
    if (p.children.length) item.children = toItems(p.children, o?.children ?? [], genId)
    return item
  })
}

function toChecklists(parsed: ParsedNote['checklists'], card: BHCard | null, genId: GenId): BHChecklist[] {
  const old = card?.checklists ?? []
  const used = new Set<string>()
  return parsed.map((p, i) => {
    const o = old.find((c) => !used.has(c.id) && c.name === p.name) ?? (old[i] && !used.has(old[i].id) ? old[i] : undefined)
    if (o) used.add(o.id)
    const id = o?.id ?? genId()
    return { id, idCard: card?.id ?? '', name: p.name, checkItems: toItems(p.items, o?.checkItems ?? [], genId) }
  })
}

/** Canonical form of a card's checklists, for comparing (ids and positions as the server keeps them). */
function normChecklists(cls: BHChecklist[] | null): unknown {
  return (cls ?? []).map((c) => ({
    id: c.id, name: c.name,
    items: [...(c.checkItems ?? [])].sort((a, b) => a.pos - b.pos).map((it) => ({
      id: it.id, name: it.name, state: it.state,
      children: [...(it.children ?? [])].sort((a, b) => a.pos - b.pos).map((ch) => ({ id: ch.id, name: ch.name, state: ch.state })),
    })),
  }))
}

/** A label a note asks for that the board doesn't have yet. */
export interface WantedLabel { name: string; color?: string }

/** Lists and labels a note names that the board lacks (the sync can create them, then build the patch again). */
export interface Missing { list?: string; labels: WantedLabel[] }

export interface PatchResult { patch: CardPatch; warnings: string[]; missing: Missing }

const noList = (name: string) => `No list named “${name}” on this board`

/** `new_labels:` as name → color: a list of { name, color } (or plain names), or a map name: color. */
export function newLabels(v: unknown): WantedLabel[] {
  const out: WantedLabel[] = []
  const add = (name: unknown, color: unknown) => {
    if (typeof name !== 'string' && typeof name !== 'number') return
    const n = String(name).trim()
    if (n) out.push(typeof color === 'string' && color.trim() ? { name: n, color: color.trim().toLowerCase() } : { name: n })
  }
  if (Array.isArray(v)) {
    for (const x of v) {
      if (x && typeof x === 'object' && !Array.isArray(x)) add((x as Record<string, unknown>).name, (x as Record<string, unknown>).color)
      else add(x, undefined)
    }
  } else if (v && typeof v === 'object') {
    for (const [k, c] of Object.entries(v as Record<string, unknown>)) add(k, c)
  }
  return out
}

/**
 * What to send so the server card matches the note. With card = null (a new note) every field is set.
 * Unknown lists, labels and members are left out with a warning.
 */
export function noteToPatch(parsed: ParsedNote, basename: string, card: BHCard | null, ctx: BoardCtx, genId: GenId): PatchResult {
  const p: CardPatch = {}
  const warnings: string[] = []
  const missing: Missing = { labels: [] }
  const fm = parsed.fm
  const wanted = newLabels(fm.new_labels)

  const name = noteName(parsed, basename)
  if (!card || name !== card.name) p.name = name
  if (!card || parsed.desc !== (card.desc ?? '').trim()) p.desc = parsed.desc

  // a link written without quotes is read by YAML as a nested list: [["path|alias"]]
  const rawList = Array.isArray(fm.list) ? `[[${firstString(fm.list)}]]` : fm.list
  const listName = typeof rawList === 'string' ? unlink(rawList) : ''
  if (listName) {
    const open = ctx.lists.filter((l) => !l.closed)
    const l = open.find((x) => x.name === listName) ?? open.find((x) => lc(x.name) === lc(listName))
    if (!l) { warnings.push(noList(listName)); missing.list = listName }
    else if (!card || l.id !== card.idList) p.idList = l.id
  }

  if ('labels' in fm || 'tags' in fm) {
    const ids: string[] = []
    // labels are the bh/ tags; an old-style `labels:` list (0.1.0 notes) still counts
    const tagged = asList(fm.tags).map((t) => t.replace(/^#/, '')).filter((t) => t.startsWith(TAG_PREFIX))
    for (const t of tagged) {
      const l = ctx.labels.find((x) => labelTag(x) === t) ?? ctx.labels.find((x) => lc(labelTag(x)) === lc(t))
      if (l) { if (!ids.includes(l.id)) ids.push(l.id); continue }
      warnings.push(`No label for #${t} on this board`)
      // the label's name: from new_labels if one turns into this tag, else the tag itself
      const w = wanted.find((x) => lc(labelTag({ name: x.name } as BHLabel)) === lc(t))
      const name = w?.name ?? t.slice(TAG_PREFIX.length)
      if (!missing.labels.some((x) => lc(x.name) === lc(name))) missing.labels.push(w ?? { name })
    }
    for (const n of asList(fm.labels)) {
      const l = ctx.labels.find((x) => labelName(x) === n) ?? ctx.labels.find((x) => lc(labelName(x)) === lc(n))
      if (l) { if (!ids.includes(l.id)) ids.push(l.id); continue }
      warnings.push(`No label named “${n}” on this board`)
      const w = wanted.find((x) => lc(x.name) === lc(n))
      if (!missing.labels.some((x) => lc(x.name) === lc(n))) missing.labels.push(w ?? { name: n })
    }
    if (!card || !eq([...ids].sort(), [...card.idLabels].sort())) p.idLabels = ids
  }

  if ('members' in fm) {
    const ids: string[] = []
    for (const n of asList(fm.members).map(unlink)) {
      const m = ctx.members.find((x) => memberName(x) === n || x.username === n) ?? ctx.members.find((x) => lc(memberName(x)) === lc(n) || lc(x.username) === lc(n))
      if (m) ids.push(m.id)
      else warnings.push(`No board member named “${n}”`)
    }
    if (!card || !eq([...ids].sort(), [...card.idMembers].sort())) p.idMembers = ids
  }

  if ('start' in fm) {
    const v = asDate(fm.start)
    if (!card ? v !== null : !sameDate(v, card.start ?? null)) p.start = v
  }
  if ('due' in fm) {
    const v = asDate(fm.due)
    if (!card ? v !== null : !sameDate(v, card.due ?? null)) p.due = v
  }
  if ('done' in fm) {
    const v = fm.done === true || fm.done === 'true'
    if (!card || v !== card.dueComplete) p.dueComplete = v
  }

  // only an explicit true or false counts: a note without the property says nothing about the pin
  const pin = asBool(fm.pinned)
  if (pin !== undefined && pin !== !!card?.pinned) p.pinned = pin

  const sign = asBool(fm.signoff)
  if (sign !== undefined && sign !== !!card?.signoff) p.signoff = sign

  const values: Record<string, unknown> = {}
  for (const { field, key } of fieldKeys(ctx.fields)) {
    if (!(key in fm)) continue
    const r = fieldFromNote(field, fm[key])
    if (r.error) warnings.push(r.error)
    else if (!eq(r.value, card?.fields?.[field.id] ?? null)) values[field.id] = r.value
  }
  if (Object.keys(values).length) p.fields = values

  const cls = toChecklists(parsed.checklists, card, genId)
  if (!card ? cls.length > 0 : !eq(normChecklists(cls), normChecklists(card.checklists))) p.checklists = cls

  const oldLinks = card?.links ?? []
  const links: BHLink[] = parsed.links.map((l) => {
    const o = oldLinks.find((x) => x.url === l.url)
    const title = l.title && l.title !== l.url ? l.title : ''
    return o?.id ? { id: o.id, url: l.url, title } : { url: l.url, title }
  })
  const norm = (ls: BHLink[]) => ls.map((l) => ({ url: l.url, title: l.title && l.title !== l.url ? l.title : '' }))
  if (!card ? links.length > 0 : !eq(norm(links), norm(oldLinks))) p.links = links

  return { patch: p, warnings, missing }
}

// ---------- pinned cards ----------

/** The order of cards in a list: pinned ones first, then by position. */
export function cardOrder(a: BHCard, b: BHCard): number {
  return Number(!!b.pinned) - Number(!!a.pinned) || a.pos - b.pos
}

/**
 * A patch cut into the parts the server can refuse on their own, in the order to send them: the card's content,
 * the done tick, the move (with an unpin, which has to travel with it), then a new pin, which counts in the new list.
 */
export function splitPatch(patch: CardPatch): CardPatch[] {
  const groups: CardPatch[] = [{}, {}, {}, {}]
  for (const [k, v] of Object.entries(patch) as [string, unknown][]) {
    if (k === 'ifUpdatedAt' || v === undefined) continue
    const i = k === 'dueComplete' ? 1 : k === 'idList' || k === 'pos' || (k === 'pinned' && v === false) ? 2 : k === 'pinned' ? 3 : 0
    Object.assign(groups[i], { [k]: v })
  }
  return groups.filter((g) => Object.keys(g).length)
}

/**
 * A pinned card stays in its list: unless the note also unpins it, the move is taken out of the patch, and a list
 * the board lacks isn't asked for. `held` says that happened.
 */
export function holdPinned(r: PatchResult, card: BHCard | null): PatchResult & { held: boolean } {
  const newList = r.missing.list
  if (!card?.pinned || r.patch.pinned === false || (r.patch.idList === undefined && !newList)) return { ...r, held: false }
  const patch = { ...r.patch }
  delete patch.idList
  delete patch.pos
  const warnings = newList ? r.warnings.filter((w) => w !== noList(newList)) : r.warnings
  return { patch, warnings, missing: { labels: r.missing.labels }, held: true }
}

// ---------- notes on cards: one Obsidian note per BoardHydra note ----------

const NOTE_KEYS = new Set(['bh_note', 'bh_board', 'bh_card', 'bh_updated', 'card', 'author', 'created'])

/** File name for a card's note: "<author> – <card> (2026-11-17 14.38)". */
export function noteFileName(n: BHNote, cardName: string): string {
  const d = new Date(n.createdAt)
  const pad = (x: number) => String(x).padStart(2, '0')
  const stamp = Number.isNaN(d.getTime()) ? n.createdAt.slice(0, 10) : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}.${pad(d.getMinutes())}`
  return safeName(`${n.memberName || 'Someone'} – ${cardName} (${stamp})`)
}

/** A card's note: links to its card and its author, so the graph reads card → notes and person → notes. */
export function renderCardNote(n: BHNote, cardLink: string, authorLink: string, yaml: Yaml, existing: Record<string, unknown> = {}): string {
  const fm: Record<string, unknown> = { bh_note: n.id, bh_board: n.idBoard, bh_card: n.idCard, bh_updated: n.updatedAt, card: cardLink, author: authorLink, created: n.createdAt }
  for (const [k, v] of Object.entries(existing)) if (!NOTE_KEYS.has(k)) fm[k] = v
  return `---\n${yaml.stringify(fm).trimEnd()}\n---\n${n.body.trim()}\n`
}

export function parseCardNote(text: string, yaml: Yaml): { fm: Record<string, unknown>; body: string } {
  const { fm, body } = splitFrontmatter(text)
  let meta: Record<string, unknown> = {}
  try { const v = fm === null ? null : yaml.parse(fm); if (v && typeof v === 'object') meta = v as Record<string, unknown> } catch { meta = {} }
  return { fm: meta, body: body.trim() }
}

/** The first string in a (nested) YAML list, or ''. */
function firstString(v: unknown[]): string {
  const x: unknown = v.flat(2)[0]
  return typeof x === 'string' || typeof x === 'number' ? String(x) : ''
}

/** The link target of a frontmatter link (YAML may read an unquoted [[link]] as a nested list). */
export function linkTarget(v: unknown): string {
  const raw = Array.isArray(v) ? `[[${firstString(v)}]]` : typeof v === 'string' ? v : ''
  const m = /^\s*\[\[([^\]|]+)(?:\|[^\]]*)?\]\]\s*$/.exec(raw)
  return m ? m[1].trim() : raw.trim()
}

// ---------- graph notes: board -> lists -> cards ----------

/** The board's note: links to each of its list notes. */
export function renderBoardNote(boardId: string, name: string, desc: string, lists: { link: string }[]): string {
  const out = ['---', `bh_board: ${boardId}`, 'bh_kind: board', '---', `# ${name}`, '']
  if (desc.trim()) out.push(desc.trim(), '')
  out.push('## Lists', ...lists.map((l) => `- ${l.link}`), '', '_Kept up to date by the BoardHydra plugin. Edits here are replaced._', '')
  return out.join('\n')
}

/** The board's guide for AI (from the server), linked up to the board so it stays in the graph tree. */
export function renderGuideNote(boardId: string, boardLink: string, guide: string): string {
  const out = ['---', `bh_board: ${boardId}`, 'bh_kind: guide', '---', `Board: ${boardLink}`, '', guide.trim(), '',
    '_Kept up to date by the BoardHydra plugin (every few hours). Edits here are replaced._', '']
  return out.join('\n')
}

/**
 * A note someone put in a board's Lists/ folder asking for a new list: the list's name, or null when the note isn't
 * a request (one of the plugin's own list notes, an empty note, a `_` note, or Obsidian's fresh "Untitled" note).
 * The name is the `name:` property if there is one, else the file name.
 */
export function listRequestName(text: string, basename: string, yaml: Yaml): string | null {
  if (!text.trim() || basename.startsWith('_') || /^Untitled( \d+)?$/.test(basename)) return null
  const { fm } = parseNote(text, yaml)
  if (fm.bh_list !== undefined || fm.bh_kind !== undefined || fm.bh_id !== undefined) return null
  const name = (typeof fm.name === 'string' || typeof fm.name === 'number' ? String(fm.name) : '').trim() || basename.trim()
  return name ? name.slice(0, 200) : null
}

/** A list's note: links up to its board and down to its cards, in order. */
export function renderListNote(boardId: string, list: BHList, boardLink: string, cards: { link: string; done: boolean }[]): string {
  const out = ['---', `bh_board: ${boardId}`, `bh_list: ${list.id}`, 'bh_kind: list', '---', `# ${list.name}`, '', `Board: ${boardLink}`, '', '## Cards']
  out.push(...cards.map((c) => `- [${c.done ? 'x' : ' '}] ${c.link}`), '', '_Kept up to date by the BoardHydra plugin. Edits here are replaced._', '')
  return out.join('\n')
}

/** The board's archive: links up to the board and down to its archived cards, so they stay in the graph. */
export function renderArchiveNote(boardId: string, boardLink: string, cards: { link: string }[]): string {
  const out = ['---', `bh_board: ${boardId}`, 'bh_kind: archive', '---', '# Archived cards', '', `Board: ${boardLink}`, '', '## Cards']
  out.push(...cards.map((c) => `- ${c.link}`), '', '_Kept up to date by the BoardHydra plugin. Restore cards from the board’s archive in BoardHydra._', '')
  return out.join('\n')
}

// ---------- checklist notes: card -> checklists -> items -> sub-items (a "dandelion" in the graph) ----------

export interface GraphFile { path: string; text: string }

const FOOTER = '_Kept up to date by the BoardHydra plugin. Edit checklists in the card’s note; edits here are replaced._'

/**
 * One note per checklist and one per item (sub-items too), under `dir` (the card's own folder).
 * Each links up to its parent, so the graph draws the card with its checklists and items around it.
 * Generated only; the card note stays the place to edit checklists.
 */
export function checklistNotes(c: BHCard, dir: string, cardLink: string, yaml: Yaml): GraphFile[] {
  const out: GraphFile[] = []
  const used = new Set<string>()
  const pathIn = (folder: string, name: string) => {
    const base = safeName(name)
    let p = ''
    for (let n = 1; !p || used.has(p.toLowerCase()); n++) p = `${folder}/${n === 1 ? base : `${base} (${n})`}.md`
    used.add(p.toLowerCase())
    return p
  }
  const link = (p: string, label: string) => wikiLink(p.replace(/\.md$/, ''), label)
  const sorted = (items: BHCheckItem[] | undefined) => [...(items ?? [])].sort((a, b) => a.pos - b.pos)
  const count = (items: BHCheckItem[]): [number, number] => items.reduce<[number, number]>(([d, t], it) => {
    const [cd, ct] = count(it.children ?? [])
    return [d + (it.state === 'complete' ? 1 : 0) + cd, t + 1 + ct]
  }, [0, 0])

  const items = (list: BHCheckItem[], folder: string, parentLink: string, parentKey: 'checklist' | 'parent', cl: BHChecklist): string[] => {
    const lines: string[] = []
    for (const it of sorted(list)) {
      const p = pathIn(folder, it.name)
      const done = it.state === 'complete'
      lines.push(`- [${done ? 'x' : ' '}] ${link(p, it.name)}`)
      const kids = it.children?.length ? items(it.children, p.replace(/\.md$/, ''), link(p, it.name), 'parent', cl) : []
      const fm: Record<string, unknown> = { bh_board: c.idBoard, bh_card: c.id, bh_checklist: cl.id, bh_item: it.id, bh_kind: 'checkitem', [parentKey]: parentLink, done }
      const body = [`- [${done ? 'x' : ' '}] ${it.name}`, '']
      if (kids.length) body.push('## Sub-items', ...kids, '')
      body.push(FOOTER, '')
      out.push({ path: p, text: `---\n${yaml.stringify(fm).trimEnd()}\n---\n${body.join('\n')}` })
    }
    return lines
  }

  for (const cl of c.checklists ?? []) {
    const p = pathIn(dir, cl.name)
    const lines = items(cl.checkItems ?? [], p.replace(/\.md$/, ''), link(p, cl.name), 'checklist', cl)
    const [d, t] = count(cl.checkItems ?? [])
    const fm = { bh_board: c.idBoard, bh_card: c.id, bh_checklist: cl.id, bh_kind: 'checklist', card: cardLink, progress: `${d}/${t}`, done: t > 0 && d === t }
    const body = [`# ${cl.name}`, '', `Card: ${cardLink}`, '', ...lines, '', FOOTER, '']
    out.push({ path: p, text: `---\n${yaml.stringify(fm).trimEnd()}\n---\n${body.join('\n')}` })
  }
  return out
}

// ---------- board index note (Obsidian Kanban plugin format) ----------

export function renderIndex(boardId: string, lists: BHList[], cards: BHCard[], pathOf: (c: BHCard) => string): string {
  const out = ['---', '', 'kanban-plugin: board', `bh_board: ${boardId}`, '', '---', '']
  for (const l of [...lists].filter((x) => !x.closed).sort((a, b) => a.pos - b.pos)) {
    out.push(`## ${l.name}`, '')
    for (const c of cards.filter((x) => x.idList === l.id && !x.closed).sort(cardOrder)) {
      out.push(`- [${c.dueComplete ? 'x' : ' '}] [[${pathOf(c)}|${c.name.replace(/[[\]|]/g, '')}]]`)
    }
    out.push('', '')
  }
  out.push('%% kanban:settings', '```', '{"kanban-plugin":"board","list-collapse":[]}', '```', '%%', '')
  return out.join('\n')
}

/** Lists in the index note, in order, each with the link targets of its cards (in order). */
export function parseIndex(text: string): { list: string; targets: string[] }[] {
  const { body } = splitFrontmatter(text)
  const out: { list: string; targets: string[] }[] = []
  for (const line of body.split(/\r?\n/)) {
    if (line.startsWith('%% kanban:settings')) break
    const h = /^##\s+(.+?)\s*$/.exec(line)
    if (h) {
      out.push({ list: h[1], targets: [] })
      continue
    }
    const m = /^\s*[-*] \[[ xX]\] .*?\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/.exec(line)
    if (m && out.length) out[out.length - 1].targets.push(m[1].trim())
  }
  return out
}

export interface IndexMoves {
  moves: { id: string; patch: CardPatch }[]
  held: string[] // names of pinned cards dragged to another list: they stay where they are
}

/**
 * What the Kanban note asks for. `cards` and `checked` are keyed by the link target a card has in the note.
 * Pinned and unpinned cards are ordered as two separate groups, as in BoardHydra: pins show first whatever their
 * position, so comparing across the groups would rewrite positions on every edit.
 */
export function planIndexMoves(lists: BHList[], sections: { list: string; targets: string[] }[], cards: Map<string, BHCard>, checked: Map<string, boolean>): IndexMoves {
  const out: IndexMoves = { moves: [], held: [] }
  const open = lists.filter((l) => !l.closed)
  for (const sec of sections) {
    const list = open.find((l) => l.name === sec.list)
    if (!list) continue // new lists are made in BoardHydra
    const seq = sec.targets.map((t) => ({ t, c: cards.get(t) })).filter((x): x is { t: string; c: BHCard } => !!x.c)
    const tick = (t: string, c: BHCard): CardPatch => {
      const done = checked.get(t)
      return done !== undefined && done !== c.dueComplete ? { dueComplete: done } : {}
    }
    const held = (c: BHCard) => !!c.pinned && c.idList !== list.id
    for (const { t, c } of seq.filter((x) => held(x.c))) {
      out.held.push(c.name)
      const patch = tick(t, c)
      if (Object.keys(patch).length) out.moves.push({ id: c.id, patch })
    }
    for (const pinned of [true, false]) {
      const group = seq.filter((x) => !!x.c.pinned === pinned && !held(x.c))
      let prev: number | undefined
      for (let i = 0; i < group.length; i++) {
        const { t, c } = group[i]
        let next: number | undefined
        for (let j = i + 1; j < group.length; j++) {
          const n = group[j].c
          if (n.idList === list.id && (prev === undefined || n.pos > prev)) { next = n.pos; break }
        }
        const inPlace = c.idList === list.id && (prev === undefined || c.pos > prev) && (next === undefined || c.pos < next)
        const patch: CardPatch = inPlace ? tick(t, c) : { idList: list.id, pos: posBetween(prev, next), ...tick(t, c) }
        if (Object.keys(patch).length) out.moves.push({ id: c.id, patch })
        prev = patch.pos ?? c.pos
      }
    }
  }
  return out
}

/** A position between two neighbours (gaps of 65536, as the server uses). */
export function posBetween(before: number | undefined, after: number | undefined): number {
  if (before === undefined && after === undefined) return 65536
  if (before === undefined) return after! / 2
  if (after === undefined) return before + 65536
  return (before + after) / 2
}
