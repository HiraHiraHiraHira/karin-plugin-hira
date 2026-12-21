import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { findPackageEntrypointViolations, type PackageManifest } from './guardrails/helpers'
import { normalizeDtsNamespaceAliases } from '../tsdown.config'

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

  it('keeps emitted lib/**/*.d.ts free of nondeterministic numbered namespace aliases and dangling d.ts.map comments', () => {
    const libRoot = path.join(process.cwd(), 'lib')
    const dtsFiles: string[] = []
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) walk(full)
        else if (entry.name.endsWith('.d.ts')) dtsFiles.push(full)
      }
    }
    walk(libRoot)
    expect(dtsFiles.length).toBeGreaterThan(0)

    for (const file of dtsFiles) {
      const content = fs.readFileSync(file, 'utf8')
      expect(content, `${file} has numbered namespace alias`).not.toMatch(/^import \* as [A-Za-z_$][A-Za-z0-9_$]*\d+ from /m)
      expect(content, `${file} has dangling d.ts.map comment`).not.toMatch(/sourceMappingURL=.*\.d\.ts\.map/)
    }
  })

  it('normalizeDtsNamespaceAliases deterministically renames numbered aliases while avoiding collisions and string/member corruption', () => {
    const basic = [
      'import * as node_karin24 from "node-karin";',
      'declare const summary: node_karin24.Command<keyof node_karin24.MessageEventMap>;',
      '//# sourceMappingURL=summary.d.ts.map',
      'export { summary };'
    ].join('\n')
    expect(normalizeDtsNamespaceAliases(basic)).toBe([
      'import * as node_karin from "node-karin";',
      'declare const summary: node_karin.Command<keyof node_karin.MessageEventMap>;',
      'export { summary };'
    ].join('\n'))

    // Collision + property access + string literal edge case
    const colliding = [
      'import * as node_karin7 from "node-karin";',
      'declare const node_karin: "node_karin7";',
      'type Ref = { node_karin7: node_karin7.Message };'
    ].join('\n')
    expect(normalizeDtsNamespaceAliases(colliding)).toBe([
      'import * as node_karin_1 from "node-karin";',
      'declare const node_karin: "node_karin7";',
      'type Ref = { node_karin7: node_karin_1.Message };'
    ].join('\n'))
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
