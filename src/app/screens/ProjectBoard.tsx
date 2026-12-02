import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { Badge, Button, Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle, Checkbox, Field, Input, Select, Textarea, Toggle } from '../../shared/kit'
import { Menu, MenuItem, MenuSep } from '../../shared/Menu'
import { Icon, Sheet } from '../../shared/ui'
import { formatDue } from '../dates'
import { asLine, block, newId, type Block } from '../model'
import { addBoardColumn, addCard, BOARD_STARTERS, boardColumns, cardChecklist, cardInside, doneColumn, moveCardOnBoard, moveColumn, removeCard, removeColumn, renameColumn, setCardInside, setUpBoard, type BoardColumn } from '../ops'
import { enableBoardDrag, play, positions } from '../boardDrag'
import { plainText } from '../notes/inline'
import { blockToMarkdown, pasteToBlocks } from '../notes/markdown'
import type { PageSource } from '../notes/NoteEditor'
import { useStore } from '../store'

/** Ready-made sets of columns, for a board in a tap. */
const PRESETS: string[][] = [BOARD_STARTERS, ['Backlog', 'Next', 'Now', 'Done'], ['Ideas', 'Planned', 'Shipped'], ['Waiting', 'Doing', 'Done']]

/** #tags in a card's words: shown as chips, and what the filter can pick. */
const TAG = /(^|\s)#([\p{L}\p{N}][\p{L}\p{N}_-]{0,29})/gu
const tagsOf = (words: string) => [...words.matchAll(TAG)].map((m) => m[2].toLowerCase())
const withoutTags = (words: string) => words.replace(TAG, '$1').replace(/\s{2,}/g, ' ').trim()

/**
 * A project as a kanban board: its headings are the columns (the statuses) and the
 * to-dos under them the cards (ops.ts: boardColumns); what's indented under a card is
 * inside it (notes, and its to-dos as a checklist). It's another way to look at the same
 * page, saved through it (`source.save`), so the page and its tasks stay in step.
 *
 * A page with no headings yet asks what its columns are called (a roadmap becomes a
 * board through the agents' tools: planda_import_roadmap). A column named Done (or Complete, Finished, Shipped) is where
 * finished cards go: moving a card in ticks it, moving it out unticks it, and ticking a
 * card moves it there.
 */
export function ProjectBoard({ source }: { source: PageSource }) {
  const blocks = source.blocks
  const columns = boardColumns(blocks)
  const had = blocks.flatMap((b) => (b.taskId ? [b.taskId] : []))
  const save = (next: Block[]) => next !== blocks && source.save(next, had)
  const headed = columns.filter((c) => c.id)
  if (!headed.length) return <BoardSetup cards={columns[0]?.cards.length ?? 0} onMake={(titles) => save(setUpBoard(blocks, titles, titles.map(() => newId())))} />
  return <Board source={source} columns={columns} save={save} />
}

