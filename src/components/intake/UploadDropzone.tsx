import { useLayoutEffect, useRef, useState } from 'react'
import { ImageUp, Loader2, Trash2 } from '../ui/icons'
import { useCheckerClass, useLogo } from '../../state/store'
import { removeLogo } from '../../state/removeLogo'
import { useLogoUpload } from '../../hooks/useLogoUpload'
import { Tooltip } from '../ui/Tooltip'
import { UploadError } from './UploadError'

/** The file name, with the whole of it in a tooltip when the tile cuts it off. */
function FileName({ name }: { name: string }) {
  const ref = useRef<HTMLParagraphElement>(null)
  const [cut, setCut] = useState(false)
  useLayoutEffect(() => {
    const el = ref.current
    if (el) setCut(el.scrollWidth > el.clientWidth)
  }, [name])
  return (
    <Tooltip label={cut ? <span className="break-words">{name}</span> : ''}>
      <p ref={ref} className="truncate text-sm font-medium text-ink">
        {name}
      </p>
    </Tooltip>
  )
}

export function UploadDropzone() {
  const logo = useLogo()
  const checkerClass = useCheckerClass()
  const { handleFile, loading, error, failure, dragging, dropProps } = useLogoUpload()
  const inputRef = useRef<HTMLInputElement>(null)
  const browse = () => inputRef.current?.click()

  return (
    <div className="flex flex-col gap-2">
      {logo.src ? (
        <div
          {...dropProps}
          className={`panel flex items-center gap-3 p-3 transition-colors ${
            dragging ? 'border-accent bg-accent-soft' : ''
          }`}
        >
          <div
            className={`${checkerClass} flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line`}
          >
            <img src={logo.src} alt="" draggable={false} className="h-full w-full object-contain p-1" />
          </div>
          <div className="min-w-0 flex-1">
            {dragging ? (
              <p className="text-sm font-medium text-ink">Drop to replace</p>
            ) : (
              <FileName name={logo.fileName ?? 'Untitled'} />
            )}
            <div className="flex items-center gap-1.5 text-xs text-muted">
              <span className="whitespace-nowrap">
                {logo.isSvg ? 'SVG' : `${logo.naturalWidth}×${logo.naturalHeight} px`}
              </span>
              <span aria-hidden>·</span>
              <button
                type="button"
                onClick={browse}
                className="flex h-6 items-center gap-1 rounded font-medium text-accent underline-offset-2 hover:underline"
              >
                {loading && <Loader2 size={12} className="animate-spin text-accent" />}
                Replace
              </button>
            </div>
          </div>
          <Tooltip label="Clear logo">
            <button
              type="button"
              onClick={removeLogo}
              aria-label="Clear logo"
              className="btn btn-ghost h-8 w-8 shrink-0 px-0"
            >
              <Trash2 size={15} />
            </button>
          </Tooltip>
        </div>
      ) : (
        <button
          type="button"
          onClick={browse}
          {...dropProps}
          className={`flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-4 py-7 text-center transition-colors ${
            dragging
              ? 'border-accent bg-accent-soft'
              : 'border-line-strong bg-surface-2 hover:border-faint hover:bg-surface-3'
          }`}
        >
          {loading ? (
            <Loader2 size={22} className="animate-spin text-accent" />
          ) : (
            <ImageUp size={22} className={dragging ? 'text-accent' : 'text-muted'} />
          )}
          <div>
            <p className="text-sm font-medium text-ink">{dragging ? 'Drop to load it' : 'Drop a logo here'}</p>
            <p className="text-xs text-muted">or click to browse · PNG, SVG, JPG, WebP</p>
          </div>
        </button>
      )}
      <UploadError error={error} failure={failure} className="text-xs" />
      <input
        ref={inputRef}
        type="file"
        accept="image/*,.svg"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          // Cleared so picking the SAME file again (a retry, a re-pick after Reset) still fires.
          e.target.value = ''
          void handleFile(file)
        }}
      />
    </div>
  )
}
