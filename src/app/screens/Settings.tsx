import { useRef } from 'preact/hooks'
import { copyText } from '../../shared/share'
import { AppSettingsLinks } from '../../shared/chrome'
import { todayISO } from '../../shared/format'
import { Group, Icon, SectionHead, Seg, SelectField, ToggleField } from '../../shared/ui'
import { emptyDb, FLUSH_OPTIONS, normalise, type ViewId } from '../model'
import { useStore } from '../store'
import { Progress } from '../../shared/kit'
import { LOCALE } from '../../data/locale'

const START_VIEWS: { id: ViewId; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'inbox', label: 'Inbox' },
  { id: 'notes', label: 'Notes' },
]

export function Settings() {
  const { db, mutate, replace, toast, demo, setDemo, go, cleanUp, openKeys, size } = useStore()
  const fileInput = useRef<HTMLInputElement>(null)
  const s = db.settings

  const exportData = async () => {
    const name = `planda-backup-${todayISO()}.json`
    const blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' })
    const file = new File([blob], name, { type: 'application/json' })
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: name })
        return
      } catch (error) {
        if ((error as Error).name === 'AbortError') return
      }
    }
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = name
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const importData = async (file: File) => {
    try {
      const raw = JSON.parse(await file.text())
      if (!raw || typeof raw !== 'object' || !Array.isArray(raw.tasks)) throw new Error('not a backup')
      const parsed = normalise(raw)
      if (!confirm(`Replace everything with this backup (${parsed.tasks.length} tasks, ${parsed.projects.length - 1} projects)? This can't be undone.`)) return
      replace(parsed)
      toast('Backup restored.')
    } catch {
      toast("That file isn't a Planda backup.")
    }
  }

  return (
    <div class="layout two">
      <div class="col stack">
        <div class="stack-sm">
          <SectionHead title="Checking things off" tip="Crossed-off tasks stay in their list, struck through, until the clean-up moves them to the trash: every night at 1 am (or the first time you open Planda after), or whenever you tap Clean up." />
          <Group>
            <div class="frow pd-set-seg">
              <span class="frow-label">Checkboxes</span>
              <Seg
                small
                value={s.checkStyle}
                options={[
                  { id: 'circle', label: '◯ Round' },
                  { id: 'square', label: '▢ Square' },
                ]}
                onChange={(v) =>
                  mutate((d) => {
                    d.settings.checkStyle = v
                  })
                }
              />
            </div>
            <SelectField
              label="When checked"
              value={s.onComplete}
              options={[
                { id: 'cross', label: 'Cross it off' },
                { id: 'trash', label: 'Move to the trash' },
              ]}
              onChange={(v) =>
                mutate((d) => {
                  d.settings.onComplete = v
                })
              }
            />
            <ToggleField
              label="Show crossed-off tasks"
              checked={s.showDone}
              onChange={(v) =>
                mutate((d) => {
                  d.settings.showDone = v
                })
              }
            />
            <ToggleField
              label="Clean up at 1 am"
              checked={s.autoCleanup}
              onChange={(v) =>
                mutate((d) => {
                  d.settings.autoCleanup = v
                })
              }
            />
            <button type="button" class="frow link-row" onClick={() => cleanUp()}>
              <span>Clean up now</span>
              <span class="frow-end faint">⇧C</span>
            </button>
          </Group>
        </div>

        <div class="stack-sm">
          <SectionHead title="Lists" tip="Cleaned-up and deleted tasks wait in the trash this long before they're gone for good." />
          <Group>
            <SelectField
              label="Open on"
              value={s.startView}
              options={START_VIEWS}
              onChange={(v) =>
                mutate((d) => {
                  d.settings.startView = v
                })
              }
            />
            <SelectField
              label="Empty trash after"
              value={s.autoFlushHours}
              options={FLUSH_OPTIONS}
              onChange={(v) =>
                mutate((d) => {
                  d.settings.autoFlushHours = v
                })
              }
            />
            <button type="button" class="frow link-row" onClick={() => go('trash')}>
              <span>Open the trash</span>
              <Icon name="delete" size={20} />
            </button>
          </Group>
        </div>
        <div class="stack-sm">
          <SectionHead title="Pages" tip="How Notes and project pages look. Full width lets pages use the whole window instead of a comfortable reading width. The table of contents lists a page's headings beside it on wide screens (with three headings or more), and lights the one you're reading." />
          <Group>
            <ToggleField
              label="Full width"
              checked={s.fullWidth}
              onChange={(v) =>
                mutate((d) => {
                  d.settings.fullWidth = v
                })
              }
            />
            <ToggleField
              label="Table of contents beside pages"
              checked={s.outline}
              onChange={(v) =>
                mutate((d) => {
                  d.settings.outline = v
                })
              }
            />
          </Group>
        </div>
        <div class="stack-sm">
          <SectionHead title="Adding and the keyboard" tip="Type it the way you'd say it. “Pay rent tomorrow p1 #home” files it in Home, due tomorrow, priority 1. Dates: today, tomorrow, a weekday, next week, in 3 days, 25 dec, 12/25." />
          <Group>
            <button type="button" class="frow link-row" onClick={openKeys}>
              <span>Keyboard shortcuts</span>
              <span class="frow-end faint">?</span>
            </button>
          </Group>
        </div>
        <PlandaCalendar />
      </div>

      <div class="col stack">
        <AppSettingsLinks />

        <div class="stack-sm">
          <SectionHead title="Demo mode" tip="Fills Planda with a sample week of to-dos so you can see everything it does. Nothing you change in demo mode is saved, and your own list comes back exactly as it was when you turn it off." />
          <Group>
            <ToggleField label="Demo mode" checked={demo} onChange={setDemo} />
          </Group>
        </div>

        <div class="stack-sm">
          <SectionHead title="Data" tip={demo ? "Turn off demo mode to back up, import or erase your own list." : "Your list is one document on your own server: a D1 database on Cloudflare, or data/planda.json with Node and Docker. Export a backup now and then."} />
          {demo ? (
            <Group>
              <button type="button" class="frow link-row" onClick={() => setDemo(false)}>
                <span>Leave demo mode</span>
              </button>
            </Group>
          ) : (
            <Group note={size.bytes > size.limit * 0.8 ? 'Getting full: emptying the trash or removing old pages makes room.' : undefined}>
              <div class="frow pd-storage">
                <span>Storage</span>
                <span class="pd-storage-meter">
                  <Progress value={size.bytes / size.limit} label="Storage used" />
                  <span class="muted small">
                    {(size.bytes / 1_000_000).toLocaleString(LOCALE, { maximumFractionDigits: 2 })} of {(size.limit / 1_000_000).toLocaleString(LOCALE)} MB
                  </span>
                </span>
              </div>
              <button type="button" class="frow link-row" onClick={exportData}>
                <span>Export backup (JSON)</span>
                <Icon name="ios_share" size={20} />
              </button>
              <button type="button" class="frow link-row" onClick={() => fileInput.current?.click()}>
                <span>Import backup</span>
                <Icon name="upload_file" size={20} />
              </button>
              <button
                type="button"
                class="frow link-row danger"
                onClick={() => {
                  if (!confirm('Erase every task and project?')) return
                  if (!confirm('Really? Export a backup first if you might want it back.')) return
                  replace({ ...emptyDb(), settings: s })
                  toast('Everything erased.')
                }}
              >
                <span>Erase all data</span>
              </button>
            </Group>
          )}
          <input
            ref={fileInput}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(e) => {
              const file = e.currentTarget.files?.[0]
              if (file) importData(file)
              e.currentTarget.value = ''
            }}
          />
        </div>
      </div>
    </div>
  )
}