function Board({ source, columns, save }: { source: PageSource; columns: BoardColumn[]; save: (next: Block[]) => void }) {
  const blocks = source.blocks
  const done = doneColumn(columns)
  // To-dos above the first heading show as "Not sorted", and only while there are some.
  const shown = columns.filter((c) => c.id || c.cards.length)
  const headed = shown.filter((c) => c.id)
  const [open, setOpen] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const total = shown.reduce((n, c) => n + c.cards.length, 0)
  const tags = useMemo(() => [...new Set(shown.flatMap((c) => c.cards.flatMap((x) => tagsOf(plainText(x.text)))))].sort(), [blocks])
  const q = query.trim().toLowerCase()
  const matches = (card: Block) => {
    if (!q) return true
    const words = plainText(card.text).toLowerCase()
    if (q.startsWith('#')) return tagsOf(words).includes(q.slice(1))
    return words.includes(q) || cardInside(blocks, card.id).some((b) => plainText(b.text).toLowerCase().includes(q))
  }

  // Dragging: one listener set for the whole board, reading the latest page through a ref.
  const box = useRef<HTMLDivElement>(null)
  const latest = useRef({ blocks, save })
  latest.current = { blocks, save }
  const glide = useRef<Map<string, DOMRect> | null>(null)
  useEffect(() => {
    if (!box.current) return
    return enableBoardDrag(box.current, {
      onDrop: (id, at, from) => {
        const { blocks: now, save: keep } = latest.current
        glide.current = from
        keep(moveCardOnBoard(now, id, at.section, at.before))
      },
    })
  }, [])
  // After a move (a drop, a keyboard step, a tick into Done), the cards slide to their places.
  useLayoutEffect(() => {
    if (!glide.current || !box.current) return
    play(box.current, glide.current)
    glide.current = null
  }, [blocks])
  const moveAnimated = (next: Block[]) => {
    if (box.current) glide.current = positions(box.current)
    save(next)
  }

  /** The keyboard: ↑ ↓ within the column, ← → to the next column; the grip keeps the focus. */
  const step = (card: Block, col: BoardColumn, key: string) => {
    const i = col.cards.findIndex((x) => x.id === card.id)
    let next: Block[] | null = null
    if (key === 'ArrowUp' && i > 0) next = moveCardOnBoard(blocks, card.id, col.id, col.cards[i - 1].id)
    if (key === 'ArrowDown' && i < col.cards.length - 1) next = moveCardOnBoard(blocks, card.id, col.id, col.cards[i + 2]?.id ?? null)
    const k = shown.findIndex((c) => c.id === col.id)
    if (key === 'ArrowLeft' && k > 0) next = moveCardOnBoard(blocks, card.id, shown[k - 1].id, null)
    if (key === 'ArrowRight' && k < shown.length - 1) next = moveCardOnBoard(blocks, card.id, shown[k + 1].id, null)
    if (!next) return
    moveAnimated(next)
    requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(`[data-drag-id="${CSS.escape(card.id)}"] [data-grip]`)?.focus())
  }

  /** Ticking a card: with a Done column, it goes there (and back to the first column when unticked). */
  const tick = (card: Block, col: BoardColumn) => {
    if (!done) return source.toggle(card)
    if (card.checked && col.id === done.id) return moveAnimated(moveCardOnBoard(blocks, card.id, headed.find((c) => c.id !== done.id)?.id ?? '', null))
    if (!card.checked) return moveAnimated(moveCardOnBoard(blocks, card.id, done.id, null))
    source.toggle(card)
  }

  const opened = open ? shown.flatMap((c) => c.cards.map((x) => ({ card: x, col: c }))).find((x) => x.card.id === open) : undefined

  return (
    <>
      <div class="pd-board-tools">
        {total > 6 && (
          <label class="pd-board-filter">
            <Icon name="search" size={18} />
            <input type="search" value={query} placeholder="Filter cards" aria-label="Filter cards" onInput={(e) => setQuery(e.currentTarget.value)} />
          </label>
        )}
        {tags.length > 0 && (
          <div class="pd-board-tags" role="group" aria-label="Tags">
            {tags.slice(0, 12).map((t) => (
              <Toggle key={t} pressed={q === `#${t}`} onChange={(on) => setQuery(on ? `#${t}` : '')}>
                #{t}
              </Toggle>
            ))}
          </div>
        )}
      </div>
      <div class="pd-board" ref={box} role="region" aria-label={`${source.label}: board`} tabIndex={0}>
        {shown.map((col) => {
          const i = headed.findIndex((c) => c.id === col.id)
          const cards = col.cards.filter(matches)
          return (
            <section key={col.id || 'top'} class={`pd-board-col${done && col.id === done.id ? ' done' : ''}`} aria-label={col.title}>
              <ColumnHead
                col={col}
                isDone={Boolean(done && col.id === done.id)}
                first={i <= 0}
                last={i === headed.length - 1}
                onRename={(t) => save(renameColumn(blocks, col.id, asLine(t)))}
                onMove={(by) => moveAnimated(moveColumn(blocks, col.id, by))}
                onRemove={() => save(removeColumn(blocks, col.id))}
              />
              <ul class="pd-board-cards" data-drop-section={col.id}>
                {cards.map((card) => (
                  <BoardCard
                    key={card.id}
                    card={card}
                    col={col}
                    page={blocks}
                    others={shown.filter((c) => c.id !== col.id)}
                    onOpen={() => setOpen(card.id)}
                    onStep={(key) => step(card, col, key)}
                    onTick={() => tick(card, col)}
                    onMove={(to) => moveAnimated(moveCardOnBoard(blocks, card.id, to, null))}
                    onDelete={() => save(removeCard(blocks, card.id))}
                  />
                ))}
                {!cards.length && <li class="pd-board-empty">{q ? 'No cards match.' : done && col.id === done.id ? 'Finished cards land here.' : 'Drag a card here, or add one.'}</li>}
              </ul>
              <AddCard label={col.title} onAdd={(words) => save(addCard(blocks, col.id, newId(), asLine(words)))} />
            </section>
          )
        })}
        <AddColumn onAdd={(title) => save(addBoardColumn(blocks, newId(), asLine(title)))} />
      </div>
      {opened && (
        <CardSheet
          key={opened.card.id}
          card={opened.card}
          col={opened.col}
          page={blocks}
          columns={shown}
          onClose={() => setOpen(null)}
          onSave={(next) => {
            save(next)
            setOpen(null)
          }}
        />
      )}
    </>
  )
}

