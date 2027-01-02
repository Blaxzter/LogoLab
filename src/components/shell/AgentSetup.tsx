import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Bot, Check, Copy, ExternalLink, Terminal, X } from '../ui/icons'
import { Tooltip } from '../ui/Tooltip'
import { useDialogFocus } from '../../hooks/useDialogFocus'

/**
 * "Use LogoLab from your AI agent": install instructions for the MCP server,
 * published to npm as `logolab` (source in src/mcp, packaged by packages/mcp).
 *
 * Shows the one-line install command per client, plus Cursor's install
 * deeplink, and the Agent Skill (src/mcp/skill.ts) for agents that use skills
 * instead of a server. On a dev server it also offers a command that runs the local
 * checkout instead of the published release.
 */

const PACKAGE = 'logolab'
/** The stdio launch every client config wraps. Mirrors `launchSpec` in src/mcp/install.ts. */
const LAUNCH = { command: 'npx', args: ['-y', PACKAGE] }
/** Claude Code on native Windows spawns without a shell, so `npx` (a .cmd) needs `cmd /c`. */
const IS_WINDOWS = typeof navigator !== 'undefined' && /Win/i.test(navigator.platform || navigator.userAgent)
const CLAUDE_LAUNCH = IS_WINDOWS ? `cmd /c npx -y ${PACKAGE}` : `npx -y ${PACKAGE}`

/** Dev builds know where the checkout is; a hosted build cannot (see vite.config.ts). */
declare const __LOGOLAB_ROOT__: string
const BUILT_IN_ROOT = typeof __LOGOLAB_ROOT__ === 'string' ? __LOGOLAB_ROOT__ : ''

const TOOLS: { name: string; blurb: string }[] = [
  { name: 'make_app_icons', blurb: 'image → traced SVG → a full icon set, in one call.' },
  { name: 'trace_icon', blurb: 'only the vectorization: a clean, editable SVG.' },
  {
    name: 'export_icons',
    blurb: 'an SVG or PNG → PWA, favicon, Tauri, Electron, Android, iOS or extension icons.',
  },
  { name: 'split_icon_sheet', blurb: 'a grid of icons on one canvas → one traced SVG per icon.' },
  { name: 'inspect_icon', blurb: 'shows what the tracer would decide, before it runs.' },
]

type Client = 'claude' | 'cursor' | 'vscode' | 'json' | 'skill'

const CLIENTS: { id: Client; label: string }[] = [
  { id: 'claude', label: 'Claude Code' },
  { id: 'cursor', label: 'Cursor' },
  { id: 'vscode', label: 'VS Code' },
  { id: 'json', label: 'Other / JSON' },
  { id: 'skill', label: 'As a skill' },
]

/** The repo's Claude Code plugin marketplace (.claude-plugin/marketplace.json). */
const MARKETPLACE = 'Blaxzter/LogoLab'

/** Quote a path for a shell only when it needs it (Windows paths have spaces). */
const q = (p: string) => (/\s/.test(p) ? `"${p}"` : p)

/** Copy-to-clipboard button with a two-second confirmation. */
function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false)
  useEffect(() => {
    if (!done) return
    const t = setTimeout(() => setDone(false), 2000)
    return () => clearTimeout(t)
  }, [done])
  return (
    <button
      type="button"
      className="btn btn-secondary h-8 shrink-0 px-2.5 text-xs"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(
          () => setDone(true),
          () => setDone(false),
        )
      }}
    >
      {done ? <Check size={13} /> : <Copy size={13} />}
      {done ? 'Copied' : label}
    </button>
  )
}

/** A shell command, wrapped so a long Windows path cannot widen the dialog. */
function Command({ children }: { children: string }) {
  return (
    <div className="flex items-start gap-2">
      <code className="min-w-0 flex-1 overflow-x-auto rounded-md bg-surface-3 px-2.5 py-2 font-mono text-[0.7rem] leading-relaxed wrap-anywhere whitespace-pre-wrap text-ink-2">
        {children}
      </code>
      <CopyButton text={children} />
    </div>
  )
}

