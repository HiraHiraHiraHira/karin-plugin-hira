import { Description } from '@heroui/react'

import type { ConfigPageProps } from './pageTypes'

const MemeConfigPage = ({ config, renderers }: ConfigPageProps) => {
  const { renderPageHeader, renderSubSection, renderSwitch, renderTextField } = renderers
  const categories = config.meme?.categories ?? []
  const enabledCategories = categories.filter((item) => item.enabled).length
  const searchSources = config.meme?.searchSources ?? []
  const sites = config.meme?.sites ?? []

  return (
    <>
      {renderPageHeader('表情包', '随机表情包、中文关键词搜图与图包源网站清单。')}
      {renderSubSection('基础设置', (
        <>
          {renderSwitch(['meme', 'enabled'], '启用表情包', '关闭后不再响应随机表情包、搜表情和图源清单命令。')}
          {renderTextField(['meme', 'defaultCount'], '默认发送张数', '命令未指定张数时的默认发送数量（不能大于单次最大发送张数）。', { type: 'number', fallback: 10, min: 1, max: 20 })}
          {renderTextField(['meme', 'maxCount'], '单次最大发送张数', '单次命令允许发送的张数上限（1 到 20）。', { type: 'number', fallback: 10, min: 1, max: 20 })}
          {renderTextField(['meme', 'cooldownSeconds'], '同群同分类冷却（秒）', '同一群/私聊对同一分类的冷却时长，填 0 表示关闭冷却。', { type: 'number', fallback: 5, min: 0, max: 3600 })}
          {renderTextField(['meme', 'cacheTtlHours'], '远程图源缓存（小时）', 'GitHub 目录树与 OwO 索引的缓存有效时长（1 到 168 小时）。', { type: 'number', fallback: 12, min: 1, max: 168 })}
          {renderTextField(['meme', 'githubCdnBase'], 'GitHub 图片 CDN 前缀', '拼接 GitHub 图库图片直链使用的 CDN 前缀（不含尾部斜杠）。')}
        </>
      ))}
      {renderSubSection('图源清单（YAML 管理）', (
        <Description>
          当前已配置 {enabledCategories}/{categories.length} 个启用分类、{searchSources.length} 个关键词检索源、{sites.length} 个推荐网站。
          分类别名、图源仓库与网站结构可在插件配置目录的 meme.yaml 中自定义编辑。
        </Description>
      ))}
    </>
  )
}

export default MemeConfigPage
