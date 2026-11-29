// The parts of the BoardHydra API (/api/v1) the plugin uses.

export interface BHBoard { id: string; name: string; desc?: string; role?: string }

export interface BHList { id: string; idBoard: string; name: string; pos: number; closed: boolean }

export interface BHLabel { id: string; idBoard: string; name: string; color: string | null; pos: number; hex?: string }

export interface BHMember { id: string; fullName: string; username: string }

export interface BHCheckItem {
  id: string
  name: string
  state: 'complete' | 'incomplete'
  pos: number
  children?: BHCheckItem[]
}

export interface BHChecklist { id: string; idCard: string; name: string; checkItems: BHCheckItem[] }

export interface BHLink { id?: string; url: string; title?: string }

export interface BHCard {
  id: string
  idBoard: string
  idList: string
  name: string
  desc: string
  pos: number
  closed: boolean
  pinned?: boolean // held at the top of its list: it can't move to another one until unpinned
  idLabels: string[]
  idMembers: string[]
  start: string | null
  due: string | null
  dueComplete: boolean
  checklists: BHChecklist[] | null
  links: BHLink[] | null
  /** custom field values by field id: text, number, true, a date "2026-11-30" or a choice's option id */
  fields?: Record<string, unknown>
  /** every member on the card signs off before it can be completed */
  signoff?: boolean
  signoffs?: { idMember: string; at: string }[]
  dateLastActivity: string
}

/** a board's custom field */
export interface BHField {
  id: string
  idBoard: string
  name: string
  kind: 'text' | 'number' | 'select' | 'date' | 'checkbox'
  options?: { id: string; name: string }[]
  pos: number
}

/** a card that waits for another one on the same board */
export interface BHDep { id: string; idBoard: string; idCard: string; idBlocker: string }

/** a Google Drive file on a card (a name and a link; the file stays in Drive) */
export interface BHCloudFile { id: string; idCard: string; idBoard: string; name: string; url: string }

/** a GitHub commit pinned to a card */
export interface BHCommit { id: string; idCard: string; idBoard: string; url: string; title?: string }

/** a note on a card, by one person */
export interface BHNote {
  id: string
  idBoard: string
  idCard: string
  idMember: string
  memberName: string
  body: string
  createdAt: string
  updatedAt: string
}

export interface BHSnapshot {
  board: BHBoard
  lists: BHList[]
  cards: BHCard[]
  labels: BHLabel[]
  members: BHMember[]
  notes?: BHNote[]
  fields?: BHField[]
  deps?: BHDep[]
  cloudFiles?: BHCloudFile[]
  commits?: BHCommit[]
}

export interface BHEvent { type: string; op: 'upsert' | 'delete'; data: { id: string; idCard?: string }; origin?: string }

/** The fields of a card a note can change (sent as a PATCH). */
export interface CardPatch {
  idList?: string
  name?: string
  desc?: string
  pos?: number
  closed?: boolean
  pinned?: boolean
  idLabels?: string[]
  idMembers?: string[]
  start?: string | null
  due?: string | null
  dueComplete?: boolean
  checklists?: BHChecklist[]
  links?: BHLink[]
  fields?: Record<string, unknown> // only the fields that change; null clears one
  signoff?: boolean
  ifUpdatedAt?: string
}
