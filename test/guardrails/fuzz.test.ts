import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { defaultConfig } from '@/config/defaults'
import { maskSensitiveConfig, restoreMaskedSecrets, SENSITIVE_CONFIG_MASK } from '@/config/sensitive'
import { validateHiraConfig } from '@/config/validation'
import { parseLightCommand } from '@/light/commandParser'
import { parseMemeCommand } from '@/meme/commandParser'
import { parseMusicCommand } from '@/music/commandParser'
import { normalizeAcfunVideo } from '@/resolvers/acfun'
import { normalizeBilibiliVideoInfo } from '@/resolvers/bilibili'
import { normalizeDouyinDetail, normalizeDouyinSsrHtml } from '@/resolvers/douyin'
import { normalizeGeneralApiResponse } from '@/resolvers/general'
import { matchResolver } from '@/resolvers/matcher'
import { normalizePipixiaRenderData } from '@/resolvers/pipixia'
import { normalizeTiebaPost } from '@/resolvers/tieba'
import { extractFirstUrl, normalizeSharedUrl } from '@/resolvers/url'
import { normalizeWeiboComments, normalizeWeiboStatus } from '@/resolvers/weibo'
import { normalizeXiaoheiheGame, normalizeXiaoheihePost } from '@/resolvers/xiaoheihe'
import { normalizeXiaohongshuNote } from '@/resolvers/xiaohongshu'
import { isSemverGreater } from '@/runtime/semver'
import { validatePublicUrl } from '@/summary/urlSafety'
import { parseSwitchCommand } from '@/switches/commandParser'
import { parseTranslateCommand } from '@/translate/commandParser'

import { validateConfig as validateWebConfig } from '../../web/src/components/common/config-panel/validation'

const octet = fc.integer({ min: 0, max: 255 })

const privateIpv4Arb = fc.oneof(
  fc.tuple(octet, octet, octet).map(([b, c, d]) => `127.${b}.${c}.${d}`),
  fc.tuple(octet, octet, octet).map(([b, c, d]) => `10.${b}.${c}.${d}`),
  fc.tuple(fc.integer({ min: 16, max: 31 }), octet, octet).map(([b, c, d]) => `172.${b}.${c}.${d}`),
  fc.tuple(octet, octet).map(([c, d]) => `192.168.${c}.${d}`),
  fc.tuple(octet, octet).map(([c, d]) => `169.254.${c}.${d}`),
  fc.tuple(fc.integer({ min: 64, max: 127 }), octet, octet).map(([b, c, d]) => `100.${b}.${c}.${d}`),
  fc.tuple(octet, octet, octet).map(([b, c, d]) => `0.${b}.${c}.${d}`),
  fc.tuple(fc.integer({ min: 224, max: 255 }), octet, octet, octet).map(([a, b, c, d]) => `${a}.${b}.${c}.${d}`)
)

const ipv4ToHexPair = (ipv4: string) => {
  const [a, b, c, d] = ipv4.split('.').map(Number)
  return `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`
}

const semverArb = fc.record({
  major: fc.integer({ min: 0, max: 20 }),
  minor: fc.integer({ min: 0, max: 20 }),
  patch: fc.integer({ min: 0, max: 20 }),
  prerelease: fc.array(
    fc.oneof(
      fc.constantFrom('alpha', 'beta', 'rc'),
      fc.integer({ min: 0, max: 20 }).map(String)
    ),
    { minLength: 0, maxLength: 3 }
  )
}).map(({ major, minor, patch, prerelease }) => (
  `${major}.${minor}.${patch}${prerelease.length ? `-${prerelease.join('.')}` : ''}`
))

const hostileJsonArb = fc.jsonValue()

