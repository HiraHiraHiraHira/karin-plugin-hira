import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { beforeAll, describe, expect, it } from 'vitest'

import {
  buildErrorCardHtml,
  buildHelpCardHtml,
  buildMusicListCardHtml,
  buildResolverPreviewCardHtml,
  buildStatusCardHtml,
  buildUpdateCardHtml,
  type ErrorCardOptions,
  type HelpCardGroup,
  type MusicListCardItem,
  type StatusCardOptions,
  type UpdateCardOptions
} from '@/services/cardRender'
import type { ResolvedPost } from '@/resolvers/types'

type RectBox = { left: number, top: number, right: number, bottom: number, width: number, height: number }

type LayoutReport = {
  containerWidth: number
  containerHeight: number
  scrollWidth: number
  clientWidth: number
  boxes: Record<string, RectBox[]>
}

const findHeadlessBrowser = (): string | undefined => {
  const candidates = [
    process.env.CHROME_PATH,
    process.env.CHROMIUM_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  ].filter((candidate): candidate is string => Boolean(candidate))

  return candidates.find(candidate => fs.existsSync(candidate))
}

const boxesOverlap = (a: RectBox, b: RectBox, tolerance = 1) => (
  a.left < b.right - tolerance
  && a.right > b.left + tolerance
  && a.top < b.bottom - tolerance
  && a.bottom > b.top + tolerance
)

/**
 * 零额外依赖的真实 Blink 排版几何探针：在测试 HTML 尾部注入测量脚本，
 * 通过本机 Chrome/Edge `--headless=new --dump-dom` 获取真实 `getBoundingClientRect()`
 * 与 `scrollWidth / clientWidth`，直接拦截封面遮挡、横向溢出与零高塌陷。
 */
const measureCardLayout = (
  browserPath: string,
  html: string,
  width: number,
  selectors: string[],
  timeoutMs = 15_000
): LayoutReport | undefined => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hira-layout-'))
  const tempFile = path.join(workDir, 'card.html')
  const profileDir = path.join(workDir, 'profile')
  const probeScript = `<script>
(() => {
  const container = document.getElementById('container') || document.body;
  const selectors = ${JSON.stringify(selectors)};
  const boxes = {};
  for (const selector of selectors) {
    boxes[selector] = Array.from(document.querySelectorAll(selector)).map((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    });
  }
  const cr = container.getBoundingClientRect();
  const report = {
    containerWidth: cr.width,
    containerHeight: cr.height,
    scrollWidth: container.scrollWidth,
    clientWidth: container.clientWidth,
    boxes
  };
  const node = document.createElement('script');
  node.id = 'hira-layout-report';
  node.type = 'application/json';
  node.textContent = JSON.stringify(report);
  document.body.appendChild(node);
})();
</script>`

  const injected = html.includes('</body>')
    ? html.replace('</body>', `${probeScript}</body>`)
    : `${html}${probeScript}`

  fs.writeFileSync(tempFile, injected, 'utf8')
  try {
    const fileUrl = `file:///${tempFile.replace(/\\/g, '/')}`
    const result = spawnSync(
      browserPath,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-sandbox',
        '--disable-dev-shm-usage',
        '--disable-extensions',
        '--disable-background-networking',
        '--no-first-run',
        `--user-data-dir=${profileDir}`,
        `--window-size=${width},2600`,
        '--virtual-time-budget=500',
        '--dump-dom',
        fileUrl
      ],
      { encoding: 'utf8', timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 }
    )
    if (result.status !== 0 || !result.stdout) return undefined
    const match = result.stdout.match(/<script id="hira-layout-report" type="application\/json">([\s\S]*?)<\/script>/)
    if (!match?.[1]) return undefined
    return JSON.parse(match[1]) as LayoutReport
  } finally {
    try {
      fs.rmSync(workDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
    } catch {
      // Windows 下 Chrome 退出后 profile 句柄释放略有延迟，忽略临时目录残留
    }
  }
}

const assertSafeHtmlDocument = (html: string) => {
  expect(html).toContain('<!doctype html>')
  expect(html).toContain('id="container"')
  expect(html).not.toContain('<script>alert(')
  expect(html).not.toContain('onerror="alert(')
}

