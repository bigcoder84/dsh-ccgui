// @vitest-environment jsdom
/// <reference lib="dom" />

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DirectoryState } from '../../src/client/choices.ts'
import type { ContextApi, ContextReading, TokenUsage } from '../../src/client/context-api.ts'
import { CliContextMeter } from '../../src/client/context-meter.tsx'
import { formatTokensInFull } from '../../src/client/token-format.ts'
import { TokenMeter, totalsOf } from '../../src/client/token-meter.tsx'
import * as styles from '../../src/client/token-meter-styles.ts'
import { createStore } from '../fixtures/client-store.ts'

// The figures of the harness's own panel, which the meter should read the same as.
const SPENT: TokenUsage = { input: 98_281, cachedRead: 1_079_808, cachedWrite: 0, output: 12_462 }
const CODEX: DirectoryState = {
  groups: [{ id: 'cli-codex', name: 'Codex CLI', models: [{ id: 'default', name: '6 Sol' }] }],
  current: { provider: 'cli-codex', model: 'default' },
}

const trigger = (): Promise<HTMLElement> => screen.findByRole('button', { name: /^Token 用量/ })

afterEach(cleanup)

describe('totalsOf', () => {
  it('reads the hit rate as cache reads over all input', () => {
    expect(totalsOf(SPENT)).toEqual({ total: 1_190_551, hitPercent: 92 })
    expect(totalsOf({ input: 10, cachedRead: 60, cachedWrite: 30, output: 1 })).toEqual({ total: 101, hitPercent: 60 })
  })

  it('has no hit rate while no input was counted', () => {
    expect(totalsOf({ input: 0, cachedRead: 0, cachedWrite: 0, output: 7 })).toEqual({
      total: 7,
      hitPercent: undefined,
    })
  })
})

describe('formatTokensInFull', () => {
  it('writes thousands separators', () => {
    expect(formatTokensInFull(1_190_551)).toBe('1,190,551')
  })
})

describe('TokenMeter', () => {
  it('shows the total and the hit rate as the harness does', async () => {
    render(<TokenMeter tokens={SPENT} />)
    const button = await trigger()
    expect(button.textContent).toBe('1.2M tok · 缓存命中 92%')
    expect(button.querySelector('svg')).not.toBeNull()
  })

  it('leaves the hit rate out when there is no input to rate', async () => {
    render(<TokenMeter tokens={{ input: 0, cachedRead: 0, cachedWrite: 0, output: 7 }} />)
    expect((await trigger()).textContent).toBe('7 tok')
  })

  it('opens the breakdown with how it was counted, and closes on Escape or a press outside', async () => {
    render(<TokenMeter tokens={SPENT} />)
    const user = userEvent.setup()
    await user.click(await trigger())
    const panel = screen.getByRole('dialog', { name: 'Token 用量' })
    expect(panel.textContent).toContain('Token 用量1,190,551 tok')
    expect(panel.textContent).toContain('缓存命中92%未缓存输入98,281 tok缓存读取1,079,808 tok输出12,462 tok')
    expect(panel.querySelectorAll(`.${styles.TOKEN_ROW_CLASS}`)).toHaveLength(4)
    expect(panel.textContent).toContain('统计口径')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    await user.click(await trigger())
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('lists cache writes when the CLI reports any', async () => {
    render(<TokenMeter tokens={{ ...SPENT, cachedWrite: 4_000 }} />)
    await userEvent.setup().click(await trigger())
    expect(screen.getByRole('dialog').textContent).toContain('缓存写入4,000 tok')
  })

  it('styles every class it renders', () => {
    const { TOKEN_METER_STYLES, ...classes } = styles
    for (const name of Object.values(classes)) expect(TOKEN_METER_STYLES).toContain(`.${name}`)
  })
})

describe('CliContextMeter with tokens', () => {
  function meter(reading: ContextReading) {
    const read = vi.fn<ContextApi['read']>(() => Promise.resolve(reading))
    const session = createStore({ blank: false, running: false })
    render(<CliContextMeter directory={createStore(CODEX)} session={session} context={{ read }} />)
  }

  it('shows the token meter before the context meter', async () => {
    meter({ usage: { used: 90_000, size: 200_000 }, tokens: SPENT })
    await trigger()
    const labels = screen.getAllByRole('button').map((button) => button.getAttribute('aria-label'))
    expect(labels).toEqual(['Token 用量 1.2M tok · 缓存命中 92%', '上下文已用 45%'])
  })

  it('shows the token meter alone when the CLI reports no context', async () => {
    meter({ tokens: SPENT })
    await trigger()
    expect(screen.getAllByRole('button')).toHaveLength(1)
  })
})