export function AgentSetupDialog({ onClose }: { onClose: () => void }) {
  const [client, setClient] = useState<Client>('claude')
  const panelRef = useRef<HTMLDivElement>(null)
  useDialogFocus(panelRef)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const cursorLink = useMemo(() => {
    // cursor://anysphere.cursor-deeplink/mcp/install?name=…&config=<base64 JSON>
    const b64 = btoa(JSON.stringify(LAUNCH))
    return `cursor://anysphere.cursor-deeplink/mcp/install?name=${PACKAGE}&config=${encodeURIComponent(b64)}`
  }, [])

  /** Dev only: run this checkout's tree instead of the published release. */
  const checkoutCmd = BUILT_IN_ROOT
    ? `claude mcp add ${PACKAGE} -- node ${q(`${BUILT_IN_ROOT.replace(/[\\/]+$/, '')}/src/mcp/server.ts`)}`
    : ''

  return createPortal(
    // Pinned to the top, not centered: each client's instructions have their own
    // length, and the row of clients would move under the pointer.
    <div className="fixed inset-0 z-[60] flex items-start justify-center p-4 pt-[7vh]">
      <button
        type="button"
        tabIndex={-1}
        aria-hidden
        onClick={onClose}
        className="absolute inset-0 bg-ink/40 backdrop-blur-sm dark:bg-black/55"
      />

      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Use LogoLab from your AI agent"
        className="panel animate-in-fade relative z-10 flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden outline-none"
      >
        <div className="flex items-start justify-between border-b border-line p-5">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold text-ink">
              <Bot size={17} className="text-accent" />
              Use LogoLab from your AI agent
            </h2>
            <p className="mt-1 text-sm text-muted">
              LogoLab comes with an MCP server (or a skill, if your agent prefers those), so your coding agent can use
              the same tracer and icon exporter. “Trace <code className="font-mono text-xs">icon.png</code> and give me
              a PWA icon set” becomes one tool call. Everything runs on your machine; nothing is uploaded.
            </p>
          </div>
          <Tooltip label="Close">
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="btn btn-ghost -mr-1.5 -mt-1.5 h-8 w-8 shrink-0 px-0"
            >
              <X size={16} />
            </button>
          </Tooltip>
        </div>

        <div className="flex flex-col gap-5 overflow-y-auto p-5">
          {/* --------------------------------------------------------- tools */}
          <div>
            <span className="field-label">What your agent gets</span>
            <ul className="mt-2 space-y-1.5">
              {TOOLS.map((t) => (
                <li key={t.name} className="grid gap-x-3 text-xs text-muted sm:grid-cols-[8rem_1fr]">
                  <code className="font-mono text-[0.7rem] leading-4 text-ink-2">{t.name}</code>
                  <span>{t.blurb}</span>
                </li>
              ))}
            </ul>
          </div>

          {/* ------------------------------------------------------- clients */}
          <div>
            <div className="mb-2 flex flex-wrap gap-1.5">
              {CLIENTS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  aria-pressed={client === c.id}
                  onClick={() => setClient(c.id)}
                  className={`btn btn-secondary h-8 px-3 text-xs ${client === c.id ? 'is-active' : ''}`}
                >
                  {c.label}
                </button>
              ))}
            </div>

            <div className="flex flex-col gap-3 rounded-lg border border-line bg-surface-2 p-3">
              {client === 'claude' && (
                <>
                  <p className="text-xs text-muted">Run this in the project you want the icons in:</p>
                  <Command>{`claude mcp add ${PACKAGE} -- ${CLAUDE_LAUNCH}`}</Command>
                  <p className="text-xs text-muted">
                    Or let the server register itself. This writes <code className="font-mono">.mcp.json</code> in the
                    current project (add <code className="font-mono">--scope user</code> for every project):
                  </p>
                  <Command>{`npx -y ${PACKAGE} install`}</Command>
                </>
              )}

              {client === 'cursor' && (
                <>
                  <p className="text-xs text-muted">
                    One click opens Cursor's install prompt with this server filled in:
                  </p>
                  <a href={cursorLink} className="btn btn-primary h-9 w-full text-xs">
                    <ExternalLink size={14} />
                    Add to Cursor
                  </a>
                  <p className="text-xs text-muted">Or write the config file directly:</p>
                  <Command>{`npx -y ${PACKAGE} install --client cursor`}</Command>
                </>
              )}

              {client === 'vscode' && (
                <>
                  <p className="text-xs text-muted">With the VS Code CLI:</p>
                  <Command>{`code --add-mcp "${JSON.stringify({ name: PACKAGE, ...LAUNCH }).replace(/"/g, '\\"')}"`}</Command>
                  <p className="text-xs text-muted">
                    Or write <code className="font-mono">.vscode/mcp.json</code> for this project:
                  </p>
                  <Command>{`npx -y ${PACKAGE} install --client vscode`}</Command>
                </>
              )}

              {client === 'json' && (
                <>
                  <p className="text-xs text-muted">
                    Any MCP client. It is a stdio server, with no ports and no network:
                  </p>
                  <Command>{JSON.stringify({ mcpServers: { [PACKAGE]: LAUNCH } }, null, 2)}</Command>
                </>
              )}

              {/* The Agent Skill (src/mcp/skill.ts): no server, the agent runs
                  `npx -y logolab call …` itself. */}
              {client === 'skill' && (
                <>
                  <p className="text-xs text-muted">
                    No server: a skill tells your agent when to use LogoLab, and the agent runs{' '}
                    <code className="font-mono">npx -y {PACKAGE} call …</code> in its own terminal. Nothing loads into
                    its context until it needs the skill.
                  </p>
                  <p className="text-xs text-muted">Claude Code, as a plugin (in a Claude Code session):</p>
                  <Command>{`/plugin marketplace add ${MARKETPLACE}`}</Command>
                  <Command>{`/plugin install ${PACKAGE}@${PACKAGE}`}</Command>
                  <p className="text-xs text-muted">
                    Or write the skill into this project's <code className="font-mono">.claude/skills/</code> (add{' '}
                    <code className="font-mono">--scope user</code> for every project):
                  </p>
                  <Command>{`npx -y ${PACKAGE} install --skill`}</Command>
                  <p className="text-xs text-muted">
                    Any other agent that reads skills from a folder (the open{' '}
                    <a
                      href="https://agentskills.io"
                      target="_blank"
                      rel="noreferrer"
                      className="underline decoration-line underline-offset-2 hover:text-ink"
                    >
                      Agent Skills
                    </a>{' '}
                    format):
                  </p>
                  <Command>{`npx -y ${PACKAGE} install --skills-dir <that folder>`}</Command>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-col gap-2 text-xs text-muted">
            <p>
              Then ask your agent: <em>“turn icon.png into this site's favicon and PWA icons”</em>.
            </p>
            <p>Needs Node 22+. It reads and writes your files directly.</p>
          </div>

          {checkoutCmd && (
            <div className="border-t border-line pt-4">
              <p className="text-xs text-muted">
                You are running LogoLab from a checkout. To point your client at <em>this working tree</em> instead of
                the published package:
              </p>
              <div className="mt-2">
                <Command>{checkoutCmd}</Command>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}

const AGENT_LABEL = 'Use from your AI agent'

/**
 * Opens the dialog. `icon` for the desktop header, `ghost` for the mobile menu,
 * `secondary` for the Export panel.
 */
export function AgentSetupButton({
  variant = 'secondary',
  className = '',
  onOpened,
}: {
  variant?: 'secondary' | 'ghost' | 'icon'
  className?: string
  onOpened?: () => void
}) {
  const [open, setOpen] = useState(false)
  const openIt = () => {
    setOpen(true)
    onOpened?.()
  }

  if (variant === 'icon') {
    return (
      <>
        <Tooltip label={AGENT_LABEL} side="bottom">
          <button
            type="button"
            onClick={openIt}
            aria-label={AGENT_LABEL}
            className={`flex h-8 w-8 items-center justify-center rounded-lg text-ink-2 transition-colors hover:bg-surface-3 hover:text-ink ${className}`}
          >
            <Terminal size={18} />
          </button>
        </Tooltip>
        {open && <AgentSetupDialog onClose={() => setOpen(false)} />}
      </>
    )
  }

  return (
    <>
      <button type="button" onClick={openIt} className={`btn btn-${variant} ${className}`}>
        {variant === 'ghost' ? (
          <span className="grid h-5 w-5 place-items-center">
            <Terminal size={16} />
          </span>
        ) : (
          <Terminal size={15} />
        )}
        {AGENT_LABEL}
      </button>
      {open && <AgentSetupDialog onClose={() => setOpen(false)} />}
    </>
  )
}
