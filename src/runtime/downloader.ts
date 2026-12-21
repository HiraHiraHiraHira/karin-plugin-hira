import fs from 'node:fs'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web'

import axios from 'axios'

import { Config } from '@/config'
import { replaceFileAtomicSync } from '@/runtime/atomicWrite'
import { DEFAULT_USER_AGENT, redactUrlCredentials, toAxiosProxy } from '@/services/http'

export type DownloadOptions = {
  url: string
  output: string
  headers?: Record<string, string>
  timeoutMs?: number
  maxBytes?: number
  proxy?: string
}

const contentLengthOf = (value: unknown) => {
  const contentLength = typeof value === 'string' ? value : undefined
  const parsed = Number(contentLength)
  return Number.isFinite(parsed) ? parsed : undefined
}

const byteLimit = (maxBytes: number | undefined) => {
  if (maxBytes === undefined) return undefined
  let total = 0
  return new Transform({
    transform(chunk, _encoding, callback) {
      total += Buffer.byteLength(chunk)
      if (total > maxBytes) {
        callback(new Error(`下载内容超过 ${maxBytes} 字节限制`))
        return
      }
      callback(null, chunk)
    }
  })
}

const isWebReadableStream = (
  body: NodeJS.ReadableStream | ReadableStream<Uint8Array>
): body is ReadableStream<Uint8Array> => typeof (body as Partial<ReadableStream<Uint8Array>>).getReader === 'function'

const writeDownloadedBody = async (
  body: NodeJS.ReadableStream | ReadableStream<Uint8Array>,
  output: string,
  maxBytes?: number
) => {
  const source = isWebReadableStream(body)
    ? Readable.fromWeb(body as unknown as NodeWebReadableStream<Uint8Array>)
    : body
  const limiter = byteLimit(maxBytes)
  if (limiter) {
    await pipeline(source, limiter, fs.createWriteStream(output))
    return
  }
  await pipeline(source, fs.createWriteStream(output))
}

export const downloadFile = async (options: DownloadOptions) => {
  const timeoutMs = options.timeoutMs ?? Math.max(5, Config.runtime.downloadTimeoutSeconds) * 1000
  const maxBytes = options.maxBytes
  const temporaryOutput = `${options.output}.part-${process.pid}-${Math.random().toString(36).slice(2)}`
  fs.mkdirSync(path.dirname(options.output), { recursive: true })

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)

  try {
    const headers = {
      'User-Agent': DEFAULT_USER_AGENT,
      ...options.headers
    }

    if (options.proxy?.trim()) {
      const response = await axios.get<NodeJS.ReadableStream & { destroy?: () => void }>(options.url, {
        headers,
        timeout: timeoutMs,
        proxy: toAxiosProxy(options.proxy.trim()),
        responseType: 'stream',
        maxRedirects: 5,
        signal: controller.signal,
        validateStatus: () => true
      })
      if (response.status < 200 || response.status >= 300) {
        response.data?.destroy?.()
        throw new Error(`下载失败：HTTP ${response.status}`)
      }

      const contentLength = contentLengthOf(response.headers['content-length'])
      if (maxBytes !== undefined && contentLength !== undefined && contentLength > maxBytes) {
        response.data?.destroy?.()
        throw new Error(`下载内容超过 ${maxBytes} 字节限制`)
      }
      await writeDownloadedBody(response.data, temporaryOutput, maxBytes)
    } else {
      const response = await fetch(options.url, {
        headers,
        redirect: 'follow',
        signal: controller.signal
      })
      if (!response.ok || !response.body) {
        await response.body?.cancel().catch(() => undefined)
        throw new Error(`下载失败：HTTP ${response.status}`)
      }

      const contentLength = contentLengthOf(response.headers.get('content-length'))
      if (maxBytes !== undefined && contentLength !== undefined && contentLength > maxBytes) {
        await response.body.cancel()
        throw new Error(`下载内容超过 ${maxBytes} 字节限制`)
      }
      await writeDownloadedBody(response.body, temporaryOutput, maxBytes)
    }

    replaceFileAtomicSync(temporaryOutput, options.output)
    return options.output
  } catch (error) {
    fs.rmSync(temporaryOutput, { force: true })
    if (error instanceof Error) {
      const sanitized = redactUrlCredentials(error.message)
      if (sanitized !== error.message) throw new Error(sanitized, { cause: error })
    }
    throw error
  } finally {
    clearTimeout(timeout)
  }
}
