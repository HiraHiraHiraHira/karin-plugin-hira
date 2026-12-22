import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { sendWithMediaRetry, withCacheBuster } from '@/services/mediaRetry'

const runtimeMocks = vi.hoisted(() => ({
  downloadFile: vi.fn(),
  createTempFilePath: vi.fn()
}))

vi.mock('@/runtime/downloader', async () => {
  // vi.mock 工厂会被提升, 只能用动态 import 拿到真实文件系统写入下载结果.
  const fsActual = await import('node:fs')
  runtimeMocks.downloadFile.mockImplementation(async (options: { output: string }) => {
    fsActual.writeFileSync(options.output, Buffer.alloc(2048, 1))
    return options.output
  })
  return { downloadFile: runtimeMocks.downloadFile }
})

vi.mock('@/runtime/temp', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/runtime/temp')>()
  runtimeMocks.createTempFilePath.mockImplementation((_scope: string, ext: string) => (
    path.join(os.tmpdir(), `hira-media-retry-${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`)
  ))
  return {
    ...actual,
    createTempFilePath: runtimeMocks.createTempFilePath
  }
})

describe('sendWithMediaRetry', () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  it('downloads images inside fake forward nodes and retries with file:// local files', async () => {
    let retriedImageSize: number | undefined
    const send = vi.fn(async (payload?: unknown) => {
      const forwarded = payload as Array<{ message?: Array<{ file?: string }> }> | undefined
      const file = forwarded?.[0]?.message?.[1]?.file
      if (file && file.startsWith('file://')) {
        retriedImageSize = fs.statSync(file.slice('file://'.length)).size
      }
      return { messageId: 'ok' } as unknown
    })
    send.mockRejectedValueOnce(new Error('risk control'))
    const nodes = [{
      type: 'node',
      subType: 'fake',
      userId: '10001',
      nickname: '发帖人',
      message: [
        { type: 'text', text: '正文' },
        { type: 'image', file: 'https://img.example.test/a.jpg?w=1080' }
      ]
    }]

    const result = await sendWithMediaRetry(send, nodes, { proxy: 'http://127.0.0.1:7890' })

    expect(result).toEqual({ messageId: 'ok' })
    expect(send).toHaveBeenCalledTimes(2)
    expect(runtimeMocks.downloadFile).toHaveBeenCalledWith(expect.objectContaining({
      url: 'https://img.example.test/a.jpg?w=1080',
      proxy: 'http://127.0.0.1:7890',
      validatePublic: 'no-dns',
      maxBytes: 10 * 1024 * 1024,
      headers: expect.objectContaining({ Referer: 'https://img.example.test/' })
    }))
    const retried = send.mock.calls[1]?.[0] as typeof nodes
    const image = retried[0]?.message?.[1] as { file?: string }
    expect(image.file).toMatch(/^file:\/\/.*\.jpg$/)
    // 本地副本在发送时必须已追加随机字节（否则 QQ 侧 hash 不变仍会风控），发完后及时清理临时文件。
    expect(retriedImageSize).toBe(2053)
    expect(fs.existsSync((image.file as string).slice('file://'.length))).toBe(false)
  })

  it('falls back to cache-busted urls when localizing fails', async () => {
    runtimeMocks.downloadFile.mockRejectedValue(new Error('download failed'))
    const send = vi.fn(async (_payload?: unknown) => ({ messageId: 'ok' }) as unknown)
    send.mockRejectedValueOnce(new Error('risk control'))
    const payload = [{ type: 'image', file: 'https://img.example.test/b.jpg' }]

    await sendWithMediaRetry(send, payload)

    const retried = send.mock.calls[1]?.[0] as Array<{ file?: string }>
    expect(retried[0]?.file).toMatch(/^https:\/\/img\.example\.test\/b\.jpg\?hira-retry=/)
  })

  it('enforces a global 4-download concurrency cap across nested forward nodes', async () => {
    let active = 0
    let peak = 0
    runtimeMocks.downloadFile.mockImplementation(async (options: { output: string }) => {
      active += 1
      peak = Math.max(peak, active)
      await new Promise(resolve => setTimeout(resolve, 15))
      fs.writeFileSync(options.output, Buffer.alloc(2048, 1))
      active -= 1
      return options.output
    })

    const send = vi.fn(async () => ({ messageId: 'ok' }) as unknown)
    send.mockRejectedValueOnce(new Error('risk control'))
    // 4 个合并转发节点 × 每节点 3 张图 = 12 张图，全局峰值并发必须 <= 4
    const nodes = Array.from({ length: 4 }, (_node, nodeIndex) => ({
      type: 'node',
      subType: 'fake',
      userId: '10001',
      nickname: `节点${nodeIndex}`,
      message: Array.from({ length: 3 }, (_img, imgIndex) => ({
        type: 'image',
        file: `https://img.example.test/n${nodeIndex}-i${imgIndex}.jpg`
      }))
    }))

    await sendWithMediaRetry(send, nodes)

    expect(runtimeMocks.downloadFile).toHaveBeenCalledTimes(12)
    expect(runtimeMocks.downloadFile).toHaveBeenCalledWith(expect.objectContaining({ validatePublic: true }))
    expect(peak).toBeGreaterThan(1)
    expect(peak).toBeLessThanOrEqual(4)
  })
})

describe('withCacheBuster', () => {
  it('keeps signed urls untouched', () => {
    expect(withCacheBuster('https://cdn.example.test/a.jpg?X-Amz-Signature=abc')).toBe('https://cdn.example.test/a.jpg?X-Amz-Signature=abc')
  })
})
