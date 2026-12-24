import { imageIdentity, type ImageDimensions, type SignatureElement } from '@/antispam/service'
import { fetchResponse, readResponseBytes } from '@/services/http'

export type { ImageDimensions }

export type ImageSizeElement = SignatureElement & {
  width?: number
  height?: number
}

type CacheEntry = {
  dims: ImageDimensions | null
  at: number
}

const maxImageDimension = 20_000
const rangeHeader = 'bytes=0-4095'
const fetchTimeoutMs = 2500
const maxReadBytes = 128 * 1024
const successTtlMs = 30 * 60 * 1000
const failureTtlMs = 60 * 1000
const maxCacheEntries = 1000

const sizeCache = new Map<string, CacheEntry>()
const inflightRequests = new Map<string, Promise<ImageDimensions | null>>()

export const resetImageSizeCache = () => {
  sizeCache.clear()
  inflightRequests.clear()
}

const validDimensions = (width: number, height: number): ImageDimensions | null => {
  if (
    !Number.isInteger(width)
    || !Number.isInteger(height)
    || width <= 0
    || height <= 0
    || width > maxImageDimension
    || height > maxImageDimension
  ) {
    return null
  }
  return { width, height }
}

const readUInt16LE = (buf: Uint8Array, offset: number) => buf[offset] | (buf[offset + 1] << 8)
const readUInt16BE = (buf: Uint8Array, offset: number) => (buf[offset] << 8) | buf[offset + 1]
const readUInt24LE = (buf: Uint8Array, offset: number) => buf[offset] | (buf[offset + 1] << 8) | (buf[offset + 2] << 16)
const readUInt32BE = (buf: Uint8Array, offset: number) => (
  (((buf[offset] << 24) >>> 0) + (buf[offset + 1] << 16) + (buf[offset + 2] << 8) + buf[offset + 3])
)

const isAsciiAt = (buf: Uint8Array, offset: number, text: string) => {
  if (offset + text.length > buf.length) return false
  for (let i = 0; i < text.length; i += 1) {
    if (buf[offset + i] !== text.charCodeAt(i)) return false
  }
  return true
}

const parseGifDimensions = (buf: Uint8Array): ImageDimensions | null => {
  if (buf.length < 10) return null
  if (!isAsciiAt(buf, 0, 'GIF87a') && !isAsciiAt(buf, 0, 'GIF89a')) return null
  return validDimensions(readUInt16LE(buf, 6), readUInt16LE(buf, 8))
}

const parsePngDimensions = (buf: Uint8Array): ImageDimensions | null => {
  if (buf.length < 24) return null
  if (
    buf[0] !== 0x89
    || buf[1] !== 0x50
    || buf[2] !== 0x4e
    || buf[3] !== 0x47
    || buf[4] !== 0x0d
    || buf[5] !== 0x0a
    || buf[6] !== 0x1a
    || buf[7] !== 0x0a
  ) {
    return null
  }
  if (!isAsciiAt(buf, 12, 'IHDR')) return null
  return validDimensions(readUInt32BE(buf, 16), readUInt32BE(buf, 20))
}

const parseWebpDimensions = (buf: Uint8Array): ImageDimensions | null => {
  if (buf.length < 16) return null
  if (!isAsciiAt(buf, 0, 'RIFF') || !isAsciiAt(buf, 8, 'WEBP')) return null

  if (isAsciiAt(buf, 12, 'VP8 ')) {
    if (buf.length < 30) return null
    // 关键帧标记 bit 0 必须为 0，且第 23..25 字节为 VP8 起始码 9D 01 2A
    if ((buf[20] & 0x01) !== 0 || buf[23] !== 0x9d || buf[24] !== 0x01 || buf[25] !== 0x2a) return null
    const width = readUInt16LE(buf, 26) & 0x3fff
    const height = readUInt16LE(buf, 28) & 0x3fff
    return validDimensions(width, height)
  }

  if (isAsciiAt(buf, 12, 'VP8L')) {
    if (buf.length < 25 || buf[20] !== 0x2f) return null
    const b0 = buf[21]
    const b1 = buf[22]
    const b2 = buf[23]
    const b3 = buf[24]
    const width = 1 + (b0 | ((b1 & 0x3f) << 8))
    const height = 1 + (((b1 & 0xc0) >> 6) | (b2 << 2) | ((b3 & 0x0f) << 10))
    return validDimensions(width, height)
  }

  if (isAsciiAt(buf, 12, 'VP8X')) {
    if (buf.length < 30) return null
    const width = 1 + readUInt24LE(buf, 24)
    const height = 1 + readUInt24LE(buf, 27)
    return validDimensions(width, height)
  }

  return null
}

const isSofMarker = (marker: number) => (
  (marker >= 0xc0 && marker <= 0xc3)
  || (marker >= 0xc5 && marker <= 0xc7)
  || (marker >= 0xc9 && marker <= 0xcb)
  || (marker >= 0xcd && marker <= 0xcf)
)