/** A column's name (click to rename), its count, and its menu. */
function ColumnHead({ col, isDone, first, last, onRename, onMove, onRemove }: { col: BoardColumn; isDone: boolean; first: boolean; last: boolean; onRename: (t: string) => void; onMove: (by: -1 | 1) => void; onRemove: () => void }) {
  const [editing, setEditing] = useState(false)
  const [v, setV] = useState(col.title)
  useEffect(() => setV(col.title), [col.title])
  const open = col.cards.filter((c) => !c.checked).length
  const finish = () => {
    setEditing(false)
    if (v.trim() && v.trim() !== col.title) onRename(v.trim())
    else setV(col.title)
  }
  return (
    <header class="pd-board-head">
      {isDone && <Icon name="check_circle" size={18} class="pd-board-done-mark" fill />}
      {editing ? (
        <input
          class="pd-board-rename"
          value={v}
          aria-label="Column name"
          maxLength={120}
          autoFocus
          onInput={(e) => setV(e.currentTarget.value)}
          onBlur={finish}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
            if (e.key === 'Escape') {
              setV(col.title)
              setEditing(false)
            }
          }}
        />
      ) : col.id ? (
        <button type="button" class="pd-board-title" title="Rename" onClick={() => setEditing(true)}>
          {col.title}
        </button>
      ) : (
        <span class="pd-board-title static">Not sorted</span>
      )}
      <Badge variant="secondary">{isDone ? col.cards.length : open}</Badge>
      {col.id && (
        <Menu label={`${col.title} options`} icon="more_horiz" class="pd-board-colmenu">
          {(close) => (
            <>
              <MenuItem icon="edit" label="Rename" onClick={() => (close(), setEditing(true))} />
              <MenuItem icon="arrow_back" label="Move left" disabled={first} onClick={() => (close(), onMove(-1))} />
              <MenuItem icon="arrow_forward" label="Move right" disabled={last} onClick={() => (close(), onMove(1))} />
              <MenuSep />
              <MenuItem icon="delete" label="Remove column" danger onClick={() => (close(), onRemove())} />
            </>
          )}
        </Menu>
      )}
    </header>
  )
}

/**
 * One card: its words and tags, the first words of its notes, its checklist's progress,
 * and, for a task, when it's due. Tap it to open it; hold (or drag, with a mouse) to move.
 */
