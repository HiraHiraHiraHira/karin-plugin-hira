import { beforeEach, describe, expect, it, vi } from 'vitest'

import { defaultConfig } from '@/config/defaults'
import {
  clearMemeCaches,
  formatMemeSourcesLines,
  getRandomMemeImages,
  resolveMemeCount,
  searchMemeImages
} from '@/meme/service'
import type { MemeConfig } from '@/types/config'

const configMock = vi.hoisted(() => ({
  meme: {} as MemeConfig
}))

const httpMock = vi.hoisted(() => ({
  fetchJson: vi.fn()
}))

vi.mock('@/config', () => ({ Config: configMock }))
vi.mock('@/services/http', () => httpMock)

describe('meme service', () => {
  beforeEach(() => {
    clearMemeCaches()
    httpMock.fetchJson.mockReset()
    configMock.meme = structuredClone(defaultConfig.meme)
  })

  it('resolveMemeCount 默认 10 且限制在 1..maxCount 之间', () => {
    expect(resolveMemeCount()).toBe(10)
    expect(resolveMemeCount(5)).toBe(5)
    expect(resolveMemeCount(99)).toBe(10)
    expect(resolveMemeCount(0)).toBe(1)
  })

  it('GitHub 图源按目录前缀与图片扩展名过滤、正确编码路径并缓存目录树', async () => {
    httpMock.fetchJson.mockResolvedValue({
      truncated: false,
      tree: [
        { type: 'blob', path: '呆猫/01.gif' },
        { type: 'blob', path: '呆猫/02 cat.png' },
        { type: 'blob', path: '呆猫/note.md' },
        { type: 'blob', path: '牢大/03.gif' },
        { type: 'tree', path: '呆猫/sub' }
      ]
    })

    const category = {
      id: 'daimao',
      name: '呆猫',
      aliases: ['呆猫'],
      enabled: true,
      sources: [{ type: 'github' as const, repo: 'u/r', branch: 'main', paths: ['呆猫'], url: '' }]
    }

    const first = await getRandomMemeImages(category, 10, 'group:1')
    expect(first.sort()).toEqual([
      'https://cdn.jsdmirror.com/gh/u/r@main/%E5%91%86%E7%8C%AB/01.gif',
      'https://cdn.jsdmirror.com/gh/u/r@main/%E5%91%86%E7%8C%AB/02%20cat.png'
    ])

    // 第二次命中缓存，不再请求 GitHub API
    await getRandomMemeImages(category, 1, 'group:1')
    expect(httpMock.fetchJson).toHaveBeenCalledTimes(1)
  })

  it('JSON 图源并发拉取并提取 data.url 后去重', async () => {
    let seq = 0
    httpMock.fetchJson.mockImplementation(async () => ({
      code: 1,
      data: { format: 'dragon', url: `https://cdn.test/${++seq}.jpg` }
    }))

    const dragon = configMock.meme.categories.find(item => item.id === 'dragon')!
    const urls = await getRandomMemeImages(dragon, 4, 'group:2')
    expect(urls).toHaveLength(4)
    expect(new Set(urls).size).toBe(4)
  })

  it('searchMemeImages 同时检索 GitHub 目录树与 OwO.json（含协议相对 URL 归一化）并支持分类兜底', async () => {
    httpMock.fetchJson.mockImplementation(async (url: string) => {
      if (url.includes('ChineseBQB')) {
        return {
          truncated: false,
          tree: [
            { type: 'blob', path: '010Cat_是喵星人啦🐱BQB/是喵星人啦00004-震惊猫.gif' },
            { type: 'blob', path: '011Dog_狗🐶BQB/dog-开心.png' }
          ]
        }
      }
      if (url.includes('OwO.json')) {
        return {
          Emoji: { type: 'emoji', container: [{ icon: '😀', text: '笑' }] },
          Douyin: {
            type: 'image',
            container: [
              { icon: '<img src="//cdn.jsdmirror.com/gh/Augenstern-O/Stickers/Douyin/zhenjing.png">', text: '震惊' },
              { icon: '<img src="//cdn.jsdmirror.com/gh/Augenstern-O/Stickers/Douyin/bad.tgs">', text: '震惊tgs' }
            ]
          }
        }
      }
      if (url.includes('taffy_meme')) {
        return {
          truncated: false,
          tree: [{ type: 'blob', path: '呆猫/a.gif' }]
        }
      }
      return { truncated: false, tree: [] }
    })

    const found = await searchMemeImages('震惊', 10, 'group:3')
    expect(found).toHaveLength(2)
    expect(found.some(url => url.includes('%E9%9C%87%E6%83%8A%E7%8C%AB.gif'))).toBe(true)
    expect(found).toContain('https://cdn.jsdmirror.com/gh/Augenstern-O/Stickers/Douyin/zhenjing.png')

    // 搜纯哈希/数字命名的分类名（呆猫）可命中分类随机兜底
    const fallback = await searchMemeImages('呆猫', 5, 'group:3')
    expect(fallback).toEqual(['https://cdn.jsdmirror.com/gh/lijunlin66/taffy_meme@main/%E5%91%86%E7%8C%AB/a.gif'])
  })

  it('formatMemeSourcesLines 包含指令清单与默认图源网站', () => {
    const text = formatMemeSourcesLines().join('\n')
    expect(text).toContain('#随机猫猫')
    expect(text).toContain('#随机呆猫')
    expect(text).toContain('#搜表情')
    expect(text).toContain('https://zhaoolee.com/ChineseBQB/v2fy/')
    expect(text).toContain('https://cst-cat.github.io/capoo-gallery/')
  })

  it('并发冷缓存拉取同一 GitHub 图库时合并为单次请求', async () => {
    let resolveFetch!: (value: unknown) => void
    httpMock.fetchJson.mockImplementationOnce(() => new Promise(resolve => { resolveFetch = resolve }))

    const category = {
      id: 'daimao',
      name: '呆猫',
      aliases: ['呆猫'],
      enabled: true,
      sources: [{ type: 'github' as const, repo: 'u/concurrent', branch: 'main', paths: ['呆猫'], url: '' }]
    }

    const p1 = getRandomMemeImages(category, 2, 'group:1')
    const p2 = getRandomMemeImages(category, 2, 'group:2')
    resolveFetch({
      truncated: false,
      tree: [{ type: 'blob', path: '呆猫/01.gif' }, { type: 'blob', path: '呆猫/02.gif' }]
    })

    const [r1, r2] = await Promise.all([p1, p2])
    expect(r1).toHaveLength(2)
    expect(r2).toHaveLength(2)
    expect(httpMock.fetchJson).toHaveBeenCalledTimes(1)
  })
})
