import { musicSourceOptions } from '../options'
import type { ConfigPageProps } from './pageTypes'

const MusicConfigPage = ({ renderers }: ConfigPageProps) => {
  const { renderListField, renderPageHeader, renderSelectField, renderSubSection, renderSwitch, renderTextField } = renderers

  return (
    <>
      {renderPageHeader('点歌', '点歌来源、卡片通道、多选列表、语音点歌、Cookie、B站凭据和音乐 API。')}
      {renderSubSection('点歌体验', (
        <>
          {renderSwitch(['music', 'enabled'], '启用点歌', '开启后响应点歌、歌词、语音和 B站音乐链接命令。')}
          {renderSelectField(['music', 'defaultSource'], '默认音乐源', '未指定平台时优先使用的搜索来源。', musicSourceOptions)}
          {renderSwitch(['music', 'listModeDefault'], '默认列表模式', '开启后普通点歌也先返回多选列表。')}
          {renderSwitch(['music', 'highQuality'], '高品质点歌', '开启后语音优先直传原音质（失败降级 SILK）；网易云音源请求 lossless（关闭为 exhigh）。')}
          {renderSwitch(['music', 'voiceEnabled'], '启用语音点歌', '开启后可使用语音点歌相关命令。')}
          {renderTextField(['music', 'pageSize'], '每页数量', '多选点歌列表每页展示的歌曲数量。', { type: 'number', fallback: 20, min: 1, max: 20 })}
          {renderTextField(['music', 'sessionTtlSeconds'], '会话有效期（秒）', '多选列表保留多久可继续用序号选择。', { type: 'number', fallback: 180, min: 30, max: 3600 })}
        </>
      ))}
      {renderSubSection('点歌卡片通道', (
        <>
          {renderListField(
            ['music', 'card', 'channels'],
            '通道优先级',
            '每行一个通道，按顺序尝试并自动降级；可选值：platform、oidb、ark、music。',
            { placeholder: 'platform\noidb\nark\nmusic' }
          )}
          {renderSwitch(['music', 'card', 'textFallback'], '文字链接兜底', '所有卡片通道都失败时，退回「标题 - 歌手 + 链接」文本避免无回应。')}
          {renderSwitch(['music', 'card', 'platform', 'enabled'], '启用 Platform 通道', '发平台标准 ID 卡（网易云等原生卡样式，签名由协议端完成）。')}
          {renderSwitch(['music', 'card', 'oidb', 'enabled'], '启用 OIDB 通道', '本机拼 OIDB 0xb77_9 包经 send_packet 发送（QQ音乐首选，Milky 自动跳过）。')}
          {renderSwitch(['music', 'card', 'music', 'enabled'], '启用自定义 Music 通道', '自定义 music 段兜底，由协议端内置服务签名。')}
          {renderTextField(['music', 'card', 'breaker', 'failThreshold'], '熔断失败阈值', 'oidb / ark 通道连续失败达到该次数后进入冷却。', { type: 'number', fallback: 3, min: 1, max: 20 })}
          {renderTextField(['music', 'card', 'breaker', 'cooldownSeconds'], '熔断冷却（秒）', '通道触发熔断后跳过多久再尝试恢复。', { type: 'number', fallback: 600, min: 10, max: 86400 })}
        </>
      ))}
      {renderSubSection('Platform 平台卡映射', (
        <>
          {renderTextField(['music', 'card', 'platform', 'types', 'qq'], 'QQ 音乐映射', '默认留空跳过 platform 通道；可选 qq、163、kugou、migu、kuwo。')}
          {renderTextField(['music', 'card', 'platform', 'types', 'netease'], '网易云映射', '默认 163；留空跳过 platform 通道。')}
          {renderTextField(['music', 'card', 'platform', 'types', 'kuwo'], '酷我映射', '默认留空跳过 platform 通道；可填 kuwo。')}
          {renderTextField(['music', 'card', 'platform', 'types', 'kugou'], '酷狗映射', '默认留空跳过 platform 通道；可填 kugou。')}
          {renderTextField(['music', 'card', 'platform', 'types', 'bilibili'], 'B站映射', '通常留空，B站不支持标准平台音乐 ID 卡。')}
        </>
      ))}
      {renderSubSection('Ark 第三方签名通道', (
        <>
          {renderTextField(['music', 'card', 'ark', 'apiUrl'], 'Ark 签名接口', '返回 { code: 200, data: <ark 卡片> } 的签名服务地址。')}
          {renderTextField(['music', 'card', 'ark', 'key'], 'Ark 签名 Key', '留空时自动跳过 ark 通道；已配置值显示为掩码，直接保存保留原值。', { type: 'password' })}
          {renderTextField(['music', 'card', 'ark', 'timeoutMs'], 'Ark 请求超时（毫秒）', '单次调用第三方签名服务的超时时间。', { type: 'number', fallback: 3000, min: 1000, max: 30000 })}
          {renderTextField(['music', 'card', 'ark', 'retries'], 'Ark 重试次数', '第三方签名失败后的额外重试次数（0 表示不重试）。', { type: 'number', fallback: 0, min: 0, max: 5 })}
          {renderSwitch(['music', 'card', 'ark', 'attachCover'], '附带独立封面图', '默认关闭，因为 Ark 卡片本身已包含封面。')}
          {renderTextField(['music', 'card', 'ark', 'formats', 'qq'], 'QQ 音乐 format', '传给签名服务的 format 参数，留空则该平台不走 ark。')}
          {renderTextField(['music', 'card', 'ark', 'formats', 'netease'], '网易云 format', '传给签名服务的 format 参数，留空则该平台不走 ark。')}
          {renderTextField(['music', 'card', 'ark', 'formats', 'kuwo'], '酷我 format', '传给签名服务的 format 参数，留空则该平台不走 ark。')}
          {renderTextField(['music', 'card', 'ark', 'formats', 'kugou'], '酷狗 format', '传给签名服务的 format 参数，留空则该平台不走 ark。')}
          {renderTextField(['music', 'card', 'ark', 'formats', 'bilibili'], 'B站 format', '传给签名服务的 format 参数，留空则该平台不走 ark。')}
        </>
      ))}
      {renderSubSection('音乐 Cookie（可选）', (
        <>
          {renderTextField(['music', 'cookies', 'netease'], '网易云 Cookie', '已配置值显示为掩码，直接保存会保留原值，清空后才会删除。', { type: 'password' })}
          {renderTextField(['music', 'cookies', 'qq'], 'QQ音乐 Cookie', '已配置值显示为掩码，直接保存会保留原值，清空后才会删除。', { type: 'password' })}
          {renderTextField(['music', 'cookies', 'kuwo'], '酷我 Cookie', '已配置值显示为掩码，直接保存会保留原值，清空后才会删除。', { type: 'password' })}
          {renderTextField(['music', 'cookies', 'kugou'], '酷狗 Cookie', '已配置值显示为掩码，直接保存会保留原值，清空后才会删除。', { type: 'password' })}
          {renderTextField(['music', 'cookies', 'bilibili'], 'B站 Cookie', '用于 B站音乐链接解析；已配置值显示为掩码，直接保存会保留原值，清空后才会删除。', { type: 'password' })}
        </>
      ))}
      {renderSubSection('B站音乐 App 凭据（可选）', (
        <>
          {renderTextField(['music', 'bilibili', 'appKey'], 'B站 App Key', '默认内置公开凭据；已配置值显示为掩码，直接保存保留原值，清空后回退内置凭据或环境变量。', { type: 'password' })}
          {renderTextField(['music', 'bilibili', 'appSecret'], 'B站 App Secret', '默认内置公开凭据；已配置值显示为掩码，直接保存保留原值，清空后回退内置凭据或环境变量。', { type: 'password' })}
        </>
      ))}
      {renderSubSection('音乐 API', (
        <>
          {renderTextField(['music', 'api', 'neteaseBaseUrl'], '网易云基础 API', '网易云搜索接口基础地址。')}
          {renderTextField(['music', 'api', 'qqTempApi'], 'QQ 临时 API', '需要包含 {keyword} 和 {index} 占位符。')}
          {renderSwitch(['music', 'api', 'aggregatorEnabled'], '启用聚合音源兜底', '原生接口拿不到播放直链时，使用聚合音源兜底搜索与直链。')}
          {renderTextField(['music', 'api', 'aggregatorUrl'], '聚合音源地址', '默认 https://music.txqq.pro/，留空则跳过聚合兜底。')}
        </>
      ))}
    </>
  )
}

export default MusicConfigPage