describe('property-based & fuzz verification', () => {
  describe('SSRF & URL safety invariants', () => {
    it('rejects every private/loopback/link-local/CGNAT/multicast IPv4 directly and via IPv6 tunneling', async () => {
      await fc.assert(
        fc.asyncProperty(privateIpv4Arb, fc.constantFrom('http', 'https'), async (ip, scheme) => {
          const hexPair = ipv4ToHexPair(ip)
          const candidates = [
            `${scheme}://${ip}/secret`,
            `${scheme}://[::ffff:${ip}]/secret`,
            `${scheme}://[::ffff:${hexPair}]/secret`,
            `${scheme}://[64:ff9b::${hexPair}]/secret`,
            `${scheme}://[2002:${hexPair}::1]/secret`
          ]
          for (const candidate of candidates) {
            await expect(validatePublicUrl(candidate)).rejects.toThrow()
          }
        }),
        { numRuns: 60 }
      )
    })

    it('rejects non-http(s) schemes, embedded credentials, and internal hostnames', async () => {
      const label = fc.stringMatching(/^[a-z0-9]{1,8}$/)
      await fc.assert(
        fc.asyncProperty(
          fc.oneof(
            fc.constantFrom('file:///etc/passwd', 'ftp://example.com/a', 'gopher://127.0.0.1:6379/', 'javascript:alert(1)'),
            fc.tuple(label, label).map(([u, p]) => `https://${u}:${p}@example.com/`),
            label.map(host => `https://${host}.localhost/`),
            label.map(host => `https://${host}.internal/`),
            label.map(host => `https://${host}.local/`)
          ),
          async (candidate) => {
            await expect(validatePublicUrl(candidate)).rejects.toThrow()
          }
        ),
        { numRuns: 80 }
      )
    })
  })

  describe('command parsers & URL extractors resilience', () => {
    it('never throws on arbitrary unicode/symbol input across all command parsers and URL extractors', () => {
      fc.assert(
        fc.property(fc.string({ maxLength: 300 }), (input) => {
          expect(() => parseMusicCommand(input)).not.toThrow()
          expect(() => parseSwitchCommand(input)).not.toThrow()
          expect(() => parseTranslateCommand(input)).not.toThrow()
          expect(() => parseLightCommand(input)).not.toThrow()
          expect(() => parseMemeCommand(input, defaultConfig.meme.categories)).not.toThrow()
          expect(() => normalizeSharedUrl(input)).not.toThrow()

          const extracted = extractFirstUrl(input)
          if (extracted !== undefined) {
            expect(() => matchResolver(extracted)).not.toThrow()
          }
        }),
        { numRuns: 200 }
      )
    })
  })

  describe('semver ordering axioms', () => {
    it('satisfies irreflexivity, asymmetry, and transitivity across generated semver strings', () => {
      fc.assert(
        fc.property(semverArb, semverArb, semverArb, (a, b, c) => {
          // Irreflexive
          expect(isSemverGreater(a, a)).toBe(false)
          // Asymmetric
          if (isSemverGreater(a, b)) expect(isSemverGreater(b, a)).toBe(false)
          // Transitive
          if (isSemverGreater(a, b) && isSemverGreater(b, c)) {
            expect(isSemverGreater(a, c)).toBe(true)
          }
        }),
        { numRuns: 200 }
      )
    })

    it('never throws on malformed version strings', () => {
      fc.assert(
        fc.property(fc.string({ maxLength: 40 }), fc.string({ maxLength: 40 }), (a, b) => {
          expect(typeof isSemverGreater(a, b)).toBe('boolean')
        }),
        { numRuns: 150 }
      )
    })
  })

  describe('config secret masking & validation roundtrip invariants', () => {
    it('never leaks non-empty secrets in masked output and restores exact secrets on roundtrip', () => {
      const secretArb = fc.stringMatching(/^[A-Za-z0-9_=-]{10,28}$/)
      const tokenArb = fc.stringMatching(/^[a-z0-9]{6,12}$/)

      fc.assert(
        fc.property(
          secretArb,
          secretArb,
          secretArb,
          tokenArb,
          tokenArb,
          fc.integer({ min: 1, max: 20 }),
          fc.integer({ min: 1, max: 50 }),
          (neteaseCookie, aiKey, arkKey, proxyUser, proxyPass, pageSize, antispamThreshold) => {
            const cfg = structuredClone(defaultConfig)
            cfg.music.cookies.netease = neteaseCookie
            cfg.ai.apiKey = aiKey
            cfg.music.card.ark.key = arkKey
            cfg.resolver.proxy = `http://${proxyUser}:${proxyPass}@127.0.0.1:7890`
            cfg.music.pageSize = pageSize
            cfg.antispam.threshold = antispamThreshold

            // Validated cleanly by both backend & web
            expect(validateHiraConfig(cfg)).toEqual([])
            expect(validateWebConfig(cfg)).toEqual({})

            const masked = maskSensitiveConfig(cfg)
            const serialized = JSON.stringify(masked)

            // No secret leaked anywhere in masked snapshot
            expect(serialized).not.toContain(neteaseCookie)
            expect(serialized).not.toContain(aiKey)
            expect(serialized).not.toContain(arkKey)
            expect(serialized).not.toContain(proxyPass)
            expect(masked.resolver.proxy).toBe(SENSITIVE_CONFIG_MASK)

            // Masked config is still accepted by WebUI validator (preserves mask UX)
            expect(validateWebConfig(masked)).toEqual({})

            // Roundtrip restores every secret verbatim
            const restored = restoreMaskedSecrets(cfg, masked)
            expect(restored).toEqual(cfg)
          }
        ),
        { numRuns: 80 }
      )
    })
  })

  describe('resolver normalize* resilience against corrupted external payloads', () => {
    it('handles arbitrary hostile JSON without uncaught crashes', () => {
      fc.assert(
        fc.property(hostileJsonArb, (payload) => {
          const results = [
            normalizeBilibiliVideoInfo('https://www.bilibili.com/video/BV14A31eZEH8', payload),
            normalizeDouyinDetail('https://www.douyin.com/video/7123456789012345678', payload),
            normalizeXiaoheihePost('https://www.xiaoheihe.cn/app/bbs/link/123456', payload),
            normalizeXiaoheiheGame('https://www.xiaoheihe.cn/app/topic/game/pc/123456', 'pc', payload),
            normalizeXiaohongshuNote('https://www.xiaohongshu.com/explore/65a1b2c3d4e5', payload),
            normalizeTiebaPost('https://tieba.baidu.com/p/123456', payload),
            normalizeAcfunVideo('https://www.acfun.cn/v/ac123456', payload),
            normalizePipixiaRenderData('https://h5.pipix.com/item/123456', payload),
            normalizeGeneralApiResponse('通用解析', payload)
          ]

          for (const result of results) {
            expect(result).toBeDefined()
            if (result && typeof result === 'object' && !('ok' in result)) {
              expect(Array.isArray(result.images)).toBe(true)
              expect(Array.isArray(result.videos)).toBe(true)
            }
          }

          expect(Array.isArray(normalizeWeiboComments(payload))).toBe(true)
          if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
            expect(() => normalizeWeiboStatus('https://weibo.com/123/AbCdEf', payload as Record<string, unknown>)).not.toThrow()
          }
        }),
        { numRuns: 100 }
      )
    })

    it('handles arbitrary malformed HTML in Douyin SSR parser without crashing', () => {
      fc.assert(
        fc.property(fc.string({ maxLength: 500 }), (html) => {
          const result = normalizeDouyinSsrHtml('https://www.douyin.com/video/7123456789012345678', html)
          expect(result === undefined || typeof result === 'object').toBe(true)
        }),
        { numRuns: 100 }
      )
    })
  })
})
