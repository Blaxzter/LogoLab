import { Bug, Coffee, FlaskConical, Heart, Trash2 } from '../ui/icons'
import { NavLink } from 'react-router-dom'
import { useLogo } from '../../state/store'
import { removeLogo } from '../../state/removeLogo'
import { AgentSetupButton } from './AgentSetup'
import { InstallAppButton } from './PwaPrompts'
import { SavedStatusRow } from './SavedChip'
import { Sheet } from '../ui/Sheet'
import { ThemeToggleSegmented } from './ThemeToggle'
import { TABS, LAB_VIEWS, REPO_URL, COFFEE_URL, SPONSOR_URL, GithubMark } from './navItems'

/**
 * The title-bar menu (right slide-over), used below xl. Below xl it holds the
 * header's right-hand cluster; below md the tab links join it.
 *
 * `hideFrom="xl"` must match the `xl:hidden` on the hamburger in App.tsx, or
 * the trigger opens a panel CSS has hidden, leaving a scroll-locked page.
 */
export function AppMenu({
  open,
  onClose,
  onReport,
}: {
  open: boolean
  onClose: () => void
  /** Opens the same ask the header's bug button does (components/report/ReportDialog). */
  onReport: () => void
}) {
  const logo = useLogo()

  // shrink-0: the nav is a flex column, which would squeeze the rows instead of scrolling.
  const row = 'flex h-12 shrink-0 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors'

  return (
    <Sheet open={open} onClose={onClose} title="Menu" side="right" hideFrom="xl">
      <nav className="flex flex-1 flex-col gap-0.5 overflow-y-auto p-3">
        {/* `contents` keeps the rows direct flex children of the nav (so they keep
            its gap) while `md:hidden` still hides the group. */}
        <div className="contents md:hidden">
          {TABS.map((t) => (
            <NavLink
              key={t.id}
              to={`/${t.id}`}
              onClick={onClose}
              className={({ isActive }) =>
                `${row} ${isActive ? 'bg-accent-soft text-accent' : 'text-ink-2 hover:bg-surface-3'}`
              }
            >
              <span className="grid h-5 w-5 place-items-center">{t.icon}</span>
              {t.label}
            </NavLink>
          ))}

          <div className="my-2 h-px shrink-0 bg-line" />
        </div>

        {/* Only rendered while the browser is offering an install. */}
        <InstallAppButton
          variant="ghost"
          className={`${row} justify-start text-ink-2 hover:bg-surface-3`}
          onInstalled={onClose}
        />

        <AgentSetupButton variant="ghost" className={`${row} justify-start border-0`} onOpened={onClose} />

        <div className="my-2 h-px shrink-0 bg-line" />

        <ThemeToggleSegmented />

        <div className="my-2 h-px shrink-0 bg-line" />

        {/* Stands in for the header's Saved chip, hidden below xl. */}
        <SavedStatusRow className={`${row} hover:bg-surface-3`} />

        {logo.src && (
          <button
            type="button"
            onClick={() => {
              removeLogo()
              onClose()
            }}
            className={`${row} text-ink-2 hover:bg-surface-3`}
          >
            <span className="grid h-5 w-5 place-items-center">
              <Trash2 size={16} />
            </span>
            Clear logo
          </button>
        )}

        <a
          href={REPO_URL}
          target="_blank"
          rel="noreferrer"
          onClick={onClose}
          className={`${row} text-ink-2 hover:bg-surface-3`}
        >
          <span className="grid h-5 w-5 place-items-center">
            <GithubMark size={16} />
          </span>
          View source on GitHub
        </a>

        <button
          type="button"
          onClick={() => {
            onClose()
            onReport()
          }}
          className={`${row} text-ink-2 hover:bg-surface-3`}
        >
          <span className="grid h-5 w-5 place-items-center">
            <Bug size={16} />
          </span>
          Report a problem
        </button>

        {/* The desktop labs popover's entries, listed flat. */}
        <div className="my-2 h-px shrink-0 bg-line" />
        <div className="flex shrink-0 items-center gap-2 px-3 pb-1 text-[0.7rem] font-bold uppercase tracking-wider text-faint">
          <FlaskConical size={13} />
          Dev views
        </div>
        {LAB_VIEWS.map((v) => (
          <NavLink
            key={v.to}
            to={v.to}
            onClick={onClose}
            className={({ isActive }) =>
              `${row} ${isActive ? 'bg-accent-soft text-accent' : 'text-ink-2 hover:bg-surface-3'}`
            }
          >
            <span className="grid h-5 w-5 place-items-center">{v.icon}</span>
            {v.label}
          </NavLink>
        ))}

        <div className="my-2 h-px shrink-0 bg-line" />

        <a
          href={COFFEE_URL}
          target="_blank"
          rel="noreferrer"
          onClick={onClose}
          className={`${row} text-ink-2 hover:bg-surface-3`}
        >
          <span className="grid h-5 w-5 place-items-center">
            <Coffee size={16} />
          </span>
          Buy me a coffee
        </a>

        <a
          href={SPONSOR_URL}
          target="_blank"
          rel="noreferrer"
          onClick={onClose}
          className={`${row} text-ink-2 hover:bg-surface-3`}
        >
          <span className="grid h-5 w-5 place-items-center">
            <Heart size={16} className="text-pink-500" />
          </span>
          Sponsor on GitHub
        </a>
      </nav>

      <div className="shrink-0 border-t border-line px-4 py-3 pb-safe text-xs text-faint">
        Runs in your browser. No uploads, no sign-up.
      </div>
    </Sheet>
  )
}
