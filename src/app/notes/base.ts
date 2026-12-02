import type { Node as PMNodeT, Schema } from '@tiptap/pm/model'
import type { Decoration } from '@tiptap/pm/view'
import { parseInline, serialiseInline, type Mark as InlineMark, type Run } from './inline'

/**
 * What the notes editor's pieces share (schema.ts, the line objects in objects.ts):
 * what the page tells the editor, a line's words as stored, and a few DOM helpers.
 */

/** What the page tells the editor, kept current by NoteEditor. */
export interface NotesCtx {
  /** A line's checkbox was clicked (Planda keeps a linked task in step). */
  toggle: (lineId: string) => void
  /** A line's task chip was clicked. */
  openTask: (taskId: string) => void
  /** How a line's task shows on its chip, or null if it has none (or it's gone). */
  task: (taskId: string) => { label: string; done: boolean; color: string | null } | null
  /** Whether a toggle line is folded (on this device), and folding or opening one. */
  folded: (lineId: string) => boolean
  fold: (lineId: string, folded?: boolean) => void
  /** A callout's icon was clicked: pick its emoji and tint. */
  pickCallout: (lineId: string, at: HTMLElement) => void
  /** What a link card shows. */
  preview: (url: string) => Promise<LinkCard | null>
  /** A line or object new to the page (not there when it opened): it fades in. */
  fresh: (id: string) => boolean
  /** A page line's page as it is now (null: gone, or not yours to open), and opening it. */
  pageInfo: (pageId: string) => PageInfo | null
  openPage: (pageId: string) => void
}

export interface PageInfo {
  name: string
  icon?: string
  /** The icon tile's colors (iconTile in model.ts). */
  tile: { background: string; color?: string }
  shared: boolean
}

export interface LinkCard {
  title: string
  image: string
  site: string
}

export const noCtx: NotesCtx = { toggle: () => {}, openTask: () => {}, task: () => null, folded: () => false, fold: () => {}, pickCallout: () => {}, preview: async () => null, fresh: () => false, pageInfo: () => null, openPage: () => {} }

/** A new line's arrival: a short fade and drop (none with reduced motion). */
export function arrive(dom: HTMLElement) {
  if (typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches) return
  dom.animate?.([{ opacity: 0, transform: 'translateY(-4px)' }, { opacity: 1, transform: 'none' }], { duration: 180, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' })
}

/** What the decorations tell a line or object (decorate): its classes, placeholder, task, toggle. */
export interface Spec {
  cls?: string
  ph?: string
  task?: ReturnType<NotesCtx['task']>
  toggle?: { folded: boolean; kids: boolean }
}
export const specOf = (decos: readonly Decoration[]): Spec => Object.assign({}, ...decos.map((d) => (d as unknown as { spec: Spec }).spec))

/** A new element, with its classes and words. */
export const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

/** A line's words and their marks, as stored (markdown). */
export function lineText(n: PMNodeT): string {
  if (n.attrs.kind === 'code') return n.textContent
  const runs: Run[] = []
  n.forEach((c) => {
    if (!c.isText) return
    runs.push({ text: c.text ?? '', marks: c.marks.map((m): InlineMark => (m.type.name === 'link' ? { type: 'link', href: m.attrs.href } : { type: m.type.name as InlineMark['type'] })) })
  })
  return serialiseInline(runs)
}

/** Stored words (markdown) as the editor's text nodes, with their marks. */
export function inlineNodes(schema: Schema, text: string): PMNodeT[] {
  return parseInline(text).map((r) => schema.text(r.text, r.marks.map((m) => (m.type === 'link' ? schema.marks.link.create({ href: m.href }) : schema.marks[m.type].create()))))
}

