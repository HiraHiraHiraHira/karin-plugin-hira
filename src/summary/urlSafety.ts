import dns from 'node:dns/promises'
import net from 'node:net'

import { DEFAULT_USER_AGENT, readResponseBytes } from '@/services/http'

const maxRedirects = 5
const maxPageBytes = 2 * 1024 * 1024
const pageTimeoutMs = 20_000

const ipv4ToNumber = (address: string) => address.split('.').reduce((total, part) => total * 256 + Number(part), 0)

const blockedIpv4Ranges: Array<[number, number]> = (
  [
    ['0.0.0.0', 8],
    ['10.0.0.0', 8],
    ['100.64.0.0', 10],
    ['127.0.0.0', 8],
    ['169.254.0.0', 16],
    ['172.16.0.0', 12],
    ['192.0.0.0', 24],
    ['192.0.2.0', 24],
    ['192.168.0.0', 16],
    ['198.18.0.0', 15],
    ['198.51.100.0', 24],
    ['203.0.113.0', 24],
    ['224.0.0.0', 4],
    ['240.0.0.0', 4]
  ] as Array<[string, number]>
).map(([base, prefix]) => {
  const start = ipv4ToNumber(base)
  return [start, start + 2 ** (32 - prefix)]
})

const isBlockedIpv4 = (address: string) => {
  const value = ipv4ToNumber(address)
  return blockedIpv4Ranges.some(([start, end]) => value >= start && value < end)
}

const expandIpv6 = (address: string) => {
  let clean = address.toLowerCase().split('%')[0]
  // 兼容点分 IPv4 尾部写法（如 DNS 返回 ::ffff:127.0.0.1 或 ::ffff:93.184.216.34）
  const lastColon = clean.lastIndexOf(':')
  if (lastColon !== -1 && clean.includes('.')) {
    const ipv4Tail = clean.slice(lastColon + 1)
    if (!net.isIPv4(ipv4Tail)) return undefined
    const octets = ipv4Tail.split('.').map(Number)
    const high = ((octets[0] << 8) | octets[1]).toString(16)
    const low = ((octets[2] << 8) | octets[3]).toString(16)
    clean = `${clean.slice(0, lastColon + 1)}${high}:${low}`
  }
  const halves = clean.split('::')
  if (halves.length > 2) return undefined
  const head = halves[0] ? halves[0].split(':').filter(Boolean) : []
  const tail = halves[1] ? halves[1].split(':').filter(Boolean) : []
  const missing = halves.length === 2 ? 8 - head.length - tail.length : 0
  if (missing < 0 || (halves.length === 1 && head.length !== 8)) return undefined
  const parts = [...head, ...Array.from({ length: missing }, () => '0'), ...tail]
  if (parts.length !== 8 || parts.some(part => !/^[0-9a-f]{1,4}$/.test(part))) return undefined
  return parts.map(part => Number.parseInt(part, 16))
}

const isBlockedIpv6 = (address: string) => {
  const parts = expandIpv6(address)
  if (!parts) return true
  const isZeroPrefix = parts.slice(0, 7).every(part => part === 0)
  if (isZeroPrefix && (parts[7] === 0 || parts[7] === 1)) return true
  const first = parts[0]
  if ((first & 0xfe00) === 0xfc00) return true // unique-local fc00::/7
  if ((first & 0xffc0) === 0xfe80) return true // link-local fe80::/10
  if ((first & 0xffc0) === 0xfec0) return true // deprecated site-local fec0::/10
  if ((first & 0xff00) === 0xff00) return true // multicast ff00::/8
  if (parts[0] === 0x2001 && parts[1] === 0x0db8) return true // documentation range 2001:db8::/32
  if (parts[0] === 0x3fff && (parts[1] & 0xf000) === 0) return true // documentation range 3fff::/20 (RFC 9637)
  if (parts[0] === 0x0100 && parts[1] === 0 && parts[2] === 0 && parts[3] === 0) return true // discard-only 100::/64
  if (parts[0] === 0x2001 && parts[1] === 0x0002 && parts[2] === 0) return true // benchmarking 2001:2::/48
  if (parts[0] === 0x2001 && ((parts[1] & 0xfff0) === 0x0010 || (parts[1] & 0xfff0) === 0x0020)) return true // ORCHID / ORCHIDv2

  // IPv4-mapped (::ffff:a.b.c.d), IPv4-compatible (::a.b.c.d), IPv4-translated (::ffff:0:a.b.c.d)
  const zero5 = parts.slice(0, 5).every(part => part === 0)
  if (zero5 && (parts[5] === 0xffff || parts[5] === 0)) {
    const ipv4 = `${parts[6] >> 8}.${parts[6] & 0xff}.${parts[7] >> 8}.${parts[7] & 0xff}`
    return isBlockedIpv4(ipv4)
  }
  if (parts.slice(0, 4).every(part => part === 0) && parts[4] === 0xffff && parts[5] === 0) {
    const ipv4 = `${parts[6] >> 8}.${parts[6] & 0xff}.${parts[7] >> 8}.${parts[7] & 0xff}`
    return isBlockedIpv4(ipv4)
  }
  // Teredo (2001:0000::/32) 可隧道封装任意 IPv4 地址，统一拦截
  if (parts[0] === 0x2001 && parts[1] === 0x0000) return true
  // NAT64 well-known prefix (64:ff9b::/96) 与 local-use prefix (64:ff9b:1::/48)
  if (parts[0] === 0x0064 && parts[1] === 0xff9b && parts[2] === 0x0001) return true
  if (parts[0] === 0x0064 && parts[1] === 0xff9b && parts.slice(2, 6).every(part => part === 0)) {
    const ipv4 = `${parts[6] >> 8}.${parts[6] & 0xff}.${parts[7] >> 8}.${parts[7] & 0xff}`
    return isBlockedIpv4(ipv4)
  }
  // 6to4 (2002::/16) 内嵌 IPv4
  if (parts[0] === 0x2002) {
    const ipv4 = `${parts[1] >> 8}.${parts[1] & 0xff}.${parts[2] >> 8}.${parts[2] & 0xff}`
    return isBlockedIpv4(ipv4)
  }
  return false
}

