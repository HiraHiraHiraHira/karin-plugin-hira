import dns from 'node:dns/promises'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { validatePublicUrl } from '@/summary/urlSafety'

describe('summary URL safety', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it.each([
    'file:///C:/Windows/win.ini',
    'ftp://example.test/article',
    'http://127.0.0.1:8080/admin',
    'http://10.0.0.1/internal',
    'http://192.168.1.1/router',
    'http://[::1]/admin',
    'http://[::ffff:127.0.0.1]/admin',
    'http://[::127.0.0.1]/admin',
    'http://[64:ff9b::127.0.0.1]/admin',
    'http://[2002:7f00:1::]/admin',
    'http://[::ffff:0:127.0.0.1]/admin',
    'http://[2001::1]/teredo',
    'http://[64:ff9b:1::1]/nat64-local',
    'http://[100::1]/discard',
    'http://[2001:2::1]/bench',
    'http://[2001:10::1]/orchid',
    'http://[3fff::1]/doc',
    'http://[ff02::1]/multicast',
    'http://[fec0::1]/sitelocal',
    'https://user:password@example.test/article',
    'https://localhost/admin',
    'https://metadata.google.internal/computeMetadata/v1/'
  ])('rejects unsafe URL %s', async url => {
    await expect(validatePublicUrl(url)).rejects.toThrow()
  })

  it('allows public domain URLs resolving to public IPs including dotted-quad IPv4-mapped IPv6', async () => {
    vi.spyOn(dns, 'lookup').mockResolvedValueOnce([{ address: '93.184.216.34', family: 4 }] as never)
    const parsed = await validatePublicUrl('https://example.com/article')
    expect(parsed.hostname).toBe('example.com')

    vi.spyOn(dns, 'lookup').mockResolvedValueOnce([{ address: '::ffff:93.184.216.34', family: 6 }] as never)
    const mappedPublic = await validatePublicUrl('https://mapped.example.com/article')
    expect(mappedPublic.hostname).toBe('mapped.example.com')

    vi.spyOn(dns, 'lookup').mockResolvedValueOnce([{ address: '::ffff:127.0.0.1', family: 6 }] as never)
    await expect(validatePublicUrl('https://mapped-loopback.example.com/')).rejects.toThrow('受限地址')
  })

  it('rejects domain URLs that resolve to private or loopback IPs', async () => {
    vi.spyOn(dns, 'lookup').mockResolvedValueOnce([{ address: '127.0.0.1', family: 4 }] as never)
    await expect(validatePublicUrl('https://rebind.example.com/')).rejects.toThrow('受限地址')
  })

  it('rejects unresolvable domain URLs', async () => {
    vi.spyOn(dns, 'lookup').mockRejectedValueOnce(new Error('ENOTFOUND'))
    await expect(validatePublicUrl('https://missing.example.invalid/')).rejects.toThrow('无法解析')
  })
})
