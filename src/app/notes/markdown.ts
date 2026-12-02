import { isEmoji } from '../emoji'
import { newId, tableRows, type Block, type BlockType, type NotePage } from '../model'

/**
 * Notes speak a little markdown: typing a prefix and a space turns the line into that
 * kind of block, pasting several lines makes several blocks, and a page copies out as
 * markdown. Pure functions, so the editor and the tests agree.
 */

export const BLOCK_LABELS: Record<BlockType, { label: string; icon: string; hint: string }> = {
  p: { label: 'Text', icon: 'notes', hint: '' },
  h1: { label: 'Heading 1', icon: 'format_h1', hint: '#' },
  h2: { label: 'Heading 2', icon: 'format_h2', hint: '##' },
  h3: { label: 'Heading 3', icon: 'format_h3', hint: '###' },
  h4: { label: 'Heading 4', icon: 'format_h4', hint: '####' },
  h5: { label: 'Heading 5', icon: 'format_h5', hint: '#####' },
  todo: { label: 'To-do', icon: 'check_box', hint: '[]' },
  bullet: { label: 'Bullet', icon: 'format_list_bulleted', hint: '-' },
  numbered: { label: 'Numbered list', icon: 'format_list_numbered', hint: '1.' },
  quote: { label: 'Quote', icon: 'format_quote', hint: '>' },
  callout: { label: 'Callout', icon: 'lightbulb', hint: '!' },
  code: { label: 'Code', icon: 'code_blocks', hint: '```' },
  toggle: { label: 'Toggle', icon: 'arrow_right', hint: '>>' },
  divider: { label: 'Divider', icon: 'horizontal_rule', hint: '---' },
  table: { label: 'Table', icon: 'table', hint: '' },
  toc: { label: 'Table of contents', icon: 'toc', hint: '' },
  bookmark: { label: 'Link card', icon: 'bookmark', hint: '' },
  page: { label: 'Page', icon: 'description', hint: '' },
}

/** A callout's words may start with its emoji: "! 🚧 Under way". */
const EMOJI_LEAD = /^(\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic}|\p{Emoji_Modifier})*\uFE0F?)\s+(.*)$/su

/** A table row in markdown: | a | b | (pipes inside a cell escaped as \|). */
const isTableLine = (line: string) => /^\|.*\|$/.test(line.trim()) && line.trim().length > 1
const isRuleRow = (line: string) => /^\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{0,}:?\s*\|?$/.test(line.trim())
function tableCells(line: string): string[] {
  const inner = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  const cells: string[] = []
  let cur = ''
  for (let i = 0; i < inner.length; i++) {
    if (inner[i] === '\\' && inner[i + 1] === '|') {
      cur += '|'
      i++
    } else if (inner[i] === '|') {
      cells.push(cur.trim())
      cur = ''
    } else cur += inner[i]
  }
  cells.push(cur.trim())
  return cells
}
const cellOut = (c: string) => c.replace(/\|/g, '\\|').replace(/\n/g, ' ')

