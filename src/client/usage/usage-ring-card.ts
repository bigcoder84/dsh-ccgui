/**
 * When a ring's card is open. Hovering shows it and the pointer may travel onto it; clicking
 * pins it. A pinned card, or one mid-confirmation, stays until a press outside or Escape; a
 * reset being spent locks it open. A card opened from the keyboard takes focus, and closing
 * it from inside hands focus back to the ring.
 * @module dsh-ccgui/client/usage/usage-ring-card
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { ResetPhase } from './usage-credits.tsx'
import { visibleQuota } from './usage-model.ts'
import type { ResetResult, UsageSnapshot } from './usage-types.ts'

/** Long enough for the pointer to cross the gap between the ring and its card. */
const CLOSE_DELAY_MS = 150

function useCloseTimer(dismiss: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const cancel = useCallback(() => {
    clearTimeout(timer.current)
    timer.current = undefined
  }, [])
  useEffect(() => cancel, [cancel])
  const schedule = (): void => {
    cancel()
    timer.current = setTimeout(dismiss, CLOSE_DELAY_MS)
  }
  return { cancel, schedule }
}

interface Dismissal {
  readonly open: boolean
  readonly held: boolean
  readonly locked: boolean
  readonly buttonRef: RefObject<HTMLButtonElement>
  readonly cardRef: RefObject<HTMLDivElement>
  readonly close: (restore?: boolean) => void
  readonly show: () => void
}

/** Close on a press outside or Escape, and follow the ring when the window resizes. */
function useDismissal(current: Dismissal): void {
  // The listeners read the latest render's callbacks; they are re-added only when the card opens or its hold changes.
  const latest = useRef(current)
  latest.current = current
  const { open, held, locked } = current
  useEffect(() => {
    if (!open) return undefined
    const outside = (event: MouseEvent): void => {
      const { buttonRef, cardRef, close } = latest.current
      const target = event.target instanceof Node ? event.target : null
      if (buttonRef.current?.contains(target) || cardRef.current?.contains(target)) return
      if (held && !locked) close()
    }
    const escape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || locked) return
      const { buttonRef, cardRef, close } = latest.current
      const inCard = cardRef.current?.contains(document.activeElement) ?? false
      if (inCard || buttonRef.current === document.activeElement) event.preventDefault()
      close(inCard)
    }
    const resize = (): void => latest.current.show()
    document.addEventListener('mousedown', outside, true)
    document.addEventListener('keydown', escape)
    window.addEventListener('resize', resize)
    return () => {
      document.removeEventListener('mousedown', outside, true)
      document.removeEventListener('keydown', escape)
      window.removeEventListener('resize', resize)
    }
  }, [open, held, locked])
}

/** The card's reset flow, and the outcome it shows once the flow is back to idle. */
function useResetFlow(
  snapshot: UsageSnapshot,
  resetCodex: ((creditId: string) => Promise<ResetResult | null>) | undefined,
) {
  const [resetResult, setResetResult] = useState<ResetResult | null>(null)
  const [phase, setPhase] = useState<ResetPhase>('idle')
  // A confirmation for quota that is no longer shown would confirm something the user cannot see.
  useEffect(() => {
    if (!visibleQuota(snapshot) && phase === 'confirm') setPhase('idle')
  }, [snapshot, phase])
  return {
    phase,
    setPhase,
    resetResult,
    setResetResult,
    updatePhase: (next: ResetPhase): void => {
      if (next === 'confirm') setResetResult(null)
      setPhase(next)
    },
    // The result outlives the resets section: a blocked poll can hide its controls mid-attempt.
    runReset: resetCodex
      ? async (creditId: string): Promise<void> => {
          setResetResult(await resetCodex(creditId))
          setPhase('idle')
        }
      : undefined,
  }
}

/** A card opened from the keyboard takes focus once it is on screen. */
function useKeyboardFocus(anchor: DOMRect | null, pinned: boolean, cardRef: RefObject<HTMLDivElement>) {
  const keyboardOpening = useRef(false)
  useEffect(() => {
    if (!anchor || !pinned || !keyboardOpening.current) return
    keyboardOpening.current = false
    cardRef.current?.focus({ preventScroll: true })
  }, [anchor, pinned, cardRef])
  return keyboardOpening
}

/** Whether and where the card is open, and the moves that open and close it. */
function useCardOpen(flow: ReturnType<typeof useResetFlow>) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null)
  const [pinned, setPinned] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const keyboardOpening = useKeyboardFocus(anchor, pinned, cardRef)
  // Set while focus goes back to the ring, so that focus does not reopen the card.
  const restoringFocus = useRef(false)
  const dismiss = (): void => {
    setAnchor(null)
    flow.setResetResult(null)
  }
  const timer = useCloseTimer(dismiss)
  const show = (): void => {
    timer.cancel()
    if (buttonRef.current) setAnchor(buttonRef.current.getBoundingClientRect())
  }
  const close = (restore = false): void => {
    timer.cancel()
    keyboardOpening.current = false
    setPinned(false)
    flow.setPhase('idle')
    dismiss()
    if (!restore) return
    restoringFocus.current = true
    try {
      buttonRef.current?.focus({ preventScroll: true })
    } finally {
      restoringFocus.current = false
    }
  }
  return { anchor, pinned, setPinned, buttonRef, cardRef, keyboardOpening, restoringFocus, timer, show, close }
}

/** A ring's card: whether and where it is open, and what opens, holds and closes it. */
export interface RingCard {
  readonly anchor: DOMRect | null
  readonly phase: ResetPhase
  readonly resetResult: ResetResult | null
  readonly buttonRef: RefObject<HTMLButtonElement>
  readonly cardRef: RefObject<HTMLDivElement>
  readonly show: () => void
  readonly pin: () => void
  /** The ring was clicked; a click from the keyboard also moves focus into the card. */
  readonly click: (fromKeyboard: boolean) => void
  /** The ring took focus. */
  readonly focus: () => void
  readonly cancelClose: () => void
  readonly scheduleClose: () => void
  readonly updatePhase: (next: ResetPhase) => void
  readonly runReset: ((creditId: string) => Promise<void>) | undefined
}

/**
 * @param snapshot - the ring's provider snapshot.
 * @param resetCodex - spends a Codex reset; absent where there is none to spend.
 * @returns the card's state and the handlers the ring and card use.
 */
export function useRingCard(
  snapshot: UsageSnapshot,
  resetCodex: ((creditId: string) => Promise<ResetResult | null>) | undefined,
): RingCard {
  const flow = useResetFlow(snapshot, resetCodex)
  const open = useCardOpen(flow)
  const { anchor, pinned, buttonRef, cardRef, timer, show, close } = open
  const held = pinned || flow.phase !== 'idle'
  const locked = flow.phase === 'working'
  useDismissal({ open: anchor !== null, held, locked, buttonRef, cardRef, close, show })
  return {
    anchor,
    phase: flow.phase,
    resetResult: flow.resetResult,
    buttonRef,
    cardRef,
    show,
    pin: () => open.setPinned(true),
    click: (fromKeyboard) => {
      if (locked) return
      if (pinned && anchor) {
        close(cardRef.current?.contains(document.activeElement) ?? false)
        return
      }
      open.keyboardOpening.current = fromKeyboard
      show()
      open.setPinned(true)
    },
    focus: () => {
      if (!open.restoringFocus.current) show()
    },
    cancelClose: timer.cancel,
    scheduleClose: () => {
      if (!held) timer.schedule()
    },
    updatePhase: flow.updatePhase,
    runReset: flow.runReset,
  }
}
