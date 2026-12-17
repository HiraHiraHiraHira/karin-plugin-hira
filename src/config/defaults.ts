import type { HiraConfig } from '@/types/config'
import { defaultBilibiliAppKey, defaultBilibiliAppSecret } from '@/shared/constants'

export const defaultConfig: HiraConfig = {
  app: {
    enabled: true,
    helpCommand: '#Hira帮助',
    replyPrefix: 'Hira',
    statusCommand: '#Hira状态',
    updateNotify: {
      enabled: true,
      notifyMasters: true,
      groupIds: '',
      intervalHours: 6
    }
  },
  music: {
    enabled: true,
    defaultSource: 'qq',
    listModeDefault: false,
    pageSize: 20,
    sessionTtlSeconds: 180,
    voiceEnabled: true,
    highQuality: false,
    card: {
      channels: ['platform', 'oidb', 'ark', 'music'],
      textFallback: true,
      platform: {
        enabled: true,
        types: {
          qq: '',
          netease: '163',
          kuwo: '',
          kugou: '',
          bilibili: ''
        }
      },
      ark: {
        apiUrl: 'https://apii.xianyuw.cn/api/v1/qq-musicArk',
        key: '',
        timeoutMs: 3000,
        retries: 0,
        attachCover: false,
        formats: {
          qq: 'qq',
          netease: 'netease',
          kuwo: '',
          kugou: 'kugou',
          bilibili: 'bilibili'
        }
      },
      oidb: {
        enabled: true
      },
      music: {
        enabled: true
      },
      breaker: {
        failThreshold: 3,
        cooldownSeconds: 600
      }
    },
    bilibili: {
      // B站 Android 客户端公开凭据，内置为默认值（装上就能用），可覆盖
      appKey: defaultBilibiliAppKey,
      appSecret: defaultBilibiliAppSecret
    },
    cookies: {
      netease: '',
      qq: '',
      kuwo: '',
      kugou: '',
      bilibili: ''
    },
    api: {
      neteaseBaseUrl: 'https://music.163.com/api',
      qqTempApi: 'https://www.hhlqilongzhu.cn/api/dg_QQmusicflac.php?msg={keyword}&n={index}&type=json',
      aggregatorUrl: 'https://music.txqq.pro/',
      aggregatorEnabled: true
    }
  },
  resolver: {
    enabled: true,
    kkkCompat: true,
    commentsEnabled: true,
    maxVideoDurationSeconds: 480,
    platforms: {
      bilibili: true,
      douyin: true,
      kuaishou: true,
      weibo: true,
      tieba: true,
      xiaoheihe: true,
      xiaohongshu: true,
      general: true
    },
    sending: {
      contentForwardEnabled: true,
      videoFailureFallbackEnabled: true
    },
    media: {
      dedupeImages: true,
      filterLowQualityImages: true,
      inlinePreviewCover: true
    },
    diagnostics: {
      stageLogsEnabled: true,
      verboseLogsEnabled: true
    },
    bilibili: {
      maxVideoDurationSeconds: 480,
      quality: 112,
      codec: 'auto'
    },
    douyin: {
      maxVideoDurationSeconds: 480,
      quality: '1080p'
    },
    proxy: '',
    cookies: {
      weibo: '',
      xiaoheihe: '',
      douyin: '',
      xiaohongshu: '',
      bilibili: ''
    },
    generalApis: [
      'http://47.99.158.118/video-crack/v2/parse?content={url}',
      'https://api.jkyai.top/API/jhspjx.php?url={url}',
      'https://api.yujn.cn/api/pipixia.php?url={url}',
      'https://api.bugpk.com/api/pipixia?url={url}'
    ]
  },
  runtime: {
    tempRoot: '',
    cleanupEnabled: true,
    cleanupMaxAgeMinutes: 120,
    ffmpegPath: 'ffmpeg',
    downloadTimeoutSeconds: 60,
    maxVideoFileSizeBytes: 200 * 1024 * 1024,
    maxAudioFileSizeBytes: 100 * 1024 * 1024,
    maxPreviewCoverBytes: 10 * 1024 * 1024,
    maxTempBytes: 2 * 1024 * 1024 * 1024
  },
  light: {
    enabled: true,
    catApis: [
      'https://shibe.online/api/cats?count=1',
      'https://api.thecatapi.com/v1/images/search?limit=1'
    ],
    buyerShowApis: [
      'https://api.suyanw.cn/api/tbmjx.php?return=json'
    ],
    tiredApis: [
      'https://imgapi.cn/cos2.php?return=jsonpro',
      'https://imgapi.cn/cos.php?return=jsonpro'
    ],
    medicineApi: 'https://server.dayi.org.cn/api/search?keyword={keyword}&pageNo=1&pageSize=10',
    softwareApi: ''
  },
  translate: {
    enabled: true,
    deeplxApi: '',
    tencentApi: 'https://transmart.qq.com/api/imt',
    timeoutSeconds: 15
  },
  antispam: {
    enabled: false,
    groupIds: '',
    liveGroupIds: '',
    selfIds: '',
    mode: 'single',
    threshold: 4,
    burstSeconds: 3,
    textThreshold: 1000,
    windowSeconds: 600,
    windowThreshold: 6,
    cooldownSeconds: 600,
    ignoreBots: true,
    dryRun: true,
    ignoreAdmins: true,
    text: '刷屏会影响群内正常交流，多图/长文合并转发一下吧'
  },
  ai: {
    summaryEnabled: false,
    apiBaseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'gpt-4.1-mini',
    maxInputChars: 50000,
    autoSummaryDomains: [
      'mp.weixin.qq.com',
      'arxiv.org',
      'sspai.com',
      'chinadaily.com.cn',
      'zhihu.com',
      'github.com',
      'v2ex.com'
    ]
  }
}
