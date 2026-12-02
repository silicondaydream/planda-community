import { newId, type Block } from '../model'
import { pasteToBlocks } from './markdown'

/**
 * Ready-made pages, for an empty page: "Start writing, or pick a template". Written as
 * markdown (the page's own), made into lines with new ids each time.
 */
export interface PageTemplate {
  id: string
  label: string
  icon: string
  markdown: string
}

export const PAGE_TEMPLATES: PageTemplate[] = [
  {
    id: 'todo',
    label: 'To-do list',
    icon: 'checklist',
    markdown: '## To do\n- [ ] \n\n## Later\n- [ ] ',
  },
  {
    id: 'meeting',
    label: 'Meeting notes',
    icon: 'groups',
    markdown: '! 🗓️ Date, time and who was there\n## Agenda\n- \n## Notes\n\n## Action items\n- [ ] ',
  },
  {
    id: 'brief',
    label: 'Project brief',
    icon: 'description',
    markdown: '! 🎯 One line: what this is and why it matters\n## Goals\n- \n## Not doing\n- \n## Plan\n▸ Phase 1\n  - [ ] \n▸ Phase 2\n  - [ ] \n## Links\n',
  },
  {
    id: 'roadmap',
    label: 'Roadmap',
    icon: 'map',
    markdown: '[TOC]\n## Now\n- [ ] \n## Next\n- [ ] \n## Later\n- [ ] \n## Done\n',
  },
  {
    id: 'reading',
    label: 'Reading list',
    icon: 'menu_book',
    markdown: '| Title | Author | Status |\n| --- | --- | --- |\n|  |  | To read |\n## Notes\n',
  },
]

/** A template's lines, fresh ids each time. */
export const templateBlocks = (t: PageTemplate): Block[] => pasteToBlocks(t.markdown).map((b) => ({ ...b, id: newId() }))
