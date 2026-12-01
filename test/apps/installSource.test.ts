import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { isNpmRegistrySpec, readPackageDependencySpec } from '@/update/installSource'

describe('isNpmRegistrySpec', () => {
  it('treats versions, ranges, tags and npm aliases as registry installs', () => {
    for (const spec of ['1.2.3', '^0.1.0', '~0.1.0', '>=1.0.0', 'latest', 'beta', 'npm:karin-plugin-hira@^0.1.0']) {
      expect(isNpmRegistrySpec(spec), spec).toBe(true)
    }
  })

  it('treats local, git and url installs as non-registry', () => {
    for (const spec of [
      undefined,
      '',
      'file:../karin-plugin-hira',
      'link:../karin-plugin-hira',
      'workspace:*',
      'github:Hira/karin-plugin-hira',
      'git+https://github.com/Hira/karin-plugin-hira.git',
      'Hira/karin-plugin-hira',
      'https://example.com/karin-plugin-hira.tgz',
      './karin-plugin-hira',
      'D:/plugins/karin-plugin-hira'
    ]) {
      expect(isNpmRegistrySpec(spec), String(spec)).toBe(false)
    }
  })

  it('reads plugin specs declared under devDependencies or optionalDependencies without a dependencies block', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hira-install-src-'))
    try {
      fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
        devDependencies: { 'karin-plugin-hira': '^0.1.0' }
      }))
      expect(readPackageDependencySpec('karin-plugin-hira', dir)).toBe('^0.1.0')

      fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
        optionalDependencies: { 'karin-plugin-hira': 'file:../hira' }
      }))
      expect(readPackageDependencySpec('karin-plugin-hira', dir)).toBe('file:../hira')
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
