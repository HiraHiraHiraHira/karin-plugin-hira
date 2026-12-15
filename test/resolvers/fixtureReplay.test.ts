import fs from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { normalizeBilibiliVideoInfo } from '@/resolvers/bilibili'
import { normalizeDouyinDetail } from '@/resolvers/douyin'
import type { ResolvedPost, ResolverResult } from '@/resolvers/types'
import { normalizeWeiboComments, normalizeWeiboStatus } from '@/resolvers/weibo'
import { normalizeXiaoheihePost } from '@/resolvers/xiaoheihe'
import { normalizeXiaohongshuNote } from '@/resolvers/xiaohongshu'

const fixtureDir = path.resolve(__dirname, '../fixtures/resolvers')
const loadFixture = <T = unknown>(name: string): T => (
  JSON.parse(fs.readFileSync(path.join(fixtureDir, name), 'utf8')) as T
)

const assertResolvedPost = (result: ResolverResult, platform: ResolvedPost['platform']): ResolvedPost => {
  expect('ok' in result, `${platform} fixture should resolve without failure: ${'reason' in result ? result.reason : ''}`).toBe(false)
  const post = result as ResolvedPost
  expect(post.platform).toBe(platform)
  expect(post.displayName.length).toBeGreaterThan(0)
  expect(Array.isArray(post.images)).toBe(true)
  expect(Array.isArray(post.videos)).toBe(true)
  expect(post.images.length + post.videos.length).toBeGreaterThan(0)
  return post
}

describe('sanitized resolver golden fixture replay', () => {
  it('replays Bilibili video payload with full stats, cover, and metadata', () => {
    const payload = loadFixture('bilibili-video.json')
    const post = assertResolvedPost(
      normalizeBilibiliVideoInfo('https://www.bilibili.com/video/BV14A31eZEH8', payload),
      'bilibili'
    )

    expect(post.title).toContain('属性测试')
    expect(post.author).toBe('HiraLab')
    expect(post.description).toContain('播放：128450')
    expect(post.description).toContain('点赞：9830')
    expect(post.images[0]).toContain('sanitized_cover_01.jpg')
  })

  it('replays Douyin image gallery payload with clean deduplicated images', () => {
    const payload = loadFixture('douyin-gallery.json')
    const post = assertResolvedPost(
      normalizeDouyinDetail('https://www.douyin.com/note/7412345678901234567', payload),
      'douyin'
    )

    expect(post.author).toBe('街拍日记')
    expect(post.title || post.description).toContain('京都')
    expect(post.images.length).toBe(2)
  })

  it('replays Xiaoheihe rich post payload with ordered blocks, HTML entity decoding, tags, and comments', () => {
    const payload = loadFixture('xiaoheihe-post.json')
    const post = assertResolvedPost(
      normalizeXiaoheihePost('https://www.xiaoheihe.cn/app/bbs/link/99887766', payload),
      'xiaoheihe'
    )

    expect(post.title).toContain('Steam 秋促')
    expect(post.author).toBe('黑盒老玩家')
    expect(post.extras?.tags).toEqual(['Steam', '独立游戏'])
    expect(post.extras?.location).toBe('上海')
    expect(post.extras?.contentBlocks?.some(block => block.type === 'text' && block.text.includes('Balatro & Slay the Spire'))).toBe(true)
    expect(post.extras?.contentBlocks?.some(block => block.type === 'image' && block.url.includes('shot1.png'))).toBe(true)
    expect(post.extras?.commentBlocks?.[0]?.author).toBe('路人甲')
  })

  it('replays Xiaohongshu note payload picking best image URLs, tags, and location', () => {
    const payload = loadFixture('xiaohongshu-note.json')
    const post = assertResolvedPost(
      normalizeXiaohongshuNote('https://www.xiaohongshu.com/explore/66f1a2b3c4d5e6f708091011', payload),
      'xiaohongshu'
    )

    expect(post.title).toContain('极简桌面')
    expect(post.author).toBe('桌面研究所')
    expect(post.extras?.tags).toEqual(['桌搭', '极简书房'])
    expect(post.images).toHaveLength(2)
    expect(post.images[0]).toContain('desk1_full')
  })

  it('replays Weibo status + hotflow comments stripping HTML and selecting largest images', () => {
    const fixture = loadFixture<{ status: Record<string, unknown>, comments: unknown }>('weibo-status.json')
    const comments = normalizeWeiboComments(fixture.comments)
    const post = assertResolvedPost(
      normalizeWeiboStatus('https://weibo.com/10001/P3AbCdEfG', fixture.status, comments),
      'weibo'
    )

    expect(post.author).toBe('运维随笔')
    expect(post.description).toContain('临时目录统一挂载')
    expect(post.description).not.toContain('<br/>')
    expect(post.images).toEqual([
      'https://wx1.sinaimg.cn/oslarge/sanitized_wb_1.jpg',
      'https://wx2.sinaimg.cn/large/sanitized_wb_2.jpg'
    ])
    expect(post.extras?.commentBlocks?.[0]?.author).toBe('评论同学')
    expect(post.extras?.commentBlocks?.[0]?.text).toBe('这套共享 temp 挂载太实用了')
  })
})
