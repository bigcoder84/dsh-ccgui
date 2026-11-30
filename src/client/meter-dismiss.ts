/// <reference lib="dom" />

/**
 * How the composer's meters close their panel: on Escape or a press outside the trigger and
 * the panel, as the harness's panels do.
 * @module dsh-ccgui/client/meter-dismiss
 */

import { useEffect } from 'react'
import type { RefObject } from 'react'

/**
 * Close an open panel on Escape or a press outside it.
 * @param open - whether the panel is showing.
 * @param close - closes it.
 * @param rootRef - the trigger's wrapper; a press inside it toggles instead.
 * @param panelRef - the panel, which is portalled out of the wrapper.
 */
export function useDismiss(
  open: boolean,
  close: () => void,
  rootRef: RefObject<HTMLSpanElement>,
  panelRef: RefObject<HTMLDivElement>,
): void {
  useEffect(() => {
    if (!open) return undefined
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') close()
    }
    const onPress = (event: PointerEvent): void => {
      const target = event.target as Node | null
      if (rootRef.current?.contains(target) === true || panelRef.current?.contains(target) === true) return
      close()
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPress)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPress)
    }
  }, [open, close, rootRef, panelRef])
}
