import { ReportFailureLink } from '../report/ReportIssue'

/** Why the picked file was not loaded, as `useLogoUpload` tells it. */
export function UploadError({
  error,
  failure,
  className = '',
}: {
  error: string | null
  failure: unknown
  className?: string
}) {
  if (!error) return null
  return (
    <p role="alert" className={`leading-snug text-bad ${className}`}>
      {error} {/* Only for thrown errors; "that is not an image" isn't worth reporting. */}
      {failure != null && <ReportFailureLink what="the uploader" error={failure} />}
    </p>
  )
}