function BoardCard({
  card,
  col,
  page,
  others,
  onOpen,
  onStep,
  onTick,
  onMove,
  onDelete,
}: {
  card: Block
  col: BoardColumn
  page: Block[]
  others: BoardColumn[]
  onOpen: () => void
  onStep: (key: string) => void
  onTick: () => void
  onMove: (to: string) => void
  onDelete: () => void
}) {
  const { db, editTask } = useStore()
  const task = card.taskId ? db.tasks.find((t) => t.id === card.taskId && !t.trashedAt) : undefined
  const due = task?.due ? formatDue(task.due) : null
  const words = plainText(card.text).trim()
  const tags = tagsOf(words)
  const list = cardChecklist(page, card.id)
  const note = cardInside(page, card.id).find((b) => b.type !== 'todo' && b.type !== 'divider' && plainText(b.text).trim())
  return (
    <li class={`pd-kcard${card.checked ? ' done' : ''}`} data-drag-id={card.id}>
      <span
        class="pd-grip pd-kcard-grip"
        data-grip=""
        role="button"
        tabIndex={0}
        aria-label="Move. Arrow keys move it up, down and between columns."
        onKeyDown={(e) => {
          if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
            e.preventDefault()
            onStep(e.key)
          }
        }}
      >
        <Icon name="drag_indicator" size={16} />
      </span>
      <button type="button" role="checkbox" aria-checked={Boolean(card.checked)} aria-label={`Done: ${words}`} class={`pd-kcard-check${card.checked ? ' on' : ''}`} onClick={onTick}>
        {card.checked && <Icon name="check" size={13} />}
      </button>
      <div class="pd-kcard-body">
        <button type="button" class="pd-kcard-text" onClick={onOpen}>
          {withoutTags(words) || words || 'Untitled'}
        </button>
        {note && <p class="pd-kcard-note">{plainText(note.text)}</p>}
        {(tags.length > 0 || list.total > 0 || task) && (
          <div class="pd-kcard-meta">
            {list.total > 0 && (
              <span class={`pd-kcard-list${list.done === list.total ? ' all' : ''}`}>
                <Icon name="checklist" size={14} />
                {list.done}/{list.total}
              </span>
            )}
            {task && (
              <button type="button" class={`pd-kcard-task ${due?.tone ?? ''}`} onClick={() => editTask({ id: task.id })}>
                <Icon name="task_alt" size={14} />
                {due ? due.label : 'Task'}
              </button>
            )}
            {tags.map((t) => (
              <span key={t} class="pd-kcard-chip">
                #{t}
              </span>
            ))}
          </div>
        )}
      </div>
      <Menu label="Card options" icon="more_horiz" class="pd-kcard-more">
        {(close) => (
          <>
            <MenuItem icon="open_in_full" label="Open" onClick={() => (close(), onOpen())} />
            {others.map((c) => (
              <MenuItem key={c.id || 'top'} icon="arrow_forward" label={`Move to ${c.id ? c.title : 'Not sorted'}`} onClick={() => (close(), onMove(c.id))} />
            ))}
            {task && <MenuItem icon="task_alt" label="Open the task" onClick={() => (close(), editTask({ id: task.id }))} />}
            <MenuSep />
            <MenuItem icon="delete" label={task ? 'Delete card and task' : 'Delete card'} danger onClick={() => (close(), onDelete())} />
          </>
        )}
      </Menu>
      <span class="sr-only">In {col.id ? col.title : 'Not sorted'}</span>
    </li>
  )
}

/**
 * A card opened, like a page of its own: its words, its column, whether it's done, its
 * checklist and its notes (markdown). Saved as one change: the card's line and what's
 * indented under it (ops.ts: setCardInside).
 */
