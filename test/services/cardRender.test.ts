import { describe, expect, it, vi } from 'vitest'

import {
  buildErrorCardHtml,
  buildHelpCardHtml,
  buildMusicListCardHtml,
  buildXiaohongshuPreviewCardHtml,
  buildXiaoheihePreviewCardHtml,
  buildResolverPreviewCardHtml,
  buildResolverCardHtml,
  buildStatusCardHtml,
  buildUpdateCardHtml,
  clearCardRenderCache,
  renderTemplateHtml,
  writeCardHtmlFile,
  renderCardImage
} from '@/services/cardRender'

describe('cardRender', () => {
  it('renders cards through a reusable static html template document', () => {
    const html = renderTemplateHtml({
      hero: 'TEST',
      eyebrow: 'TEMPLATE.SYSTEM',
      title: '模板测试',
      subtitle: '静态模板渲染层',
      watermark: 'SPEC',
      body: '<section data-testid="body">ok</section>'
    })

    expect(html).toContain('<!doctype html>')
    expect(html).toContain('data-template-engine="html-static"')
    expect(html).toContain('hira-render-shell')
    expect(html).toContain('TEMPLATE.SYSTEM')
    expect(html).toContain('模板测试')
    expect(html).toContain('<section data-testid="body">ok</section>')
  })

  it('uses opaque card backgrounds and keeps decorative layers behind content', () => {
    const html = renderTemplateHtml({
      hero: 'TEST',
      eyebrow: 'TEMPLATE.SYSTEM',
      title: '模板测试',
      watermark: 'GUIDE',
      body: '<section data-testid="body">ok</section>'
    })

    expect(html).not.toContain('background: transparent;')
    expect(html).toContain('--hira-bg: #f8f9fb;')
    expect(html).toContain('--hira-surface: #ffffff;')
    expect(html).toContain('--hira-surface-strong: #ffffff;')
    expect(html).not.toContain('rgba(255, 255, 255, 0.96)')
    expect(html).not.toContain('rgba(241, 245, 249, 0.96)')
    expect(html).toMatch(/body\s*{[\s\S]*background:\s*var\(--hira-bg\);/)
    expect(html).toMatch(/\.hira-render-shell\s*{[\s\S]*background:\s*var\(--hira-surface\);/)
    expect(html).toMatch(/\.guide-watermark\s*{[\s\S]*z-index:\s*0;/)
    expect(html).toMatch(/\.render-content\s*{[\s\S]*z-index:\s*2;/)
  })

  it('explicitly hides document style containers from renderer screenshots', () => {
    const html = renderTemplateHtml({
      hero: 'TEST',
      eyebrow: 'TEMPLATE.SYSTEM',
      title: '模板测试',
      body: '<section data-testid="body">ok</section>'
    })

    expect(html).toContain('<head style="display:none!important">')
    expect(html).toContain('<style style="display:none!important">')
  })

  it('uses opaque backgrounds for resolver preview cards', () => {
    const html = buildResolverPreviewCardHtml({
      platform: 'general',
      displayName: '通用解析',
      pageUrl: 'https://example.com/post/1',
      title: '解析预览测试',
      description: '确认预览图不会依赖透明背景。',
      images: [],
      videos: []
    })

    expect(html).not.toContain('background: transparent;')
    expect(html).toContain('<head style="display:none!important">')
    expect(html).toContain('<style style="display:none!important">')
    expect(html).toMatch(/body\s*{[\s\S]*background:\s*#f4f4f5;/)
    expect(html).toMatch(/#container\s*{[\s\S]*background:\s*#f4f4f5;/)
  })

  it('builds a kkk-inspired grouped help card instead of plain help text', () => {
    const html = buildHelpCardHtml([
      {
        title: '常用功能',
        items: [
          { title: '#点歌 <关键词>', description: '使用默认音乐源点歌', icon: '♪' },
          { title: '自动识别分享链接', description: '按配置解析支持的平台链接', icon: '↗' }
        ]
      },
      {
        title: '多平台解析',
        subGroups: [
          {
            title: '关闭 KKK 兼容后接管',
            items: [
              { title: '抖音 / B站 / 小红书', description: '由 Hira 尝试解析' }
            ]
          }
        ],
        items: [
          { title: '抖音 / B站 / 小红书', description: '关闭 KKK 兼容后由 Hira 接管' }
        ]
      }
    ])

    expect(html).toContain('hira-render-shell')
    expect(html).toContain('SYSTEM READY')
    expect(html).toContain('HELP')
    expect(html).toContain('CURRENT MODULE')
    expect(html).toContain('插件帮助')
    expect(html).toContain('command-grid')
    expect(html).toContain('command-icon')
    expect(html).toContain('关闭 KKK 兼容后接管')
    expect(html).toContain('常用功能')
    expect(html).toContain('#点歌 &lt;关键词&gt;')
    expect(html).toContain('多平台解析')
    expect(html).not.toContain('Hira：')
  })

  it('builds a vinyl-shelf music pick card with numbered rows, dynamic cover, and ttl note', () => {
    const html = buildMusicListCardHtml([
      {
        title: '晴天',
        artists: '周杰伦',
        duration: '04:29',
        coverUrl: 'https://img.example.com/qingtian.jpg'
      },
      {
        title: '稻香',
        artists: '周杰伦',
        duration: '03:43'
      }
    ], 1, 1, {
      keyword: '晴天',
      source: '网易云',
      ttlSeconds: 180
    })

    expect(html).toContain('data-card="music-list-vinyl"')
    expect(html).toContain('<head style="display:none!important">')
    expect(html).toContain('<style style="display:none!important">')
    expect(html).toContain('HIRA MUSIC')
    expect(html).toContain('PAGE 01')
    expect(html).toContain('网易云')
    expect(html).toContain('music-row')
    expect(html).toContain('music-index')
    expect(html).toContain('01')
    expect(html).toContain('晴天')
    expect(html).toContain('周杰伦')
    expect(html).toContain('发序号点歌')
    expect(html).toContain('列表 3 分钟后失效')
    expect(html).toContain('https://img.example.com/qingtian.jpg')
    expect(html).toContain('vinyl-disc')
  })

  it('blocks file:// and javascript: cover/avatar urls in music and resolver preview cards', () => {
    const musicHtml = buildMusicListCardHtml([
      { title: '晴天', artists: '周杰伦', coverUrl: 'file:///etc/passwd' }
    ], 1, 1, { coverUrl: 'file:///etc/passwd' })
    expect(musicHtml).not.toContain('file:///etc/passwd')

    const resolverHtml = buildResolverPreviewCardHtml({
      platform: 'tieba',
      displayName: '贴吧',
      title: '测试',
      pageUrl: 'https://tieba.baidu.com/p/1',
      videos: [],
      images: ['file:///etc/hosts'],
      extras: {
        coverUrl: 'file:///etc/passwd',
        authorAvatar: 'javascript:alert(1)'
      }
    })
    expect(resolverHtml).not.toContain('file:///etc/passwd')
    expect(resolverHtml).not.toContain('file:///etc/hosts')
    expect(resolverHtml).not.toContain('javascript:alert(1)')
  })

  it('keeps inlined data:image cover URLs even when base64 contains width/thumb substrings alongside remote images', () => {
    const inlinedCover = 'data:image/jpeg;base64,/9j/w32/thumb/blur/AQIDBA=='
    const html = buildResolverPreviewCardHtml({
      platform: 'weibo',
      displayName: '微博',
      title: '防盗链测试',
      pageUrl: 'https://weibo.com/1/abc',
      videos: [],
      images: ['https://wx2.sinaimg.cn/mw2000/remote.jpg'],
      extras: {
        coverUrl: inlinedCover,
        authorAvatar: 'data:image/jpeg;base64,/9j/w16/avatar=='
      }
    })
    expect(html).toContain(`src="${inlinedCover}"`)
    expect(html).not.toContain('https://wx2.sinaimg.cn/mw2000/remote.jpg')
  })

  it('builds status cards for derivative status-like replies', () => {
    const html = buildStatusCardHtml({
      title: '运行状态',
      subtitle: '插件开关与解析配置',
      eyebrow: 'SYSTEM.STATUS',
      items: [
        { label: '点歌', value: '开启', detail: '默认源：QQ音乐', status: 'ok' },
        { label: '多平台解析', value: '关闭', detail: 'KKK 兼容：开启', status: 'off' },
        { label: 'ffmpeg', value: 'ffmpeg', detail: '用于合并 B站 DASH', status: 'info' }
      ]
    })

    expect(html).toContain('SYSTEM.STATUS')
    expect(html).toContain('STATUS')
    expect(html).toContain('运行状态')
    expect(html).toContain('status-grid')
    expect(html).toContain('status-pill status-ok')
    expect(html).toContain('status-pill status-off')
    expect(html).toContain('用于合并 B站 DASH')
  })

  it('builds a Hira-branded update card with version and change details', () => {
    const html = buildUpdateCardHtml({
      state: 'available',
      title: '发现 Git 更新',
      subtitle: '检测到 2 次新提交，更新前先展示摘要。',
      current: 'v0.1.0',
      latest: 'v0.1.0',
      source: 'Git',
      lagCount: 2,
      meta: [
        { label: '当前提交', value: 'd90d2e8' },
        { label: '远程提交', value: 'a1b2c3d' }
      ],
      details: ['a1b2c3d 优化更新卡片', 'b4c5d6e 修复 Cookie 迁移']
    })

    expect(html).toContain('UPDATE CHECK')
    expect(html).toContain('UPDATE')
    expect(html).toContain('发现 Git 更新')
    expect(html).toMatch(/当前版本<\/div>\s*<div class="update-node-value">v0\.1\.0<\/div>/)
    expect(html).toContain('当前提交')
    expect(html).toContain('d90d2e8')
    expect(html).toContain('远程提交')
    expect(html).toContain('a1b2c3d')
    expect(html).toContain('Git')
    expect(html).toContain('2 次')
    expect(html).toContain('优化更新卡片')
    expect(html).toContain('修复 Cookie 迁移')
    expect(html).toContain('karin-plugin-hira')
    expect(html).not.toContain('karin-plugin-kkk')
  })

  it('builds a resolver result card with platform, title, counts, and source url', () => {
    const html = buildResolverCardHtml({
      platform: 'weibo',
      displayName: '微博',
      title: '一条微博',
      description: '这是一段解析内容',
      author: 'Hira',
      pageUrl: 'https://weibo.com/123/abc',
      images: ['https://img/1.jpg', 'https://img/2.jpg'],
      videos: [{ url: 'D:/tmp/video.mp4' }]
    })

    expect(html).toContain('RESOLVER RESULT')
    expect(html).toContain('解析结果')
    expect(html).toContain('微博')
    expect(html).toContain('一条微博')
    expect(html).toContain('Hira')
    expect(html).toContain('图片')
    expect(html).toContain('2')
    expect(html).toContain('视频')
    expect(html).toContain('1')
    expect(html).toContain('https://weibo.com/123/abc')
  })

  it('builds a kkk-like light Xiaoheihe preview card without generic resolver chrome', () => {
    const html = buildXiaoheihePreviewCardHtml({
      platform: 'xiaoheihe',
      displayName: '小黑盒帖子',
      title: '图文混排帖子',
      description: '正文第一段内容预览，后续图文按原文顺序进入合并转发。',
      author: 'Hira',
      pageUrl: 'https://www.xiaoheihe.cn/app/bbs/link/abc123',
      images: ['https://img/cover.jpg', 'https://img/a.jpg'],
      videos: [{ url: 'https://cdn.example.test/xhh.mp4' }],
      extras: {
        tags: ['Steam', 'AI'],
        coverUrl: 'https://img/cover.jpg',
        authorAvatar: 'https://img/avatar.jpg',
        location: '上海',
        commentBlocks: [{ author: '路人', text: '评论', images: [] }]
      }
    })

    expect(html).toContain('resolver-preview-shell')
    expect(html).toContain('小黑盒帖子')
    expect(html).toContain('图文混排帖子')
    expect(html).toContain('Hira')
    expect(html).toContain('正文第一段内容预览')
    expect(html).toContain('#Steam')
    expect(html).toContain('#AI')
    expect(html).toContain('2 张图片')
    expect(html).toContain('1 个视频')
    expect(html).toContain('1 条评论')
    expect(html).toContain('padding: 8px;')
    expect(html).toContain('box-shadow: none;')
    expect((html.match(/border-radius: 8px;/g) || []).length).toBeGreaterThanOrEqual(2)
    expect(html).not.toContain('padding: 24px;')
    expect(html).not.toContain('0 20px 46px')
    expect(html).not.toContain('border-radius: 20px;')
    expect(html).not.toContain('border-radius: 18px;')
    expect(html).not.toContain('RESOLVE')
    expect(html).not.toContain('resolver-metrics')
    expect(html).not.toContain('https://www.xiaoheihe.cn/app/bbs/link/abc123')
  })

  it('omits comment counts from resolver preview cards when comments are disabled', () => {
    const html = buildResolverPreviewCardHtml({
      platform: 'weibo',
      displayName: '微博',
      title: '微博标题',
      description: '微博正文\n\n热门评论\n路人：评论',
      images: ['https://img/cover.jpg'],
      videos: [],
      extras: {
        commentBlocks: [{ author: '路人', text: '评论', images: [] }]
      }
    }, undefined, { commentsEnabled: false })

    expect(html).not.toContain('1 条评论')
    expect(html).toContain('微博正文')
    expect(html).not.toContain('热门评论')
    expect(html).not.toContain('路人：评论')
  })

  it('builds a kkk-like light Xiaohongshu preview card from the shared resolver template', () => {
    const html = buildXiaohongshuPreviewCardHtml({
      platform: 'xiaohongshu',
      displayName: '小红书笔记',
      title: '周末咖啡路线',
      description: '第一家店的拿铁很稳，第二家适合拍照，图文顺序会进入合并转发。',
      author: 'Hira',
      pageUrl: 'https://www.xiaohongshu.com/explore/abc123',
      images: ['https://img/cover.jpg', 'https://img/a.jpg'],
      videos: [],
      extras: {
        coverUrl: 'https://img/cover.jpg',
        authorAvatar: 'https://img/avatar.jpg',
        tags: ['咖啡', '周末']
      }
    })

    expect(html).toContain('resolver-preview-shell')
    expect(html).toContain('小红书笔记')
    expect(html).toContain('周末咖啡路线')
    expect(html).toContain('Hira')
    expect(html).toContain('第一家店的拿铁很稳')
    expect(html).toContain('#咖啡')
    expect(html).toContain('#周末')
    expect(html).toContain('2 张图片')
    expect(html).toContain('padding: 8px;')
    expect(html).toContain('box-shadow: none;')
    expect((html.match(/border-radius: 8px;/g) || []).length).toBeGreaterThanOrEqual(2)
    expect(html).not.toContain('RESOLVE')
    expect(html).not.toContain('resolver-metrics')
    expect(html).not.toContain('https://www.xiaohongshu.com/explore/abc123')
  })

  it('uses one shared light resolver preview skeleton for Xiaoheihe, Xiaohongshu, Weibo, and Tieba', () => {
    const platforms = [
      ['xiaoheihe', '小黑盒帖子'],
      ['xiaohongshu', '小红书笔记'],
      ['weibo', '微博'],
      ['tieba', '贴吧']
    ] as const

    for (const [platform, displayName] of platforms) {
      const html = buildResolverPreviewCardHtml({
        platform,
        displayName,
        title: `${displayName}标题`,
        description: `${displayName}摘要`,
        author: '作者',
        pageUrl: `https://example.test/${platform}`,
        images: ['https://img/cover.jpg'],
        videos: [],
        extras: {
          coverUrl: 'https://img/cover.jpg',
          tags: ['tag']
        }
      })

      expect(html).toContain('resolver-preview-shell')
      expect(html).toContain(`data-platform="${platform}"`)
      expect(html).toContain('resolver-preview-cover')
      expect(html).toContain(`${displayName}标题`)
      expect(html).toContain(`${displayName}摘要`)
      expect(html).toContain('#tag')
      expect(html).toContain('box-shadow: none;')
      expect(html).not.toContain('RESOLVE')
      expect(html).not.toContain('resolver-metrics')
      expect(html).not.toContain(`https://example.test/${platform}`)
    }
  })

  it('skips blurred or mosaic preview covers and hides the cover area when no usable image exists', () => {
    const html = buildResolverPreviewCardHtml({
      platform: 'xiaohongshu',
      displayName: '小红书笔记',
      title: '标题',
      description: '摘要',
      images: [
        'https://sns-img-qc.xhscdn.com/a.jpg?imageMogr2/blur/50x50',
        'https://sns-img-qc.xhscdn.com/a.jpg?imageView2/2/w/1080/format/webp'
      ],
      videos: [],
      extras: {
        coverUrl: 'https://sns-img-qc.xhscdn.com/a.jpg?imageMogr2/blur/50x50'
      }
    })

    expect(html).toContain('https://sns-img-qc.xhscdn.com/a.jpg?imageView2/2/w/1080/format/webp')
    expect(html).not.toContain('https://sns-img-qc.xhscdn.com/a.jpg?imageMogr2/blur/50x50')

    const noCoverHtml = buildResolverPreviewCardHtml({
      platform: 'xiaohongshu',
      displayName: '小红书笔记',
      title: '标题',
      description: '摘要',
      images: ['https://sns-img-qc.xhscdn.com/a.jpg?imageMogr2/blur/50x50'],
      videos: [],
      extras: {
        coverUrl: 'https://sns-img-qc.xhscdn.com/a.jpg?imageMogr2/blur/50x50'
      }
    })

    expect(noCoverHtml).toContain('resolver-preview-main-no-cover')
    expect(noCoverHtml).not.toContain('<img class="resolver-preview-cover"')
  })

  it('builds an error diagnostic card without leaking raw html', () => {
    const html = buildErrorCardHtml({
      title: '解析失败',
      subtitle: '微博',
      reason: '<script>alert(1)</script>',
      suggestion: '检查 Cookie 或稍后重试。',
      details: ['接口返回 403', '触发命令：微博链接']
    })

    expect(html).toContain('SYSTEM ERROR')
    expect(html).toContain('诊断卡片')
    expect(html).toContain('解析失败')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).not.toContain('<script>alert(1)</script>')
    expect(html).toContain('接口返回 403')
    expect(html).toContain('检查 Cookie 或稍后重试。')
  })

  it('renders card html to a base64 image element', async () => {
    const render = vi.fn(async () => Buffer.from('image-bytes').toString('base64'))
    const writeHtml = vi.fn(() => 'D:\\tmp\\hira-card.html')

    const result = await renderCardImage({
      name: 'help',
      html: '<main id="container">ok</main>',
      width: 760,
      writeHtml,
      render
    })

    expect(writeHtml).toHaveBeenCalledWith('<main id="container">ok</main>', 'help')
    expect(render).toHaveBeenCalledWith(expect.objectContaining({
      name: 'karin-plugin-hira/card-help',
      file: 'D:\\tmp\\hira-card.html',
      selector: '#container',
      type: 'png'
    }))
    expect(result).toEqual([{ type: 'image', file: `base64://${Buffer.from('image-bytes').toString('base64')}` }])
  })

  it('reuses screenshots for identical html and width after the second render', async () => {
    clearCardRenderCache()
    const render = vi.fn(async () => Buffer.from('cached-card').toString('base64'))
    const writeHtml = vi.fn(() => 'D:\\tmp\\cached-card.html')
    const html = '<main id="container">cached</main>'

    const first = await renderCardImage({ name: 'status', html, width: 920, writeHtml, render })
    const second = await renderCardImage({ name: 'status', html, width: 920, writeHtml, render })
    const third = await renderCardImage({ name: 'status', html, width: 920, writeHtml, render })

    // 首次不入缓存(一次性卡片防污染), 第二次入缓存, 第三次命中.
    expect(render).toHaveBeenCalledTimes(2)
    expect(third).toEqual(second)
    expect(second).toEqual(first)
    expect(third[0]?.file).toBe(`base64://${Buffer.from('cached-card').toString('base64')}`)
  })

  it('does not cache one-off cards that are never rendered twice', async () => {
    clearCardRenderCache()
    const render = vi.fn(async () => Buffer.from('oneoff-card').toString('base64'))
    const writeHtml = vi.fn(() => 'D:\\tmp\\oneoff-card.html')

    await renderCardImage({ name: 'resolver-preview', html: '<main id="container">a</main>', width: 920, writeHtml, render })
    await renderCardImage({ name: 'resolver-preview', html: '<main id="container">b</main>', width: 920, writeHtml, render })

    expect(render).toHaveBeenCalledTimes(2)
  })

  it('keeps cache entries separate for different widths', async () => {
    clearCardRenderCache()
    const render = vi.fn(async () => Buffer.from('width-card').toString('base64'))
    const writeHtml = vi.fn(() => 'D:\\tmp\\width-card.html')
    const html = '<main id="container">width</main>'

    await renderCardImage({ name: 'status', html, width: 760, writeHtml, render })
    await renderCardImage({ name: 'status', html, width: 920, writeHtml, render })

    expect(render).toHaveBeenCalledTimes(2)
  })

  it('writes card html into Karin html cache and prunes stale files beyond the retention limit', async () => {
    const fs = await import('node:fs')
    const path = await import('node:path')
    const cardName = `prune-check-${process.pid}`
    let lastFile = ''
    for (let index = 0; index < 24; index++) {
      lastFile = writeCardHtmlFile(`<main id="container">card-${index}</main>`, cardName)
    }

    expect(lastFile.replace(/\\/g, '/')).toContain(`/temp/html/karin-plugin-hira/card-${cardName}/`)
    expect(lastFile).toMatch(/\.html$/)
    const dir = path.dirname(lastFile)
    const remaining = fs.readdirSync(dir).filter(entry => entry.endsWith('.html'))
    expect(remaining.length).toBeLessThanOrEqual(20)
    expect(fs.existsSync(lastFile)).toBe(true)
    fs.rmSync(dir, { recursive: true, force: true })
  })
})
