import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { parseImageDimensions, resetImageSizeCache, resolveImageDimensions } from '@/antispam/imageSize'

const httpMocks = vi.hoisted(() => ({
  fetchResponse: vi.fn()
}))

vi.mock('@/services/http', async importOriginal => {
  const actual = await importOriginal<typeof import('@/services/http')>()
  return {
    ...actual,
    fetchResponse: httpMocks.fetchResponse
  }
})

export const makeGifHeader = (width: number, height: number, version: 'GIF87a' | 'GIF89a' = 'GIF89a') => {
  const buf = Buffer.alloc(16)
  buf.write(version, 0, 'ascii')
  buf.writeUInt16LE(width, 6)
  buf.writeUInt16LE(height, 8)
  return buf
}

export const makePngHeader = (width: number, height: number) => {
  const buf = Buffer.alloc(24)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0)
  buf.writeUInt32BE(13, 8)
  buf.write('IHDR', 12, 'ascii')
  buf.writeUInt32BE(width, 16)
  buf.writeUInt32BE(height, 20)
  return buf
}

export const makeJpegHeader = (width: number, height: number, sofMarker = 0xc0) => {
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x08, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01])
  const sof = Buffer.alloc(11)
  sof[0] = 0xff
  sof[1] = 0xff // extra 0xFF padding byte allowed by JPEG spec
  sof[2] = sofMarker
  sof.writeUInt16BE(8, 3)
  sof[5] = 8 // sample precision
  sof.writeUInt16BE(height, 6)
  sof.writeUInt16BE(width, 8)
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof])
}

export const makeWebpVp8Header = (width: number, height: number) => {
  const buf = Buffer.alloc(30)
  buf.write('RIFF', 0, 'ascii')
  buf.writeUInt32LE(22, 4)
  buf.write('WEBP', 8, 'ascii')
  buf.write('VP8 ', 12, 'ascii')
  buf.writeUInt32LE(10, 16)
  buf[20] = 0x00 // keyframe (bit 0 = 0)
  buf[23] = 0x9d
  buf[24] = 0x01
  buf[25] = 0x2a
  buf.writeUInt16LE(width & 0x3fff, 26)
  buf.writeUInt16LE(height & 0x3fff, 28)
  return buf
}

export const makeWebpVp8lHeader = (width: number, height: number) => {
  const buf = Buffer.alloc(25)
  buf.write('RIFF', 0, 'ascii')
  buf.writeUInt32LE(17, 4)
  buf.write('WEBP', 8, 'ascii')
  buf.write('VP8L', 12, 'ascii')
  buf.writeUInt32LE(5, 16)
  buf[20] = 0x2f
  const w = width - 1
  const h = height - 1
  buf[21] = w & 0xff
  buf[22] = ((w >> 8) & 0x3f) | ((h & 0x03) << 6)
  buf[23] = (h >> 2) & 0xff
  buf[24] = (h >> 10) & 0x0f
  return buf
}

export const makeWebpVp8xHeader = (width: number, height: number) => {
  const buf = Buffer.alloc(30)
  buf.write('RIFF', 0, 'ascii')
  buf.writeUInt32LE(22, 4)
  buf.write('WEBP', 8, 'ascii')
  buf.write('VP8X', 12, 'ascii')
  buf.writeUInt32LE(10, 16)
  const w = width - 1
  const h = height - 1
  buf[24] = w & 0xff
  buf[25] = (w >> 8) & 0xff
  buf[26] = (w >> 16) & 0xff
  buf[27] = h & 0xff
  buf[28] = (h >> 8) & 0xff
  buf[29] = (h >> 16) & 0xff
  return buf
}

describe('parseImageDimensions', () => {
  it('parses GIF87a and GIF89a headers', () => {
    expect(parseImageDimensions(makeGifHeader(480, 270, 'GIF89a'))).toEqual({ width: 480, height: 270 })
    expect(parseImageDimensions(makeGifHeader(320, 240, 'GIF87a'))).toEqual({ width: 320, height: 240 })
  })

  it('parses PNG IHDR headers', () => {
    expect(parseImageDimensions(makePngHeader(1280, 720))).toEqual({ width: 1280, height: 720 })
    expect(parseImageDimensions(new Uint8Array(makePngHeader(640, 480)))).toEqual({ width: 640, height: 480 })
  })

  it('parses JPEG SOF0 and progressive SOF2 headers', () => {
    expect(parseImageDimensions(makeJpegHeader(1920, 1080, 0xc0))).toEqual({ width: 1920, height: 1080 })
    expect(parseImageDimensions(makeJpegHeader(480, 270, 0xc2))).toEqual({ width: 480, height: 270 })
  })

  it('parses WebP VP8, VP8L, and VP8X headers', () => {
    expect(parseImageDimensions(makeWebpVp8Header(640, 360))).toEqual({ width: 640, height: 360 })
    expect(parseImageDimensions(makeWebpVp8lHeader(480, 270))).toEqual({ width: 480, height: 270 })
    expect(parseImageDimensions(makeWebpVp8xHeader(1024, 768))).toEqual({ width: 1024, height: 768 })
  })

  it('returns null for unknown, truncated, zero, or out-of-range dimensions', () => {
    expect(parseImageDimensions(Buffer.from('not-an-image'))).toBeNull()
    expect(parseImageDimensions(Buffer.alloc(0))).toBeNull()
    expect(parseImageDimensions(makeGifHeader(480, 270).subarray(0, 8))).toBeNull()
    expect(parseImageDimensions(makePngHeader(1280, 720).subarray(0, 20))).toBeNull()
    expect(parseImageDimensions(makeJpegHeader(1280, 720).subarray(0, 16))).toBeNull()
    expect(parseImageDimensions(makeWebpVp8Header(640, 360).subarray(0, 20))).toBeNull()
    expect(parseImageDimensions(makeWebpVp8lHeader(480, 270).subarray(0, 22))).toBeNull()
    expect(parseImageDimensions(makeWebpVp8xHeader(480, 270).subarray(0, 26))).toBeNull()
    expect(parseImageDimensions(makeGifHeader(0, 270))).toBeNull()
    expect(parseImageDimensions(makePngHeader(25000, 100))).toBeNull()
  })
})

