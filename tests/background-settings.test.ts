import { describe, expect, it, vi } from 'vitest'
import {
  asBackgroundSettings,
  BackgroundSettingsStore,
  DEFAULT_BACKGROUND_SETTINGS,
  parseBackgroundSettings,
} from '../src/background-settings.ts'

describe('background settings', () => {
  it('starts with auto-continue on, and keeps a saved choice to turn it off', () => {
    expect(DEFAULT_BACKGROUND_SETTINGS).toEqual({ autoContinue: true })
    expect(parseBackgroundSettings(undefined)).toEqual({ autoContinue: true })
    expect(parseBackgroundSettings('{"autoContinue":false}')).toEqual({ autoContinue: false })
  })

  it('reads a saved file, and treats anything unreadable as nothing saved', () => {
    expect(parseBackgroundSettings('{"autoContinue":true}')).toEqual({ autoContinue: true })
    expect(parseBackgroundSettings('{nope')).toEqual({ autoContinue: true })
    expect(parseBackgroundSettings('{"autoContinue":"yes"}')).toEqual({ autoContinue: true })
  })

  it('takes only a well-formed choice, and keeps nothing else', () => {
    expect(asBackgroundSettings({ autoContinue: true, extra: 1 })).toEqual({ autoContinue: true })
    expect(asBackgroundSettings({})).toBeUndefined()
    expect(asBackgroundSettings(null)).toBeUndefined()
  })

  it('writes through on save, and keeps the old choice when the write fails', async () => {
    const write = vi.fn(() => Promise.resolve())
    const store = new BackgroundSettingsStore(DEFAULT_BACKGROUND_SETTINGS, write)
    await store.save({ autoContinue: false })
    expect(write).toHaveBeenCalledWith('{\n  "autoContinue": false\n}\n')
    expect(store.current()).toEqual({ autoContinue: false })
    const failing = new BackgroundSettingsStore(DEFAULT_BACKGROUND_SETTINGS, () => Promise.reject(new Error('disk')))
    await expect(failing.save({ autoContinue: false })).rejects.toThrow('disk')
    expect(failing.current()).toEqual({ autoContinue: true })
  })
})
