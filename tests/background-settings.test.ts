import { describe, expect, it, vi } from 'vitest'
import {
  asBackgroundSettings,
  BackgroundSettingsStore,
  DEFAULT_BACKGROUND_SETTINGS,
  parseBackgroundSettings,
} from '../src/background-settings.ts'

describe('background settings', () => {
  it('starts with auto-continue off', () => {
    expect(DEFAULT_BACKGROUND_SETTINGS).toEqual({ autoContinue: false })
    expect(parseBackgroundSettings(undefined)).toEqual({ autoContinue: false })
  })

  it('reads a saved file, and treats anything unreadable as nothing saved', () => {
    expect(parseBackgroundSettings('{"autoContinue":true}')).toEqual({ autoContinue: true })
    expect(parseBackgroundSettings('{nope')).toEqual({ autoContinue: false })
    expect(parseBackgroundSettings('{"autoContinue":"yes"}')).toEqual({ autoContinue: false })
  })

  it('takes only a well-formed choice, and keeps nothing else', () => {
    expect(asBackgroundSettings({ autoContinue: true, extra: 1 })).toEqual({ autoContinue: true })
    expect(asBackgroundSettings({})).toBeUndefined()
    expect(asBackgroundSettings(null)).toBeUndefined()
  })

  it('writes through on save, and keeps the old choice when the write fails', async () => {
    const write = vi.fn(() => Promise.resolve())
    const store = new BackgroundSettingsStore(DEFAULT_BACKGROUND_SETTINGS, write)
    await store.save({ autoContinue: true })
    expect(write).toHaveBeenCalledWith('{\n  "autoContinue": true\n}\n')
    expect(store.current()).toEqual({ autoContinue: true })
    const failing = new BackgroundSettingsStore(DEFAULT_BACKGROUND_SETTINGS, () => Promise.reject(new Error('disk')))
    await expect(failing.save({ autoContinue: true })).rejects.toThrow('disk')
    expect(failing.current()).toEqual({ autoContinue: false })
  })
})