function CardSheet({ card, col, page, columns, onClose, onSave }: { card: Block; col: BoardColumn; page: Block[]; columns: BoardColumn[]; onClose: () => void; onSave: (next: Block[]) => void }) {
  const inside = cardInside(page, card.id)
  const [title, setTitle] = useState(plainText(card.text))
  const [column, setColumn] = useState(col.id)
  const [checked, setChecked] = useState(Boolean(card.checked))
  const [items, setItems] = useState<Block[]>(() => inside.filter((b) => b.type === 'todo' && !b.indent))
  const [notes, setNotes] = useState(() =>
    inside
      .filter((b) => !(b.type === 'todo' && !b.indent))
      .map(blockToMarkdown)
      .join('\n'),
  )
  const [adding, setAdding] = useState('')
  const done = doneColumn(columns)

  const commit = () => {
    const words = title.trim()
    if (!words) return
    const extra = adding.trim() ? [block({ id: newId(), type: 'todo', text: asLine(adding.trim()) })] : []
    const lines = [
      ...pasteToBlocks(notes)
        .filter((b) => b.type === 'divider' || b.text.trim())
        .map((b) => block({ ...b, id: newId() })),
      ...items.filter((b) => plainText(b.text).trim()),
      ...extra,
    ]
    // The words keep their formatting if they weren't changed.
    const text = words === plainText(card.text).trim() ? card.text : asLine(words)
    let next = setCardInside(
      page.map((b) => (b.id === card.id ? { ...b, text } : b)),
      card.id,
      lines,
    )
    // On a board with a Done column, ticking it here moves it to Done, unticking it moves it out.
    let to = column
    if (done && column === col.id && checked !== Boolean(card.checked)) to = checked ? done.id : col.id === done.id ? (columns.find((c) => c.id && c.id !== done.id)?.id ?? '') : col.id
    if (to !== col.id) next = moveCardOnBoard(next, card.id, to, null)
    // Moving into or out of Done decides its tick; otherwise it's what was chosen here.
    const crossed = Boolean(done) && to !== col.id && (to === done!.id || col.id === done!.id)
    if (!crossed) next = next.map((b) => (b.id !== card.id ? b : checked ? { ...b, checked: true } : (({ checked: _c, ...rest }) => rest)(b)))
    onSave(next)
  }

  return (
    <Sheet title="Card" onClose={onClose} onSave={commit} canSave={Boolean(title.trim())} saveLabel="Done">
      <div class="pd-csheet">
        <div class="pd-csheet-title">
          <Checkbox round checked={checked} label="Done" onChange={setChecked} />
          <Textarea value={title} rows={1} aria-label="Card" maxLength={500} class="pd-csheet-name" onInput={(e) => setTitle(e.currentTarget.value)} />
        </div>
        <Field label="Column">
          <Select value={column} options={columns.map((c) => ({ id: c.id, label: c.id ? c.title : 'Not sorted' }))} onChange={setColumn} />
        </Field>
        <div class="pd-csheet-list">
          <div class="pd-csheet-label">
            Checklist
            {items.length > 0 && (
              <span>
                {items.filter((b) => b.checked).length}/{items.length}
              </span>
            )}
          </div>
          <ul>
            {items.map((it) => (
              <li key={it.id}>
                <Checkbox checked={Boolean(it.checked)} label={`Done: ${plainText(it.text)}`} onChange={(on) => setItems((cur) => cur.map((x) => (x.id === it.id ? { ...x, checked: on || undefined } : x)))} />
                <input
                  class="pd-csheet-item"
                  value={plainText(it.text)}
                  aria-label="Checklist item"
                  maxLength={500}
                  onInput={(e) => {
                    const v = e.currentTarget.value
                    setItems((cur) => cur.map((x) => (x.id === it.id ? { ...x, text: asLine(v) } : x)))
                  }}
                />
                <Button variant="ghost" size="icon-sm" icon="close" label={`Remove ${plainText(it.text) || 'item'}`} onClick={() => setItems((cur) => cur.filter((x) => x.id !== it.id))} />
              </li>
            ))}
          </ul>
          <form
            class="pd-csheet-add"
            onSubmit={(e) => {
              e.preventDefault()
              if (!adding.trim()) return
              setItems((cur) => [...cur, block({ id: newId(), type: 'todo', text: asLine(adding.trim()) })])
              setAdding('')
            }}
          >
            <Icon name="add" size={18} />
            <input value={adding} placeholder="Add an item" aria-label="Add a checklist item" enterKeyHint="enter" maxLength={500} onInput={(e) => setAdding(e.currentTarget.value)} />
          </form>
        </div>
        <Field label="Notes" help="Markdown: - bullets, **bold**, `code`, [links](https://…).">
          <Textarea value={notes} rows={6} class="pd-csheet-notes" placeholder="Details, links, acceptance criteria…" onInput={(e) => setNotes(e.currentTarget.value)} />
        </Field>
      </div>
    </Sheet>
  )
}