/** A line's markdown prefix, if it starts with one: its block type and the rest. */
export function readPrefix(line: string): { type: BlockType; text: string; checked?: boolean; emoji?: string } | null {
  // Markdown has six heading levels; the sixth reads as the fifth. Closing #s go.
  const h = line.match(/^(#{1,6}) (.*)$/s)
  if (h) return { type: `h${Math.min(5, h[1].length)}` as BlockType, text: h[2].replace(/\s+#+\s*$/, '') }
  const todo = line.match(/^(?:[-*+] )?\[( |x|X)?\](?: (.*))?$/s)
  if (todo) return { type: 'todo', text: todo[2] ?? '', ...(todo[1] && todo[1] !== ' ' ? { checked: true } : {}) }
  const bullet = line.match(/^[-*+•](?: (.*))?$/s)
  if (bullet) return { type: 'bullet', text: bullet[1] ?? '' }
  const numbered = line.match(/^\d{1,3}[.)] (.*)$/s)
  if (numbered) return { type: 'numbered', text: numbered[1] }
  if (/^\[toc\]$/i.test(line.trim())) return { type: 'toc', text: '' }
  const card = line.match(/^\[bookmark\]\((\S+)\)$/i)
  if (card) return { type: 'bookmark', text: card[1] }
  const toggle = line.match(/^(?:>> |▸ |▶ )(.*)$/su)
  if (toggle) return { type: 'toggle', text: toggle[1] }
  const callout = line.match(/^(?:! |💡 )(.*)$/su)
  if (callout) {
    const lead = callout[1].match(EMOJI_LEAD)
    return lead && isEmoji(lead[1]) ? { type: 'callout', text: lead[2], emoji: lead[1] } : { type: 'callout', text: callout[1] }
  }
  // A whole code block on one line: ```code``` (or the older "``` code").
  const code = line.match(/^(`{3,})(.+?)\1$/s) ?? line.match(/^```(?: (.*))?$/s)
  if (code && code[code.length - 1]) return { type: 'code', text: code[code.length - 1].trim() }
  const quote = line.match(/^> (.*)$/s)
  if (quote) return { type: 'quote', text: quote[1] }
  if (/^(-{3,}|\*{3,}|_{3,})$/.test(line.trim())) return { type: 'divider', text: '' }
  return null
}

/**
 * As you type in a plain line: the prefix shortcuts, once the space after them is
 * typed ("# ", "[] ", "- ", "> "), or "---" for a divider. null when nothing applies.
 */
export function typedShortcut(text: string): { type: BlockType; text: string; checked?: boolean } | null {
  if (text === '---') return { type: 'divider', text: '' }
  if (!/^(#{1,5}|[-*•]|>>|>|!|\d{1,3}[.)]|```|\[\s?\]|[-*] \[\s?\])\s/.test(text)) return null
  return readPrefix(text)
}

/** A code block's language, as a fence names it (```ts): one word. */
export const CODE_LANG = /^[A-Za-z0-9_+#.-]{1,30}$/

/** A fence opening a code block: its indent, its marker (``` or ~~~, 3 or more) and what follows it. */
const FENCE = /^(\s*)(`{3,}|~{3,})(.*)$/
const closes = (line: string, marker: string) => {
  const m = line.trim().match(/^(`{3,}|~{3,})$/)
  return Boolean(m && m[1][0] === marker[0] && m[1].length >= marker.length)
}

/** GitHub's alerts (> [!NOTE] …) as callouts: their icon and tint. */
const ALERTS: Record<string, { emoji: string; tone?: Block['tone'] }> = {
  note: { emoji: 'ℹ️', tone: 'blue' },
  tip: { emoji: '💡', tone: 'green' },
  important: { emoji: '❗', tone: 'purple' },
  warning: { emoji: '⚠️', tone: 'yellow' },
  caution: { emoji: '🛑', tone: 'red' },
}

/** Markdown images aren't something a line can show: they become links. */
const IMAGE = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g

export interface PasteOptions {
  /** Blank lines: kept as empty lines (a paste in the editor), or dropped (markdown written elsewhere, where they only separate paragraphs). */
  blanks?: 'keep' | 'drop'
  /** One block for every line (roadmap.ts maps them back): no alerts or setext headings across lines. Code fences still make one block. */
  linewise?: boolean
}

/**
 * Markdown (pasted, or written by an agent) as blocks: one per line, except that a
 * fenced code block (```lang … ```) is one code block keeping its text exactly, a table is
 * one block, and a GitHub alert (> [!NOTE] and the quoted lines after it) is one callout.
 * Indents follow the nesting, however many spaces each level uses (2, 3 or 4).
 */
export function pasteToBlocks(text: string, o: PasteOptions = {}): Block[] {
  const lines = text.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n')
  // Trailing empty lines from a copy don't need to become blocks.
  while (lines.length > 1 && !lines[lines.length - 1].trim()) lines.pop()
  const out: Block[] = []
  // Indents: the columns lines started at, outermost first (a deeper one is a level in).
  const stack: number[] = [0]
  const depth = (raw: string) => {
    const at = raw.match(/^ */)![0].length
    while (stack.length > 1 && stack[stack.length - 1] > at) stack.pop()
    if (stack[stack.length - 1] < at) stack.push(at)
    return Math.min(4, stack.length - 1)
  }
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]
    if (!raw.trim() || /^\s*>\s*$/.test(raw)) {
      if (o.blanks !== 'drop' && !raw.trim()) out.push({ id: newId(), type: 'p', text: '' })
      continue
    }
    const fence = raw.match(FENCE)
    if (fence && !/^(`{3,}).+\1\s*$/.test(raw.trim())) {
      const [, pad, marker, rest] = fence
      const info = rest.trim()
      let end = i + 1
      while (end < lines.length && !closes(lines[end], marker)) end++
      // "``` words" with no fence closing it is the older one-line form.
      if (end >= lines.length && info && !CODE_LANG.test(info)) {
        out.push({ id: newId(), type: 'code', text: info, ...(depth(raw) ? { indent: depth(raw) } : {}) })
        continue
      }
      const lang = info.split(/\s+/)[0]
      const body = lines.slice(i + 1, end).map((l) => (l.startsWith(pad) ? l.slice(pad.length) : l.trimStart()))
      const level = depth(raw)
      out.push({ id: newId(), type: 'code', text: body.join('\n'), ...(lang && CODE_LANG.test(lang) ? { lang } : {}), ...(level ? { indent: level } : {}) })
      i = end
      continue
    }
    const next = lines[i + 1] ?? ''
    // A table: | a | b | rows, or a b | c row with its |---| rule under it.
    if (isTableLine(raw) || (raw.includes('|') && isRuleRow(next) && next.includes('|'))) {
      const rows: string[][] = []
      while (i < lines.length && lines[i].trim() && (isTableLine(lines[i]) || lines[i].includes('|'))) {
        if (!isRuleRow(lines[i])) rows.push(tableCells(`|${lines[i].trim().replace(/^\|/, '').replace(/\|$/, '')}|`))
        i++
      }
      i--
      out.push({ id: newId(), type: 'table', text: '', rows: tableRows(rows) })
      continue
    }
    const indent = depth(raw)
    const line = raw.trim().replace(IMAGE, (_m, alt: string, url: string) => `[${alt.trim() || 'Image'}](${url})`)
    if (!o.linewise) {
      // > [!NOTE] and the quoted lines after it: one callout.
      const alert = line.match(/^>\s*\[!(note|tip|important|warning|caution)\]\s*(.*)$/i)
      if (alert) {
        const words = alert[2] ? [alert[2]] : []
        while (i + 1 < lines.length && /^\s*>/.test(lines[i + 1])) words.push(lines[++i].trim().replace(/^>\s?/, ''))
        const { emoji, tone } = ALERTS[alert[1].toLowerCase()]
        out.push({ id: newId(), type: 'callout', text: words.join('\n').trim().replace(/<br\s*\/?>/gi, '\n'), emoji, ...(tone ? { tone } : {}) })
        continue
      }
      // Words with === right under them: a heading (--- stays a divider: it's nearly always meant as one).
      if (!readPrefix(line) && /^\s{0,3}=+\s*$/.test(next)) {
        out.push({ id: newId(), type: 'h1', text: line })
        i++
        continue
      }
    }
    const p = readPrefix(line)
    const words = (p ? p.text : line).replace(/<br\s*\/?>/gi, '\n')
    out.push({
      id: newId(),
      type: p?.type ?? 'p',
      text: words,
      ...(p?.checked ? { checked: true } : {}),
      ...(p?.emoji ? { emoji: p.emoji } : {}),
      ...(indent && p?.type !== 'toc' && p?.type !== 'bookmark' ? { indent } : {}),
    })
  }
  return out
}

/** A run of backticks one longer than any in the code, so the fence can't close early. */
const fenceFor = (code: string) => '`'.repeat(Math.max(3, ...[...code.matchAll(/`+/g)].map((m) => m[0].length + 1)))

/** One block as markdown: one line (a code block or a table, several). */
export function blockToMarkdown(b: Block): string {
  const pad = '  '.repeat(b.indent ?? 0)
  // A line break inside a line (Shift-Enter) is <br>, so the line stays one line.
  const text = b.text.replace(/\n/g, '<br>')
  switch (b.type) {
    case 'h1':
    case 'h2':
    case 'h3':
    case 'h4':
    case 'h5':
      return `${'#'.repeat(Number(b.type[1]))} ${text}`
    case 'todo':
      return `${pad}- [${b.checked ? 'x' : ' '}] ${text}`
    case 'bullet':
      return `${pad}- ${text}`
    case 'numbered':
      return `${pad}1. ${text}`
    case 'quote':
      return `> ${text}`
    case 'callout':
      return `! ${b.emoji ? `${b.emoji} ` : ''}${text}`
    case 'toggle':
      return `${pad}▸ ${text}`
    case 'table': {
      const rows = b.rows?.length ? b.rows : [['']]
      const line = (r: string[]) => `| ${r.map(cellOut).join(' | ')} |`
      return [line(rows[0]), `|${rows[0].map(() => ' --- ').join('|')}|`, ...rows.slice(1).map(line)].join('\n')
    }
    case 'toc':
      return '[TOC]'
    case 'bookmark':
      return `[bookmark](${b.text})`
    case 'page':
      // A link to a page inside this one: its name (pasted back, it's just words).
      return `📄 ${b.text || 'Untitled'}`
    case 'code': {
      // Fenced, its text exactly as it is (never inline markdown).
      const fence = fenceFor(b.text)
      return [`${pad}${fence}${b.lang ?? ''}`, ...b.text.split('\n').map((l) => (l ? `${pad}${l}` : l)), `${pad}${fence}`].join('\n')
    }
    case 'divider':
      return '---'
    default:
      return `${pad}${text}`
  }
}

/** A page as markdown: its title, then its lines. */
export function pageToMarkdown(page: NotePage): string {
  return [`# ${page.title || 'Untitled'}`, '', ...page.blocks.map(blockToMarkdown)].join('\n').trimEnd() + '\n'
}

/** What a new line after this one should be: lists carry on, everything else is text. */
export const continues = (type: BlockType): BlockType => (type === 'todo' || type === 'bullet' || type === 'numbered' ? type : 'p')
