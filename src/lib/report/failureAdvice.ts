// What to tell the user about a failed worker, and what they can do about it.
//
// Only for failures that are not about their image: "try other settings or another file" is
// wrong advice when the tracer never started.

import { WorkerFailure } from '../worker/workerJob.ts'

export interface FailureAdvice {
  /** Complete sentences, shown as they are. */
  message: string
  /** What would fix it: a fresh page, the same run again, or nothing the app can offer. */
  recovery: 'reload' | 'retry' | null
}

/** Null when the failure says nothing more useful than the caller's own message. */
export function failureAdvice(error: unknown): FailureAdvice | null {
  if (!(error instanceof WorkerFailure)) return null
  switch (error.kind) {
    case 'outdated':
      return {
        message: 'LogoLab was updated and this page is still the old version. Reload to continue.',
        recovery: 'reload',
      }
    case 'unreachable':
      return {
        message: 'Part of LogoLab could not be downloaded. Check your connection, then try again.',
        recovery: 'retry',
      }
    case 'blocked':
      return {
        message:
          'The browser did not start the background worker that traces. Reload; if that does not help, an extension may be blocking it.',
        recovery: 'reload',
      }
    case 'memory':
      return {
        message: 'The browser ran out of memory on this image. Close other tabs or use a smaller image.',
        recovery: null,
      }
    default:
      return null
  }
}
