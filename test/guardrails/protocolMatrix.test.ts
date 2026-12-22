import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import type { CustomNodeElement, Message } from 'node-karin'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { defaultConfig } from '@/config/defaults'
import type { MusicPlayable } from '@/music/types'
import type { ResolvedPost } from '@/resolvers/types'
import type { HiraConfig } from '@/types/config'

const mocks = vi.hoisted(() => ({
  config: {} as HiraConfig,
  fetchJson: vi.fn(),
  sendOidbMusicCard: vi.fn()
}))

vi.mock('@/config', () => ({
  Config: mocks.config
}))

vi.mock('@/services/http', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/http')>()
  return {
    ...actual,
    fetchJson: mocks.fetchJson
  }
})

vi.mock('@/services/musicOidb', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/musicOidb')>()
  return {
    ...actual,
    sendOidbMusicCard: mocks.sendOidbMusicCard
  }
})

vi.mock('@/services/cardRender', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/cardRender')>()
  return {
    ...actual,
    renderCardImage: vi.fn(async () => [{ type: 'image', file: 'base64://mock-card' }])
  }
})

import { replyResolvedPost } from '@/services/message'
import { sendMusicCard } from '@/services/musicCard'
import { replyVoiceFileOrAudio } from '@/services/musicMessage'
import { createReplyResolverVideos } from '@/services/videoMessage'

type ProtocolStandard = 'onebot11' | 'milky'

const samplePlayable: MusicPlayable = {
  item: {
    id: '186016',
    source: 'netease',
    title: '晴天',
    artists: ['周杰伦'],
    pageUrl: 'https://music.163.com/#/song?id=186016',
    coverUrl: 'https://img.example.test/cover.jpg'
  },
  audioUrl: 'https://audio.example.test/qingtian.mp3'
}

const createProtocolEvent = (standard: ProtocolStandard, overrides: Partial<{
  scene: 'group' | 'friend'
  withUploadFile: boolean
}> = {}) => {
  const reply = vi.fn(async (..._args: unknown[]) => ({ messageId: `${standard}-msg-1` }))
  const uploadFile = vi.fn(async (..._args: unknown[]) => undefined)
  const sendForwardMsg = vi.fn(async (..._args: unknown[]) => ({ messageId: `${standard}-fwd-1` }))

  const event = {
    selfId: '10000',
    userId: '20001',
    isGroup: (overrides.scene ?? 'group') === 'group',
    contact: {
      scene: overrides.scene ?? 'group',
      peer: '90001'
    },
    sender: {
      userId: '20001',
      name: '测试用户'
    },
    reply,
    bot: {
      selfId: '10000',
      selfName: 'HiraBot',
      adapter: { standard },
      sendForwardMsg,
      ...(overrides.withUploadFile === false ? {} : { uploadFile })
    }
  } as unknown as Message

  return { event, reply, uploadFile, sendForwardMsg }
}