const isBlockedAddress = (address: string) => {
  const family = net.isIP(address)
  if (family === 4) return isBlockedIpv4(address)
  if (family === 6) return isBlockedIpv6(address)
  return true
}

const validateHostname = (hostname: string) => {
  const normalized = hostname.toLowerCase().replace(/\.$/, '')
  if (
    normalized === 'localhost'
    || normalized.endsWith('.localhost')
    || normalized === 'metadata'
    || normalized === 'metadata.google.internal'
    || normalized.endsWith('.internal')
    || normalized.endsWith('.local')
  ) throw new Error('网页地址指向受限主机')
}

export const validatePublicUrl = async (input: string, options?: { skipDns?: boolean }) => {
  let url: URL
  try {
    url = new URL(input)
  } catch {
    throw new Error('网页地址无效')
  }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('网页地址只允许 http 或 https')
  if (url.username || url.password) throw new Error('网页地址不能包含账号密码')

  const hostname = url.hostname.replace(/^\[|\]$/g, '')
  validateHostname(hostname)

  if (net.isIP(hostname) !== 0) {
    if (isBlockedAddress(hostname)) throw new Error('网页地址指向受限地址')
  } else if (!options?.skipDns) {
    let records: Array<{ address: string }>
    try {
      records = await dns.lookup(hostname, { all: true, verbatim: true })
    } catch {
      throw new Error('网页地址无法解析')
    }
    if (records.length === 0 || records.some(record => isBlockedAddress(record.address))) {
      throw new Error('网页地址解析到了受限地址')
    }
  }

  return url
}

const isRedirect = (status: number) => status >= 300 && status < 400

const isAllowedPageContent = (response: Response) => {
  const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  if (!contentType) return true
  return contentType === 'text/html'
    || contentType === 'application/xhtml+xml'
    || contentType === 'text/plain'
    || contentType.startsWith('text/')
}

export const fetchPublicPageText = async (input: string) => {
  let current = (await validatePublicUrl(input)).toString()

  for (let count = 0; count <= maxRedirects; count++) {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), pageTimeoutMs)
    try {
      const response = await fetch(current, {
        redirect: 'manual',
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        signal: controller.signal
      })
      if (isRedirect(response.status)) {
        const location = response.headers.get('location')
        await response.body?.cancel().catch(() => undefined)
        if (!location) throw new Error(`网页重定向缺少目标地址（HTTP ${response.status}）`)
        current = (await validatePublicUrl(new URL(location, current).toString())).toString()
        continue
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined)
        throw new Error(`网页请求失败：HTTP ${response.status}`)
      }
      if (!isAllowedPageContent(response)) {
        await response.body?.cancel().catch(() => undefined)
        throw new Error('目标地址不是可总结的文本网页')
      }

      const bytes = await readResponseBytes(response, maxPageBytes, controller.signal)
      return bytes.toString('utf8')
    } finally {
      clearTimeout(timeout)
    }
  }

  throw new Error('网页重定向次数超过限制')
}