/** Due dates in your phone's calendar: a feed it subscribes to (server/calendar.ts). */
function PlandaCalendar() {
  const { db, mutate, toast, demo } = useStore()
  const feed = db.calToken ? `${location.host}/cal/${db.calToken}.ics` : ''

  const turnOn = () => {
    if (demo) return toast('Leave demo mode to put your own tasks in your calendar.')
    // A secret link: the token is the only thing that lets a calendar read it.
    const bytes = crypto.getRandomValues(new Uint8Array(16))
    const token = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    mutate((d) => {
      d.calToken = token
    })
  }
  const turnOff = async () => {
    if (!confirm('Turn off the calendar? Calendars subscribed to it stop getting updates.')) return
    mutate((d) => {
      d.calToken = undefined
    })
  }

  return (
    <div class="stack-sm">
      <SectionHead
        title="Calendar"
        tip={
          feed
            ? 'Your calendar checks this link every hour or so: tasks with a due date show on their day, and drop off when you cross them off. Anyone with the link can see those tasks, so keep it to yourself.'
            : 'Shows your tasks with a due date in your phone’s or computer’s calendar. On iPhone tap Subscribe when it asks. Your calendar app has to be able to reach this server, so this works best once Planda is online.'
        }
      />
      {feed ? (
        <Group>
          <a class="frow link-row" href={`webcal://${feed}`}>
            <span>
              <strong>Subscribe in Calendar</strong>
            </span>
            <Icon name="calendar_add_on" size={20} />
          </a>
          <button type="button" class="frow link-row" onClick={async () => toast((await copyText(`${location.protocol}//${feed}`)) ? 'Calendar link copied.' : 'Couldn’t copy that here.')}>
            <span>Copy the calendar link</span>
            <Icon name="content_copy" size={20} />
          </button>
          <button type="button" class="frow link-row danger" onClick={turnOff}>
            <span>Turn off</span>
          </button>
        </Group>
      ) : (
        <Group>
          <button type="button" class="frow link-row" onClick={turnOn}>
            <span>
              <strong>Add my tasks to my calendar</strong>
            </span>
            <Icon name="event" size={20} />
          </button>
        </Group>
      )}
    </div>
  )
}
