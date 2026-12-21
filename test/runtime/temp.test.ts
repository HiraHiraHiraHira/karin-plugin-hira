import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { karinPathTemp } from 'node-karin/root'
import { describe, expect, it, vi } from 'vitest'

import { defaultConfig } from '@/config/defaults'
import type { HiraConfig } from '@/types/config'

const runtimeConfigMock = vi.hoisted(() => ({
  runtime: {
    tempRoot: '',
    cleanupEnabled: true,
    cleanupMaxAgeMinutes: 120,
    ffmpegPath: 'ffmpeg',
    downloadTimeoutSeconds: 60,
    maxVideoFileSizeBytes: 200 * 1024 * 1024,
    maxAudioFileSizeBytes: 100 * 1024 * 1024,
    maxPreviewCoverBytes: 10 * 1024 * 1024,
    maxTempBytes: 2 * 1024 * 1024 * 1024
  } as HiraConfig['runtime']
}))

vi.mock('@/config', () => ({ Config: runtimeConfigMock }))

import { cleanupOldFiles, cleanupRuntimeTemp, defaultTempRoot, ensureTempDir, getTempUsageBytes, isSubPath, withTempScope } from '@/runtime/temp'

describe('runtime temp helpers', () => {
  it('默认临时目录放在协议端可见的 Karin 共享 temp 下', () => {
    const root = defaultTempRoot()

    expect(isSubPath(karinPathTemp, root)).toBe(true)
    expect(path.basename(root)).toBe('karin-plugin-hira')
  })

  it('creates named temp directories under the configured root', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hira-temp-'))
    const dir = ensureTempDir(root, 'music')

    expect(fs.existsSync(dir)).toBe(true)
    expect(isSubPath(root, dir)).toBe(true)
    expect(path.basename(dir)).toBe('music')
  })

  it('reports the total size of files under the temp root', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hira-usage-'))
    fs.writeFileSync(path.join(root, 'a.tmp'), '123')
    fs.mkdirSync(path.join(root, 'nested'))
    fs.writeFileSync(path.join(root, 'nested', 'b.tmp'), '12345')

    expect(getTempUsageBytes(root)).toBe(8)
  })

  it('only cleans files older than the cutoff and reports deleted counts', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hira-clean-'))
    const oldFile = path.join(root, 'old.tmp')
    const newFile = path.join(root, 'new.tmp')
    fs.writeFileSync(oldFile, 'old')
    fs.writeFileSync(newFile, 'new')
    const oldTime = new Date(Date.now() - 10_000)
    fs.utimesSync(oldFile, oldTime, oldTime)

    const result = cleanupOldFiles(root, Date.now() - 5_000)

    expect(result.deletedFiles).toBe(1)
    expect(result.deletedDirs).toBe(0)
    expect(fs.existsSync(oldFile)).toBe(false)
    expect(fs.existsSync(newFile)).toBe(true)
  })

  it('withTempScope auto-cleans unretained temp files on normal exit and error, while preserving retained output', async () => {
    const intermediateFiles: string[] = []
    const retained = await withTempScope('test-scope', async (temp) => {
      const a = temp.createPath('m4a')
      const b = temp.createPath('mp4')
      const finalOut = temp.createPath('mp4')
      fs.writeFileSync(a, 'audio')
      fs.writeFileSync(b, 'raw-video')
      fs.writeFileSync(finalOut, 'final-video')
      intermediateFiles.push(a, b)
      temp.release(a)
      expect(fs.existsSync(a)).toBe(false)
      return temp.retain(finalOut)
    })

    expect(fs.existsSync(intermediateFiles[0])).toBe(false)
    expect(fs.existsSync(intermediateFiles[1])).toBe(false)
    expect(fs.existsSync(retained)).toBe(true)
    fs.rmSync(retained, { force: true })

    let leakedPath = ''
    await expect(withTempScope('test-scope', async (temp) => {
      leakedPath = temp.createPath('mp4')
      fs.writeFileSync(leakedPath, 'partial')
      throw new Error('boom')
    })).rejects.toThrow('boom')
    expect(fs.existsSync(leakedPath)).toBe(false)
  })

  it('evicts oldest temp files first when exceeding maxTempBytes while sparing active .part-* downloads', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hira-quota-'))
    try {
      const now = Date.now()
      const oldest = path.join(root, '1-oldest.mp4')
      const middle = path.join(root, '2-middle.mp4')
      const activePart = path.join(root, '3-active.mp4.part-123-abc')
      const newest = path.join(root, '4-newest.mp4')

      fs.writeFileSync(oldest, Buffer.alloc(60))
      fs.writeFileSync(middle, Buffer.alloc(60))
      fs.writeFileSync(activePart, Buffer.alloc(60))
      fs.writeFileSync(newest, Buffer.alloc(60))

      // Active .part-* has recent mtime (<5min) so it must not be evicted; oldest/middle are evicted first
      fs.utimesSync(oldest, new Date(now - 40_000), new Date(now - 40_000))
      fs.utimesSync(middle, new Date(now - 30_000), new Date(now - 30_000))
      fs.utimesSync(activePart, new Date(now - 10_000), new Date(now - 10_000))
      fs.utimesSync(newest, new Date(now - 5_000), new Date(now - 5_000))

      Object.assign(runtimeConfigMock.runtime, defaultConfig.runtime, {
        tempRoot: root,
        cleanupEnabled: true,
        cleanupMaxAgeMinutes: 120,
        maxTempBytes: 120
      })

      const result = cleanupRuntimeTemp()
      expect(result.deletedFiles).toBe(2)
      expect(fs.existsSync(oldest)).toBe(false)
      expect(fs.existsSync(middle)).toBe(false)
      expect(fs.existsSync(activePart)).toBe(true)
      expect(fs.existsSync(newest)).toBe(true)
      expect(getTempUsageBytes(root)).toBe(120)
    } finally {
      Object.assign(runtimeConfigMock.runtime, defaultConfig.runtime)
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
})
