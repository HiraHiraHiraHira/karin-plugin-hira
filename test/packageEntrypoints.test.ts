import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { findPackageEntrypointViolations, type PackageManifest } from './guardrails/helpers'

const writeFile = (root: string, rel: string, content = '') => {
  const full = path.join(root, rel)
  fs.mkdirSync(path.dirname(full), { recursive: true })
  fs.writeFileSync(full, content)
}

describe('package entrypoints & shipped build artifacts', () => {
  it('ships all declared package entrypoints, files, WebUI index, and built lib/apps/* modules', () => {
    const repoRoot = process.cwd()
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as PackageManifest

    expect(findPackageEntrypointViolations(repoRoot, pkg)).toEqual([])
  })

  it('accepts valid layouts with prerelease engines.node and special app filenames', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hira-pkg-ok-'))
    try {
      writeFile(root, 'lib/index.js')
      writeFile(root, 'lib/index.d.ts')
      writeFile(root, 'lib/web.config.js')
      writeFile(root, 'resources/web/index.html')
      writeFile(root, 'docs/release-checklist.md')
      writeFile(root, 'src/apps/music-card.status.ts')
      writeFile(root, 'lib/apps/music-card.status.js')
      writeFile(root, 'lib/apps/music-card.status.d.ts')

      const pkg: PackageManifest = {
        main: './lib/index.js',
        types: './lib/index.d.ts',
        files: ['lib/', 'resources/', 'docs/release-checklist.md'],
        engines: { node: '>=20.0.0-rc.1' },
        karin: { web: './lib/web.config.js', apps: ['lib/apps'], 'ts-apps': ['src/apps'] }
      }
      expect(findPackageEntrypointViolations(root, pkg)).toEqual([])
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  it('flags missing built app modules, missing package.json files entries, and invalid engines.node', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hira-pkg-bad-'))
    try {
      writeFile(root, 'lib/index.js')
      writeFile(root, 'src/apps/update.ts')

      const pkg: PackageManifest = {
        main: './lib/index.js',
        types: './lib/index.d.ts',
        files: ['docs/deleted-doc.md'],
        engines: { node: 'node-20' },
        karin: { web: './lib/web.config.js', apps: ['lib/apps'], 'ts-apps': ['src/apps'] }
      }
      const violations = findPackageEntrypointViolations(root, pkg)
      expect(violations).toEqual(expect.arrayContaining([
        'missing types: ./lib/index.d.ts',
        'missing karin.web: ./lib/web.config.js',
        'missing web index: resources/web/index.html',
        'missing package.json files entry: docs/deleted-doc.md',
        'missing built app entry: lib/apps/update.js',
        'missing built app types: lib/apps/update.d.ts',
        'invalid engines.node constraint: node-20'
      ]))
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
})