const parseJpegDimensions = (buf: Uint8Array): ImageDimensions | null => {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null
  let offset = 2
  while (offset < buf.length) {
    if (buf[offset] !== 0xff) return null
    while (offset < buf.length && buf[offset] === 0xff) offset += 1
    if (offset >= buf.length) return null
    const marker = buf[offset]
    offset += 1

    if (marker === 0x00 || marker === 0xd9 || marker === 0xda) return null
    if (marker === 0x01 || marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7)) continue

    if (offset + 2 > buf.length) return null
    const segmentLength = readUInt16BE(buf, offset)
    if (segmentLength < 2) return null

    if (isSofMarker(marker)) {
      if (segmentLength < 7 || offset + 7 > buf.length) return null
      const height = readUInt16BE(buf, offset + 3)
      const width = readUInt16BE(buf, offset + 5)
      return validDimensions(width, height)
    }

    offset += segmentLength
  }
  return null
}

/** 从图片文件头字节解析宽高（纯函数无依赖），支持 GIF / PNG / JPEG / WebP */
export const parseImageDimensions = (buf: Buffer | Uint8Array): ImageDimensions | null => {
  if (!buf || buf.byteLength < 4) return null
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  return (
    parseGifDimensions(bytes)
    ?? parsePngDimensions(bytes)
    ?? parseWebpDimensions(bytes)
    ?? parseJpegDimensions(bytes)
  )
}

export const extractElementDimensions = (element: ImageSizeElement): ImageDimensions | null => {
  if (typeof element.width !== 'number' || typeof element.height !== 'number') return null
  if (!Number.isFinite(element.width) || !Number.isFinite(element.height)) return null
  return validDimensions(Math.trunc(element.width), Math.trunc(element.height))
}

const extractHttpImageUrl = (element: ImageSizeElement): string | null => {
  for (const raw of [element.url, element.file]) {
    if (typeof raw !== 'string') continue
    const trimmed = raw.trim()
    if (!/^https?:\/\//i.test(trimmed)) continue
    try {
      const parsed = new URL(trimmed)
      if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && !parsed.username && !parsed.password) {
        return parsed.toString()
      }
    } catch {
      continue
    }
  }
  return null
}

const isCacheEntryExpired = (entry: CacheEntry, now: number) => (
  now - entry.at >= (entry.dims ? successTtlMs : failureTtlMs)
)

const readCachedDimensions = (key: string, now: number): { hit: true, dims: ImageDimensions | null } | { hit: false } => {
  const entry = sizeCache.get(key)
  if (!entry) return { hit: false }
  if (isCacheEntryExpired(entry, now)) {
    sizeCache.delete(key)
    return { hit: false }
  }
  return { hit: true, dims: entry.dims }
}

const writeCachedDimensions = (key: string, dims: ImageDimensions | null, now: number) => {
  sizeCache.delete(key)
  sizeCache.set(key, { dims, at: now })
  if (sizeCache.size <= maxCacheEntries) return

  for (const [entryKey, entry] of sizeCache) {
    if (isCacheEntryExpired(entry, now)) sizeCache.delete(entryKey)
  }
  while (sizeCache.size > maxCacheEntries) {
    const oldest = sizeCache.keys().next().value
    if (oldest === undefined) break
    sizeCache.delete(oldest)
  }
}

const fetchImageDimensions = async (url: string): Promise<ImageDimensions | null> => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), fetchTimeoutMs)
  try {
    const res = await fetchResponse(url, {
      headers: { Range: rangeHeader },
      timeoutMs: fetchTimeoutMs,
      retry: false,
      signal: controller.signal
    })
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined)
      return null
    }
    const bytes = await readResponseBytes(res, maxReadBytes, controller.signal)
    return parseImageDimensions(bytes)
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 按优先级获取单张图片尺寸：
 * 1. element.width / element.height（Milky 等协议端自带，零请求）
 * 2. 进程内缓存（按 imageIdentity 索引）
 * 3. Range 请求前 4KB 解析图片头
 */
export const resolveImageDimensions = async (element: ImageSizeElement): Promise<ImageDimensions | null> => {
  const direct = extractElementDimensions(element)
  if (direct) return direct

  const now = Date.now()
  const identity = imageIdentity(element)
  if (identity) {
    const cached = readCachedDimensions(identity, now)
    if (cached.hit) return cached.dims
  }

  const url = extractHttpImageUrl(element)
  if (!url) return null

  const cacheKey = identity || url
  const cachedByUrl = cacheKey !== identity ? readCachedDimensions(cacheKey, now) : { hit: false as const }
  if (cachedByUrl.hit) return cachedByUrl.dims

  const pending = inflightRequests.get(cacheKey)
  if (pending) return pending

  const task = fetchImageDimensions(url)
    .then(dims => {
      writeCachedDimensions(cacheKey, dims, Date.now())
      return dims
    })
    .finally(() => {
      inflightRequests.delete(cacheKey)
    })

  inflightRequests.set(cacheKey, task)
  return task
}