describe('protocol adapter contract matrix (OneBot/NapCat vs Milky)', () => {
  beforeEach(() => {
    Object.assign(mocks.config, structuredClone(defaultConfig))
    mocks.fetchJson.mockReset()
    mocks.sendOidbMusicCard.mockReset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('music card channel routing contract', () => {
    it('routes OneBot11 through platform -> oidb -> ark -> music respecting protocol capabilities', async () => {
      const { event, reply } = createProtocolEvent('onebot11')
      mocks.config.music.card.channels = ['platform', 'oidb', 'ark', 'music']
      mocks.config.music.card.platform.enabled = true
      mocks.config.music.card.platform.types.netease = '163'

      await sendMusicCard(event, samplePlayable)

      expect(reply).toHaveBeenCalledTimes(1)
      const sent = reply.mock.calls[0]?.[0] as Array<{ type?: string, platform?: string }>
      expect(sent.some(el => el.type === 'music' && el.platform === '163')).toBe(true)
      expect(mocks.sendOidbMusicCard).not.toHaveBeenCalled()
    })

    it('forces Milky to skip platform/oidb/music (preventing silent false-success) and route directly to ark', async () => {
      const { event, reply } = createProtocolEvent('milky')
      mocks.config.music.card.channels = ['platform', 'oidb', 'ark', 'music']
      mocks.config.music.card.ark.key = 'test-ark-key'
      mocks.fetchJson.mockResolvedValueOnce({
        code: 200,
        data: { app: 'com.tencent.music', view: 'music', prompt: '[分享] 晴天', meta: {} }
      })

      await sendMusicCard(event, samplePlayable)

      expect(mocks.sendOidbMusicCard).not.toHaveBeenCalled()
      expect(mocks.fetchJson).toHaveBeenCalledTimes(1)
      expect(reply).toHaveBeenCalledTimes(1)
      const sent = reply.mock.calls[0]?.[0] as Array<{ type?: string }>
      expect(sent.some(el => el.type === 'json')).toBe(true)
      expect(sent.some(el => el.type === 'music')).toBe(false)
    })

    it('falls back to plain text on Milky when ark key is unconfigured (never dead-silent)', async () => {
      const { event, reply } = createProtocolEvent('milky')
      mocks.config.music.card.ark.key = ''

      await sendMusicCard(event, samplePlayable)

      expect(mocks.sendOidbMusicCard).not.toHaveBeenCalled()
      expect(reply).toHaveBeenCalledTimes(1)
      expect(String(reply.mock.calls[0]?.[0])).toContain('晴天')
      expect(String(reply.mock.calls[0]?.[0])).toContain(samplePlayable.item.pageUrl)
    })
  })

  describe('voice & video URI scheme contract across protocols', () => {
    it.each<ProtocolStandard>(['onebot11', 'milky'])(
      'normalizes bare local voice paths to file:// URI on %s and downgrades cleanly on failure',
      async (standard) => {
        const { event, reply } = createProtocolEvent(standard)

        await replyVoiceFileOrAudio(event, samplePlayable, '/app/@karinjs/temp/karin-plugin-hira/voice/demo.mp3')

        const firstArg = reply.mock.calls[0]?.[0] as { type?: string, file?: string }
        expect(firstArg.type).toBe('record')
        expect(firstArg.file).toBe('file:///app/@karinjs/temp/karin-plugin-hira/voice/demo.mp3')

        // Failure chain: local voice fails -> remote audio URL fallback -> music card fallback
        reply.mockReset()
        reply.mockRejectedValueOnce(new Error('local decoder failed'))
        reply.mockRejectedValueOnce(new Error('remote audio failed'))
        reply.mockResolvedValueOnce({ messageId: 'fallback-card' })
        mocks.config.music.card.ark.key = ''

        await replyVoiceFileOrAudio(event, samplePlayable, 'C:\\temp\\voice.mp3')

        expect(reply.mock.calls[0]?.[0]).toMatchObject({ type: 'record', file: 'file://C:/temp/voice.mp3' })
        expect(reply.mock.calls[1]?.[0]).toMatchObject({ type: 'record', file: samplePlayable.audioUrl })
        expect(reply).toHaveBeenCalledTimes(3)

        // Untrusted quoted card (validatePublic: true) must NOT fall back to segment.record(audioUrl) or sendMusicCard
        reply.mockReset()
        mocks.sendOidbMusicCard.mockClear()
        await replyVoiceFileOrAudio(event, { ...samplePlayable, validatePublic: true }, undefined)
        expect(reply).toHaveBeenCalledTimes(1)
        expect(typeof reply.mock.calls[0]?.[0]).toBe('string')
        expect(mocks.sendOidbMusicCard).not.toHaveBeenCalled()
      }
    )

    it.each<ProtocolStandard>(['onebot11', 'milky'])(
      'normalizes local video to file:// and falls back to uploadFile when protocol rejects oversized video on %s',
      async (standard) => {
        const tempVideo = path.join(os.tmpdir(), `hira-proto-video-${standard}-${Date.now()}.mp4`)
        fs.writeFileSync(tempVideo, Buffer.alloc(1024, 0))
        try {
          const { event, reply, uploadFile } = createProtocolEvent(standard)
          const replyText = vi.fn(async () => undefined)
          const sendVideos = createReplyResolverVideos(replyText)

          reply.mockRejectedValueOnce(new Error('video file too large'))

          const post: ResolvedPost = {
            platform: 'bilibili',
            displayName: '哔哩哔哩',
            title: '测试视频',
            pageUrl: 'https://www.bilibili.com/video/BV14A31eZEH8',
            images: [],
            videos: [{ url: tempVideo }]
          }

          await sendVideos(event, post)

          const videoPayload = reply.mock.calls[0]?.[0] as { type?: string, file?: string }
          expect(videoPayload.type).toBe('video')
          expect(videoPayload.file).toBe(`file://${tempVideo.replace(/\\/g, '/')}`)
          expect(uploadFile).toHaveBeenCalledWith(event.contact, tempVideo, path.basename(tempVideo))
        } finally {
          fs.rmSync(tempVideo, { force: true })
        }
      }
    )
  })

  describe('forward batching contract', () => {
    it.each<ProtocolStandard>(['onebot11', 'milky'])(
      'splits >50 comment forward nodes into <=50 batches on %s',
      async (standard) => {
        const { event, sendForwardMsg } = createProtocolEvent(standard)
        mocks.config.resolver.sending.contentForwardEnabled = false
        mocks.config.resolver.commentsEnabled = true

        const comments = Array.from({ length: 56 }, (_, i) => ({
          author: `评论者_${i + 1}`,
          floor: i + 1,
          text: `第 ${i + 1} 条评论正文`,
          images: []
        }))
        const post: ResolvedPost = {
          platform: 'xiaoheihe',
          displayName: '小黑盒',
          title: '超长分批合并转发压测',
          description: '正文摘要',
          images: [],
          videos: [],
          extras: { commentBlocks: comments }
        }

        await replyResolvedPost(event, post)

        expect(sendForwardMsg).toHaveBeenCalledTimes(2)
        const batch1 = sendForwardMsg.mock.calls[0]?.[1] as CustomNodeElement[]
        const batch2 = sendForwardMsg.mock.calls[1]?.[1] as CustomNodeElement[]
        expect(batch1.length).toBeLessThanOrEqual(50)
        expect(batch2.length).toBeLessThanOrEqual(50)
        expect(batch1.length + batch2.length).toBe(56)
      }
    )
  })
})
