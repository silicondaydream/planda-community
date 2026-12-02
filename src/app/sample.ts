import { defaultSettings, type Block, type Db, type Priority, type Task } from './model'

/**
 * The demo list: a believable week of to-dos, dated from `now` so Today, Upcoming,
 * overdue and the trash countdowns always have something in them. Shown in demo mode
 * only; never saved.
 */
/** Note lines from [type, text, checked?]. */
function lines(rows: [Block['type'], string, boolean?][]): Block[] {
  return rows.map(([type, text, checked], i) => ({ id: `demo_b${i}_${text.length}`, type, text, ...(checked ? { checked } : {}) }))
}

export function sampleDb(now = new Date()): Db {
  const pad = (n: number) => String(n).padStart(2, '0')
  const day = (offset: number) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset)
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  }
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString()

  let n = 0
  const task = (
    projectId: string,
    content: string,
    due: number | null,
    priority: Priority = 4,
    extra: Partial<Task> = {},
  ): Task => ({
    id: `demo_${(n += 1)}`,
    content,
    description: '',
    projectId,
    due: due === null ? null : day(due),
    priority,
    order: n,
    createdAt: hoursAgo(72 + n),
    completedAt: null,
    trashedAt: null,
    ...extra,
  })

  return {
    version: 2,
    updatedAt: now.toISOString(),
    projects: [
      { id: 'inbox', name: 'Inbox', color: 'blue', order: 0, system: true },
      { id: 'demo_home', name: 'Home', color: 'green', order: 1 },
      { id: 'demo_work', name: 'Work', color: 'violet', order: 2 },
      { id: 'demo_groceries', name: 'Groceries', color: 'orange', order: 3 },
    ],
    tasks: [
      task('inbox', 'Call the dentist about a cleaning', -2, 2),
      task('inbox', 'Return the library books', -1, 3),
      task('inbox', 'Plan a weekend hike', null),
      task('demo_home', 'Water the plants', 0, 3),
      task('demo_home', 'Pay the electricity bill', 0, 1, { description: 'Autopay failed last month, so pay it by hand.' }),
      task('demo_home', 'Book the boiler service', 3, 2),
      task('demo_home', 'Fix the squeaky door', null, 4),
      task('demo_work', 'Send the weekly update', 0, 2),
      task('demo_work', 'Review the design draft', 1, 1, { description: 'Comments on layout and colors; the copy can wait.' }),
      task('demo_work', 'Prepare slides for Thursday', 2, 2),
      task('demo_work', '1:1 notes', 5, 3),
      task('demo_groceries', 'Oat milk', 1),
      task('demo_groceries', 'Bananas', 1),
      task('demo_groceries', 'Coffee beans', 4, 3),
      task('demo_home', 'Take out the recycling', -1, 3, { completedAt: hoursAgo(5), trashedAt: hoursAgo(5) }),
      task('demo_work', 'Expense report', -2, 2, { completedAt: hoursAgo(30), trashedAt: hoursAgo(30) }),
      // Crossed off today: they wait at the bottom until the clean-up.
      task('demo_home', 'Morning run', 0, 4, { completedAt: hoursAgo(2), repeat: 'daily' }),
      task('demo_work', 'Reply to Sam about Friday', 0, 3, { completedAt: hoursAgo(1) }),
      task('demo_home', 'Weekly shop', 2, 3, { repeat: 'weekly', subtasks: [{ id: 's1', text: 'Make the list', done: true }, { id: 's2', text: 'Check the freezer', done: false }, { id: 's3', text: 'Bags in the car', done: false }] }),
    ],
    pages: [
      {
        id: 'scratchpad',
        title: 'Notes',
        emoji: '🗒️',
        pinned: true,
        updatedAt: hoursAgo(1),
        blocks: lines([
          ['h2', 'This week'],
          ['todo', 'Ask Jo about the camping gear'],
          ['todo', 'Pick a restaurant for Saturday', true],
          ['todo', 'Renew the car registration'],
          ['p', 'Quick thought: try batch-cooking on Sundays.'],
          ['h3', 'Gift ideas'],
          ['bullet', 'Mom: a nice olive oil'],
          ['bullet', 'Sam: running socks'],
          ['h2', '✈️ Lisbon trip'],
          ['quote', 'Pack light, eat everything.'],
          ['todo', 'Book flights'],
          ['todo', 'Find a place in Alfama'],
          ['divider', ''],
          ['p', 'Tram 28 early in the morning, before the crowds.'],
        ]),
      },
    ],
    settings: defaultSettings(),
  }
}