describe('resolveImageDimensions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetImageSizeCache()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('uses element width/height directly without network requests', async () => {
    const dims = await resolveImageDimensions({
      type: 'image',
      width: 480,
      height: 270,
      url: 'https://example.com/a.gif'
    })

    expect(dims).toEqual({ width: 480, height: 270 })
    expect(httpMocks.fetchResponse).not.toHaveBeenCalled()
  })

  it('skips network fetch for non-http(s) sources such as base64 or file paths', async () => {
    expect(await resolveImageDimensions({ type: 'image', file: 'base64://abc' })).toBeNull()
    expect(await resolveImageDimensions({ type: 'image', file: 'file:///tmp/a.png' })).toBeNull()
    expect(await resolveImageDimensions({ type: 'image', file: '/local/a.png' })).toBeNull()
    expect(httpMocks.fetchResponse).not.toHaveBeenCalled()
  })

  it('fetches 4KB range header, caches by image identity across different rkeys, and deduplicates concurrent fetches', async () => {
    httpMocks.fetchResponse.mockImplementation(async () => new Response(makeGifHeader(480, 270), { status: 206 }))

    const [first, concurrent] = await Promise.all([
      resolveImageDimensions({
        type: 'image',
        file: 'https://multimedia.nt.qq.com.cn/download?fileid=IMG_1&rkey=AAA'
      }),
      resolveImageDimensions({
        type: 'image',
        file: 'https://multimedia.nt.qq.com.cn/download?fileid=IMG_1&rkey=BBB'
      })
    ])

    expect(first).toEqual({ width: 480, height: 270 })
    expect(concurrent).toEqual({ width: 480, height: 270 })
    expect(httpMocks.fetchResponse).toHaveBeenCalledTimes(1)
    expect(httpMocks.fetchResponse).toHaveBeenCalledWith(
      'https://multimedia.nt.qq.com.cn/download?fileid=IMG_1&rkey=AAA',
      expect.objectContaining({
        headers: { Range: 'bytes=0-4095' },
        timeoutMs: 2500,
        retry: false
      })
    )

    // Subsequent call with a different rkey still hits cache
    const cached = await resolveImageDimensions({
      type: 'image',
      file: 'https://multimedia.nt.qq.com.cn/download?fileid=IMG_1&rkey=CCC'
    })
    expect(cached).toEqual({ width: 480, height: 270 })
    expect(httpMocks.fetchResponse).toHaveBeenCalledTimes(1)
  })

  it('returns null on HTTP failure or exception and respects short failure TTL', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-23T12:00:00Z'))

    httpMocks.fetchResponse.mockRejectedValueOnce(new Error('timeout'))
    const failed = await resolveImageDimensions({ type: 'image', md5: 'FAIL_1', url: 'https://example.com/fail.gif' })
    expect(failed).toBeNull()
    expect(httpMocks.fetchResponse).toHaveBeenCalledTimes(1)

    // Within 60s failure TTL: served from cache without refetching
    vi.advanceTimersByTime(30_000)
    expect(await resolveImageDimensions({ type: 'image', md5: 'FAIL_1', url: 'https://example.com/fail.gif' })).toBeNull()
    expect(httpMocks.fetchResponse).toHaveBeenCalledTimes(1)

    // After 60s failure TTL expires: retries and succeeds
    vi.advanceTimersByTime(31_000)
    httpMocks.fetchResponse.mockResolvedValueOnce(new Response(makePngHeader(1280, 720), { status: 206 }))
    expect(await resolveImageDimensions({ type: 'image', md5: 'FAIL_1', url: 'https://example.com/fail.gif' }))
      .toEqual({ width: 1280, height: 720 })
    expect(httpMocks.fetchResponse).toHaveBeenCalledTimes(2)
  })
})
