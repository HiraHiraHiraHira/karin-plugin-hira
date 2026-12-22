import dns from 'node:dns/promises'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'

import axios from 'axios'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { downloadFile } from '@/runtime/downloader'

const { axiosGet } = vi.hoisted(() => ({ axiosGet: vi.fn() }))
vi.mock('axios', () => ({ default: { get: axiosGet } }))

describe('downloadFile', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('rejects oversized responses before leaving a partial output', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hira-download-limit-'))
    const output = path.join(root, 'video.mp4')
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1, 2, 3, 4]), {
      status: 200,
      headers: { 'content-length': '4', 'content-type': 'video/mp4' }
    })))

    await expect(downloadFile({
      url: 'https://cdn.example.test/video.mp4',
      output,
      maxBytes: 3
    })).rejects.toThrow('超过 3 字节限制')

    expect(fs.existsSync(output)).toBe(false)
    expect(fs.readdirSync(root)).toEqual([])
  })

  it('writes a successful download through a temporary file and renames it', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hira-download-ok-'))
    const output = path.join(root, 'audio.m4a')
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), {
      status: 200,
      headers: { 'content-length': '3', 'content-type': 'audio/mp4' }
    })))

    await expect(downloadFile({
      url: 'https://cdn.example.test/audio.m4a',
      output,
      maxBytes: 3
    })).resolves.toBe(output)

    expect(fs.readFileSync(output)).toEqual(Buffer.from([1, 2, 3]))
    expect(fs.readdirSync(root)).toEqual(['audio.m4a'])
  })

  it('cleans up .part-* temporary files when a chunked stream exceeds maxBytes mid-download', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hira-download-chunked-'))
    const output = path.join(root, 'video.mp4')
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2]))
        controller.enqueue(new Uint8Array([3, 4]))
        controller.close()
      }
    })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(stream, { status: 200 })))

    await expect(downloadFile({
      url: 'https://cdn.example.test/chunked.mp4',
      output,
      maxBytes: 3
    })).rejects.toThrow('超过 3 字节限制')

    expect(fs.existsSync(output)).toBe(false)
    expect(fs.readdirSync(root)).toEqual([])
  })

  it('redacts embedded proxy credentials if the proxy transport throws', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hira-download-proxy-'))
    const output = path.join(root, 'video.mp4')
    vi.mocked(axios.get).mockRejectedValueOnce(new Error('tunnel failed via http://alice:hunter2@10.0.0.2:7890'))

    const promise = downloadFile({
      url: 'https://cdn.example.test/video.mp4',
      output,
      proxy: 'http://alice:hunter2@10.0.0.2:7890'
    })
    await expect(promise).rejects.toThrow('http://***@10.0.0.2:7890')
    await expect(promise).rejects.not.toThrow('hunter2')
    expect(fs.readdirSync(root)).toEqual([])
  })

  it('blocks SSRF redirects to loopback/private hosts when validatePublic is enabled', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hira-download-ssrf-'))
    const output = path.join(root, 'audio.mp3')
    vi.spyOn(dns, 'lookup').mockResolvedValue([{ address: '93.184.216.34', family: 4 }] as never)
    const fetchMock = vi.fn(async () => new Response(null, {
      status: 302,
      headers: { location: 'http://127.0.0.1:8080/internal-secret' }
    }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(downloadFile({
      url: 'https://public.example.com/start.mp3',
      output,
      validatePublic: true
    })).rejects.toThrow('受限地址')

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fs.existsSync(output)).toBe(false)
    expect(fs.readdirSync(root)).toEqual([])
  })

  it('strips Cookie and Authorization headers across cross-origin redirects when validatePublic is enabled', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hira-download-xorigin-'))
    const output = path.join(root, 'audio.mp3')
    vi.spyOn(dns, 'lookup').mockResolvedValue([{ address: '93.184.216.34', family: 4 }] as never)
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url === 'https://a.example.com/track.mp3') {
        return new Response(null, { status: 302, headers: { location: 'https://cdn.example.net/real.mp3' } })
      }
      return new Response(new Uint8Array([9, 8, 7]), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(downloadFile({
      url: 'https://a.example.com/track.mp3',
      output,
      headers: { Cookie: 'sid=top-secret', Authorization: 'Bearer tok', Referer: 'https://a.example.com/' },
      validatePublic: true
    })).resolves.toBe(output)

    const secondInit = fetchMock.mock.calls[1]?.[1] as RequestInit | undefined
    const secondHeaders = new Headers(secondInit?.headers)
    expect(secondHeaders.get('cookie')).toBeNull()
    expect(secondHeaders.get('authorization')).toBeNull()
    expect(secondHeaders.get('referer')).toBe('https://a.example.com/')
  })

  it('blocks SSRF redirects and strips sensitive headers on the axios proxy branch when validatePublic is set', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hira-download-proxy-ssrf-'))
    const output = path.join(root, 'audio.mp3')
    axiosGet.mockReset()
    axiosGet.mockResolvedValueOnce({
      status: 302,
      headers: { location: 'http://127.0.0.1:8080/internal' },
      data: Readable.from([])
    })

    await expect(downloadFile({
      url: 'https://public.example.com/start.mp3',
      output,
      proxy: 'http://127.0.0.1:7890',
      validatePublic: 'no-dns'
    })).rejects.toThrow('受限地址')
    expect(axiosGet).toHaveBeenCalledTimes(1)

    axiosGet.mockReset()
    axiosGet
      .mockResolvedValueOnce({
        status: 302,
        headers: { location: 'https://cdn.example.net/final.mp3' },
        data: Readable.from([])
      })
      .mockResolvedValueOnce({
        status: 200,
        headers: {},
        data: Readable.from([Buffer.from([1, 2, 3])])
      })

    await expect(downloadFile({
      url: 'https://origin.example.com/start.mp3',
      output,
      proxy: 'http://127.0.0.1:7890',
      headers: { Cookie: 'sid=secret', Authorization: 'Bearer token', Referer: 'https://origin.example.com/' },
      validatePublic: 'no-dns'
    })).resolves.toBe(output)

    const secondOptions = axiosGet.mock.calls[1]?.[1] as { headers?: Record<string, string> } | undefined
    expect(secondOptions?.headers?.Cookie).toBeUndefined()
    expect(secondOptions?.headers?.Authorization).toBeUndefined()
    expect(secondOptions?.headers?.Referer).toBe('https://origin.example.com/')
  })

  it('rejects HTTP 200 HTML error pages when rejectTextResponse is enabled', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hira-download-html-'))
    const output = path.join(root, 'song.mp3')
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<!doctype html><html>404</html>', {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' }
    })))

    await expect(downloadFile({
      url: 'https://music.163.com/404',
      output,
      rejectTextResponse: true
    })).rejects.toThrow('网页或文本错误页')

    expect(fs.existsSync(output)).toBe(false)
    expect(fs.readdirSync(root)).toEqual([])
  })
})
