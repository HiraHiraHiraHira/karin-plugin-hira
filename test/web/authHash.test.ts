import crypto from 'node:crypto'

import { afterEach, describe, expect, it } from 'vitest'

import { sha256Hex } from '../../web/src/auth/request'

describe('web auth sha256Hex', () => {
  const originalCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto')

  afterEach(() => {
    if (originalCrypto) Object.defineProperty(globalThis, 'crypto', originalCrypto)
  })

  it('matches Node SHA-256 both with crypto.subtle and with pure-JS fallback', async () => {
    const samples = ['', 'abc', 'karin-http-auth-key-2026', '中文密钥!@#$%^&*()_+-=1234567890abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ']

    for (const sample of samples) {
      const expected = crypto.createHash('sha256').update(sample, 'utf8').digest('hex')
      expect(await sha256Hex(sample)).toBe(expected)
    }

    Object.defineProperty(globalThis, 'crypto', {
      value: {},
      configurable: true
    })

    for (const sample of samples) {
      const expected = crypto.createHash('sha256').update(sample, 'utf8').digest('hex')
      expect(await sha256Hex(sample)).toBe(expected)
    }
  })
})
