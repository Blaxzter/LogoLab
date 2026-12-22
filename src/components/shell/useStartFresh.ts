import { useEffect, useRef, useState } from 'react'
import { announce } from '../../lib/announce'
import { startFreshSession } from '../../lib/persist/session'

/** How long the question stays before the button goes back to its label. */
const ARMED_MS = 6000

/** A double-click is one press, not a question and its answer. */
const DOUBLE_CLICK_MS = 500

/**
 * Discarding the stored session, in two presses of one button: it cannot be
 * undone. The first turns `label` into the question, the second does it; leaving
 * the button or waiting takes the question back.
 */
export function useStartFresh(label = 'Start fresh') {
  const [step, setStep] = useState<'idle' | 'armed' | 'clearing'>('idle')
  const armedAt = useRef(0)

  useEffect(() => {
    if (step !== 'armed') return
    const id = setTimeout(() => setStep('idle'), ARMED_MS)
    return () => clearTimeout(id)
  }, [step])

  return {
    armed: step === 'armed',
    label: step === 'armed' ? 'Discard everything?' : step === 'clearing' ? 'Clearing…' : label,
    buttonProps: {
      type: 'button' as const,
      disabled: step === 'clearing',
      onBlur: () => setStep((s) => (s === 'armed' ? 'idle' : s)),
      onClick: () => {
        if (step === 'idle') {
          armedAt.current = Date.now()
          setStep('armed')
          announce('This discards everything stored here. Press again to confirm.')
        } else if (step === 'armed' && Date.now() - armedAt.current > DOUBLE_CLICK_MS) {
          setStep('clearing')
          void startFreshSession()
        }
      },
    },
  }
}
