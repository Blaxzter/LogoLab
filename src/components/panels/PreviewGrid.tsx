import type { ComponentType } from 'react'
import { useLogo } from '../../state/store'
import PhoneHomeIOS from '../scenes/PhoneHomeIOS'
import PhoneHomeAndroid from '../scenes/PhoneHomeAndroid'
import SplashScreen from '../scenes/SplashScreen'
import DesktopBrowser from '../scenes/DesktopBrowser'
import BrowserTabs from '../scenes/BrowserTabs'
import SizeMatrix from '../scenes/SizeMatrix'
import AppStoreListing from '../scenes/AppStoreListing'
import SocialAvatar from '../scenes/SocialAvatar'

interface SceneDef {
  id: string
  title: string
  desc: string
  Component: ComponentType
  /** Tailwind column-span classes for the responsive grid. */
  span?: string
}

/** Ordered so the rows fill up in one, two (lg) and three (2xl) columns. */
const SCENES: SceneDef[] = [
  {
    id: 'ios',
    title: 'iOS home screen',
    desc: 'Real screenshot: drag your icon into a slot',
    Component: PhoneHomeIOS,
  },
  {
    id: 'android',
    title: 'Android home screen',
    desc: 'Real screenshot: drag your icon into a slot',
    Component: PhoneHomeAndroid,
  },
  { id: 'splash', title: 'App splash screen', desc: 'What shows while the app starts', Component: SplashScreen },
  { id: 'tabs', title: 'Browser tabs & favicon', desc: 'How it reads at 16px', Component: BrowserTabs },
  {
    id: 'desktop',
    title: 'Website on desktop',
    desc: 'Full-width nav with the logo top left',
    Component: DesktopBrowser,
    span: 'lg:col-span-2',
  },
  { id: 'store', title: 'App Store listing', desc: 'Icon, title and screenshots', Component: AppStoreListing },
  {
    id: 'social',
    title: 'Social profile',
    desc: 'Circular avatar crop',
    Component: SocialAvatar,
    span: '2xl:col-span-2',
  },
  {
    id: 'sizes',
    title: 'Size & contrast',
    desc: 'Every size, on light and dark',
    Component: SizeMatrix,
    span: 'lg:col-span-2 2xl:col-span-3',
  },
]

export function PreviewGrid() {
  const logo = useLogo()

  return (
    <div className="mx-auto w-full max-w-[1400px] p-5 sm:p-6">
      <div className="mb-5 flex items-end justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-ink">Previews</h2>
          <p className="text-sm text-muted">
            {logo.src
              ? 'Your logo in the places it will show up.'
              : 'Add a logo and every scene shows it. Until then you see a placeholder.'}
          </p>
        </div>
        <span className="hidden shrink-0 whitespace-nowrap rounded-full bg-surface-3 px-2.5 py-1 text-xs font-medium text-muted sm:inline">
          {SCENES.length} contexts
        </span>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 2xl:grid-cols-3">
        {SCENES.map(({ id, title, desc, Component, span }) => (
          <section key={id} className={`scene-card animate-in-fade flex flex-col ${span ?? ''}`}>
            <header className="flex items-center justify-between border-b border-line px-4 py-2.5">
              <div className="min-w-0">
                <h3 className="truncate text-sm font-semibold text-ink">{title}</h3>
                <p className="truncate text-xs text-muted">{desc}</p>
              </div>
            </header>
            <div className="flex-1">
              <Component />
            </div>
          </section>
        ))}
      </div>
    </div>
  )
}