describe('Card Render Visual & Layout Invariants', () => {
  const outputDir = path.join(__dirname, '../test-output')

  beforeAll(() => {
    fs.mkdirSync(outputDir, { recursive: true })
  })

  it('generates all standard preview cards with valid document structure', () => {
    const groups: HelpCardGroup[] = [
      {
        title: '核心功能',
        items: [
          { title: '#help', description: '显示插件帮助信息，查看所有可用命令', icon: '?' },
          { title: '#点歌 [歌名]', description: '搜索并播放音乐，支持网易云、QQ音乐等平台' },
          { title: '#解析 [链接]', description: '解析社交媒体链接，支持B站、抖音、小红书等' },
          { title: '#翻译 [文本]', description: '多语言翻译，支持中英日韩等主流语言' }
        ]
      }
    ]
    const helpHtml = buildHelpCardHtml(groups)
    fs.writeFileSync(path.join(outputDir, 'help-card.html'), helpHtml)
    assertSafeHtmlDocument(helpHtml)
    expect(helpHtml).toContain('HELP')

    const items: MusicListCardItem[] = [
      { title: '夜曲', artists: '周杰伦', duration: '04:32' },
      { title: '七里香', artists: '周杰伦', duration: '05:05' },
      { title: '稻香', artists: '周杰伦', duration: '03:43' },
      { title: '晴天', artists: '周杰伦', duration: '04:29' },
      { title: '简单爱', artists: '周杰伦', duration: '04:30' }
    ]
    const musicHtml = buildMusicListCardHtml(items, 1, 1, {
      keyword: '周杰伦',
      source: '网易云',
      ttlSeconds: 120
    })
    fs.writeFileSync(path.join(outputDir, 'music-list-card.html'), musicHtml)
    assertSafeHtmlDocument(musicHtml)
    expect(musicHtml).toContain('HIRA MUSIC')
    expect(musicHtml).toContain('列表 2 分钟后失效')

    const statusOptions: StatusCardOptions = {
      title: '插件状态',
      subtitle: '当前运行状态一览',
      items: [
        { label: '运行状态', value: '正常运行', detail: '已运行 2 天 5 小时', status: 'ok' },
        { label: '解析服务', value: '8 个平台', detail: 'B站、抖音、小红书等', status: 'info' }
      ]
    }
    const statusHtml = buildStatusCardHtml(statusOptions)
    fs.writeFileSync(path.join(outputDir, 'status-card.html'), statusHtml)
    assertSafeHtmlDocument(statusHtml)
    expect(statusHtml).toContain('STATUS')

    const updateAvailable: UpdateCardOptions = {
      state: 'available',
      title: '发现新版本',
      subtitle: '插件有可用更新',
      current: 'v0.1.0',
      latest: 'v0.2.0',
      source: 'GitHub',
      lagCount: 5,
      details: ['新增架构守卫测试', '优化解析回放链路']
    }
    const updateAvailHtml = buildUpdateCardHtml(updateAvailable)
    fs.writeFileSync(path.join(outputDir, 'update-card-available.html'), updateAvailHtml)
    assertSafeHtmlDocument(updateAvailHtml)
    expect(updateAvailHtml).toContain('UPDATE')

    const updateLatestHtml = buildUpdateCardHtml({
      state: 'latest',
      title: '已是最新版本',
      current: 'v0.2.0',
      latest: 'v0.2.0',
      source: 'GitHub'
    })
    fs.writeFileSync(path.join(outputDir, 'update-card-latest.html'), updateLatestHtml)
    assertSafeHtmlDocument(updateLatestHtml)
    expect(updateLatestHtml).toContain('已最新')

    const errorOptions: ErrorCardOptions = {
      title: 'Cookie 失效',
      subtitle: '网易云音乐',
      reason: '当前配置的 Cookie 已过期或无效，无法获取音乐资源',
      suggestion: '请重新配置有效的 Cookie'
    }
    const errorHtml = buildErrorCardHtml(errorOptions)
    fs.writeFileSync(path.join(outputDir, 'error-card.html'), errorHtml)
    assertSafeHtmlDocument(errorHtml)
    expect(errorHtml).toContain('ERROR')
  })

  it('escapes hostile XSS/HTML payloads and compacts extreme long inputs across cards', () => {
    const xss = '<script>alert(1)</script><img src=x onerror="alert(2)">'
    const longTitle = 'Supercalifragilisticexpialidocious超长不换行歌名测试_0123456789_ABCDEFGHIJKLMNOPQRSTUVWXYZ'

    const longMusicItems: MusicListCardItem[] = Array.from({ length: 20 }, (_, i) => ({
      index: i + 1,
      title: i === 0 ? `${xss} ${longTitle}` : `${longTitle}_${i + 1}`,
      artists: `${xss} 歌手_${i + 1}`,
      duration: '12:34'
    }))

    const musicHtml = buildMusicListCardHtml(longMusicItems, 2, 21, {
      keyword: `${xss} ${longTitle}`,
      source: 'QQ音乐',
      coverUrl: 'javascript:alert(1)'
    })
    assertSafeHtmlDocument(musicHtml)
    expect(musicHtml).toContain('is-tall')
    expect(musicHtml).toContain('is-compact')
    expect(musicHtml).not.toContain('javascript:alert(1)')
    expect(musicHtml).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')

    const hostilePost: ResolvedPost = {
      platform: 'xiaoheihe',
      displayName: '小黑盒',
      title: `${xss} ${longTitle}`,
      description: `${xss}\n${'长正文段落内容'.repeat(40)}`,
      author: xss,
      images: ['https://img.example.test/cover.jpg'],
      videos: [],
      extras: {
        tags: [xss, '标签2', '标签3', '标签4', '标签5-应截断'],
        location: xss,
        coverUrl: 'https://img.example.test/cover.jpg'
      }
    }
    const previewHtml = buildResolverPreviewCardHtml(hostilePost)
    assertSafeHtmlDocument(previewHtml)
    expect(previewHtml).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(previewHtml).not.toContain('标签5-应截断')
  })

  it('verifies real Blink geometry (no horizontal overflow, no vinyl/list overlap, no cover/text overlap)', () => {
    const browser = findHeadlessBrowser()
    if (!browser) return

    const longItems: MusicListCardItem[] = Array.from({ length: 16 }, (_, i) => ({
      index: i + 1,
      title: i % 2 === 0
        ? `夜曲 (Live 版) 极长标题压测测试歌曲名_${i + 1}_ABCDEFGHIJKLMNOPQRSTUVWXYZ`
        : `晴天_${i + 1}`,
      artists: '周杰伦 / 合唱嘉宾超长名字测试',
      duration: '04:32'
    }))
    const musicHtml = buildMusicListCardHtml(longItems, 1, 1, {
      keyword: '周杰伦全专精选超长关键词测试',
      source: '网易云',
      ttlSeconds: 180
    })

    const musicReport = measureCardLayout(browser, musicHtml, 920, [
      '.editorial-col',
      '.vinyl-stage',
      '.music-row'
    ])
    if (!musicReport) {
      // 受限沙箱无法启动无头浏览器时跳过真实 Blink 几何断言；CI 与本地桌面自动生效
      expect(process.env.CI).toBeFalsy()
      return
    }
    expect(musicReport.containerWidth).toBe(920)
    expect(musicReport.containerHeight).toBeGreaterThan(300)
    expect(musicReport.scrollWidth).toBeLessThanOrEqual(musicReport.clientWidth + 1)

    const editorial = musicReport.boxes['.editorial-col']?.[0]
    const vinyl = musicReport.boxes['.vinyl-stage']?.[0]
    expect(editorial).toBeDefined()
    expect(vinyl).toBeDefined()
    // 回归防线（对应 e03d6dd）：黑胶展架与左侧曲目列表列严禁发生重叠遮挡
    expect(boxesOverlap(editorial!, vinyl!)).toBe(false)

    const rows = musicReport.boxes['.music-row'] ?? []
    expect(rows).toHaveLength(16)
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i].height).toBeGreaterThan(20)
      expect(boxesOverlap(rows[i - 1], rows[i])).toBe(false)
    }

    const coverDataUri = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="168" height="168"><rect width="168" height="168" fill="#cbd5e1"/></svg>').toString('base64')}`
    const previewHtml = buildResolverPreviewCardHtml({
      platform: 'bilibili',
      displayName: '哔哩哔哩',
      title: '【超长标题压测】从提示词工程到确定性验证层：构建不退化的 AI 协作代码库',
      description: '完整正文预览压测：确保右侧内容列与左侧封面图在 920px 画布内不重叠、不溢出。',
      author: 'HiraLab',
      images: [coverDataUri],
      videos: [],
      extras: {
        coverUrl: coverDataUri,
        tags: ['验证层', '原语', '架构守卫', 'Fuzz'],
        location: '上海'
      }
    })

    const previewReport = measureCardLayout(browser, previewHtml, 920, [
      '.resolver-preview-cover',
      '.resolver-preview-content'
    ])
    expect(previewReport).toBeDefined()
    expect(previewReport!.containerWidth).toBe(920)
    expect(previewReport!.scrollWidth).toBeLessThanOrEqual(previewReport!.clientWidth + 1)
    const coverBox = previewReport!.boxes['.resolver-preview-cover']?.[0]
    const contentBox = previewReport!.boxes['.resolver-preview-content']?.[0]
    expect(coverBox).toBeDefined()
    expect(contentBox).toBeDefined()
    expect(boxesOverlap(coverBox!, contentBox!)).toBe(false)
  }, 40_000)
})