function AddCard({ label, onAdd }: { label: string; onAdd: (words: string) => void }) {
  const [open, setOpen] = useState(false)
  const [v, setV] = useState('')
  if (!open)
    return (
      <Button variant="ghost" size="sm" icon="add" class="pd-board-addbtn" onClick={() => setOpen(true)}>
        Add a card
      </Button>
    )
  return (
    <form
      class="pd-board-add"
      onSubmit={(e) => {
        e.preventDefault()
        if (!v.trim()) return
        onAdd(v.trim())
        setV('')
      }}
    >
      <input
        value={v}
        placeholder="What needs doing?"
        aria-label={`Add a card to ${label}`}
        enterKeyHint="done"
        maxLength={500}
        autoFocus
        onInput={(e) => setV(e.currentTarget.value)}
        onBlur={() => !v.trim() && setOpen(false)}
        onKeyDown={(e) => e.key === 'Escape' && (setV(''), setOpen(false))}
      />
    </form>
  )
}

function AddColumn({ onAdd }: { onAdd: (title: string) => void }) {
  const [open, setOpen] = useState(false)
  const [v, setV] = useState('')
  if (!open)
    return (
      <button type="button" class="pd-board-col pd-board-newcol" onClick={() => setOpen(true)}>
        <Icon name="add" size={18} />
        Add a column
      </button>
    )
  return (
    <form
      class="pd-board-col pd-board-newcol open"
      onSubmit={(e) => {
        e.preventDefault()
        if (!v.trim()) return
        onAdd(v.trim())
        setV('')
        setOpen(false)
      }}
    >
      <input value={v} placeholder="Column name" aria-label="New column name" enterKeyHint="done" maxLength={120} autoFocus onInput={(e) => setV(e.currentTarget.value)} onBlur={() => !v.trim() && setOpen(false)} />
    </form>
  )
}

/** A page with no columns yet: name them (or pick a ready-made set) and the board is made. */
function BoardSetup({ cards, onMake }: { cards: number; onMake: (titles: string[]) => void }) {
  const [names, setNames] = useState<string[]>(BOARD_STARTERS)
  const set = (i: number, v: string) => setNames((cur) => cur.map((n, k) => (k === i ? v : n)))
  const ready = names.filter((n) => n.trim())
  return (
    <Card class="pd-board-setup">
      <CardHeader>
        <CardTitle>Make it a board</CardTitle>
        <CardDescription>
          {`Name the columns your cards move through, left to right. ${cards ? `The ${cards} to-do${cards === 1 ? '' : 's'} on this page start in the first.` : ''} A column called Done ticks what lands in it.`}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div class="pd-board-presets" role="group" aria-label="Ready-made columns">
          {PRESETS.map((p) => (
            <Toggle key={p.join()} pressed={p.join() === names.join()} onChange={() => setNames(p)}>
              {p.join(' · ')}
            </Toggle>
          ))}
        </div>
        <ol class="pd-board-names">
          {names.map((n, i) => (
            <li key={i}>
              <span class="pd-board-names-n" aria-hidden="true">
                {i + 1}
              </span>
              <Input value={n} aria-label={`Column ${i + 1}`} maxLength={120} onInput={(e) => set(i, e.currentTarget.value)} />
              <Button variant="ghost" size="icon-sm" icon="close" label={`Remove column ${i + 1}`} disabled={names.length < 2} onClick={() => setNames((cur) => cur.filter((_, k) => k !== i))} />
            </li>
          ))}
        </ol>
        <Button variant="link" icon="add" onClick={() => setNames((cur) => [...cur, ''])} disabled={names.length >= 8}>
          Add a column
        </Button>
      </CardContent>
      <CardFooter>
        <Button icon="view_kanban" disabled={!ready.length} onClick={() => onMake(ready)}>
          Make the board
        </Button>
      </CardFooter>
    </Card>
  )
}
