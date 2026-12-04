import { describe, expect, it } from 'vitest'
import { compareVersions, parseSource, shownSource } from '../../src/plugin-update/source.ts'

const COMMIT = 'c'.repeat(40)

describe('parseSource', () => {
  it('reads Git URLs, with the commit they are pinned to', () => {
    expect(parseSource(`https://github.com/o/dsh-ccgui.git#${COMMIT}`)).toEqual({
      kind: 'git',
      base: 'https://github.com/o/dsh-ccgui.git',
      url: 'https://github.com/o/dsh-ccgui.git',
      commit: COMMIT,
    })
    expect(parseSource('git+ssh://git@host/o/p.git#main')).toMatchObject({
      kind: 'git',
      url: 'ssh://git@host/o/p.git',
      commit: null,
    })
    expect(parseSource('git@github.com:o/p.git')).toMatchObject({ kind: 'git', commit: null })
  })

  it('reads the hosted shorthand pnpm records a GitHub link as, fetching over https', () => {
    expect(parseSource('github:bigcoder84/dsh-ccgui')).toEqual({
      kind: 'git',
      base: 'github:bigcoder84/dsh-ccgui',
      url: 'https://github.com/bigcoder84/dsh-ccgui.git',
      commit: null,
    })
    expect(parseSource(`github:o/p.git#${COMMIT}`)).toEqual({
      kind: 'git',
      base: 'github:o/p.git',
      url: 'https://github.com/o/p.git',
      commit: COMMIT,
    })
    expect(parseSource('gitlab:o/p#main')).toMatchObject({ kind: 'git', url: 'https://gitlab.com/o/p.git' })
    expect(parseSource('bitbucket:o/p')).toMatchObject({ kind: 'git', url: 'https://bitbucket.org/o/p.git' })
  })

  it('tells local links, npm versions and what it cannot update apart', () => {
    expect(parseSource('link:/work/dsh-ccgui')).toEqual({ kind: 'link' })
    expect(parseSource('1.0.6')).toEqual({ kind: 'npm' })
    expect(parseSource('^1.0.0')).toEqual({ kind: 'npm' })
    for (const spec of [
      '',
      'file:../p',
      'gist:abc123',
      'github:o',
      'github:-o/p',
      'github:o/p/extra',
      'https://x.test/p/releases/latest/download/p.tgz',
      '-oProxyCommand=touch@host:x',
    ]) {
      expect(parseSource(spec)).toEqual({ kind: 'unknown' })
    }
  })
})

describe('shownSource', () => {
  it('drops the credentials an http(s) URL carries', () => {
    expect(shownSource('https://user:token@git.example.com/o/p.git')).toBe('https://git.example.com/o/p.git')
    expect(shownSource('git+https://token@git.example.com/o/p.git')).toBe('git+https://git.example.com/o/p.git')
    expect(shownSource('ssh://git@host/o/p.git')).toBe('ssh://git@host/o/p.git')
  })
})

describe('compareVersions', () => {
  it('orders releases and pre-releases', () => {
    expect(compareVersions('1.0.7', '1.0.6')).toBe(1)
    expect(compareVersions('1.0.6', '1.1.0')).toBe(-1)
    expect(compareVersions('1.0.6', '1.0.6')).toBe(0)
    expect(compareVersions('1.0.7', '1.0.7-rc.1')).toBe(1)
    expect(compareVersions('1.0.7-rc.1', '1.0.7')).toBe(-1)
    expect(compareVersions('1.0.7-rc.2', '1.0.7-rc.10')).toBe(-1)
    expect(compareVersions('1.0.7-rc.1', '1.0.7-rc')).toBe(1)
    expect(compareVersions('1.0.7-beta', '1.0.7-alpha')).toBe(1)
    expect(compareVersions('1.0.7-rc', '1.0.7-rc')).toBe(0)
    expect(compareVersions('1.0.7+build.2', '1.0.7')).toBe(0)
  })

  it('cannot compare what is not a version', () => {
    expect(compareVersions(null, '1.0.0')).toBeNull()
    expect(compareVersions('1.0', '1.0.0')).toBeNull()
  })
})
