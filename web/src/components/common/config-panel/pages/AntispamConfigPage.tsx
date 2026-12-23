import type { ConfigPageProps } from './pageTypes'

const modeOptions = [
  { label: '单条消息张数', value: 'single', description: '只看一条消息里带了几张图，多选连发最准' },
  { label: '时间窗累计', value: 'window', description: '图片散着发也能抓到，但更容易误伤正常发图' },
  { label: '两者任一', value: 'both', description: '单条达到阈值或窗口累计达到阈值都提醒' }
]

const AntispamConfigPage = ({ renderers }: ConfigPageProps) => {
  const { renderPageHeader, renderSubSection, renderSwitch, renderTextField, renderSelectField } = renderers

  return (
    <>
      {renderPageHeader('防刷屏', '同一个群里有人一次发太多图时，@ 他一句提醒合并转发；合并转发卡片不计入张数。')}
      {renderSubSection('总开关', (
        <>
          {renderSwitch(['antispam', 'enabled'], '启用防刷屏提醒', '关闭后不再统计和提醒，群级开关也一并失效。')}
          {renderSwitch(['antispam', 'dryRun'], '只记录不提醒（实验）', '命中只写 data/antispam-events.jsonl，不发消息，用来观察误伤率。')}
          {renderTextField(['antispam', 'groupIds'], '生效群号', '可选，多个群号用逗号或空格分隔；留空表示所有群都生效。', { placeholder: '例如 123456789, 987654321' })}
          {renderTextField(['antispam', 'liveGroupIds'], '先真发提醒的群', '可选，分成上线用：只有这些群会真的 @ 提醒，其它群只记录。留空表示按下面的静默开关统一处理。', { placeholder: '例如 123456789' })}
          {renderTextField(['antispam', 'selfIds'], '统计白名单 Bot（selfId）', '可选，同群挂多个 Bot 时仅让名单里的账号统计，避免重复计数；留空表示所有接入 Bot 都统计。', { placeholder: '例如 10001, 10002' })}
        </>
      ))}
      {renderSubSection('判定口径', (
        <>
          {renderSelectField(['antispam', 'mode'], '统计方式', '单条最不容易误伤；时间窗能抓散着发的刷屏。', modeOptions)}
          {renderTextField(['antispam', 'threshold'], '单条张数阈值', '一条消息里达到几张就提醒；4 表示发了 4 张及以上。', { type: 'number', fallback: 4, min: 1, max: 50 })}
          {renderTextField(['antispam', 'smallImageMaxSide'], '小图尺寸上限（px）', '宽或高任一不超过这个值就算小图，不计入刷屏张数，比如 480×270 的动图；填 0 关闭。', { type: 'number', fallback: 300, min: 0, max: 2000 })}
          {renderTextField(['antispam', 'burstSeconds'], '连发合并间隔（秒）', '多选发图有时会被 QQ 拆成几条单图消息，间隔小于这个值就合并成一次连发再比阈值；填 0 关闭。', { type: 'number', fallback: 3, min: 0, max: 60 })}
          {renderTextField(['antispam', 'textThreshold'], '单条长文阈值（字）', '一条消息正文达到多少字算刷屏；填 0 表示不检测长文。', { type: 'number', fallback: 1000, min: 0, max: 5000 })}
          {renderTextField(['antispam', 'windowSeconds'], '累计窗口（秒）', '时间窗方式的回看范围，600 表示 10 分钟。', { type: 'number', fallback: 600, min: 10, max: 86400 })}
          {renderTextField(['antispam', 'windowThreshold'], '窗口张数阈值', '窗口内累计达到几张就提醒，仅时间窗方式生效。', { type: 'number', fallback: 6, min: 1, max: 100 })}
          {renderTextField(['antispam', 'cooldownSeconds'], '提醒冷却（秒）', '同一个人在同一群多久最多提醒一次。', { type: 'number', fallback: 600, min: 10, max: 86400 })}
        </>
      ))}
      {renderSubSection('提醒方式', (
        <>
          {renderSwitch(['antispam', 'ignoreAdmins'], '不提醒群主和管理员', '群管理发图通常有理由，默认跳过。')}
          {renderSwitch(['antispam', 'ignoreBots'], '不提醒其他 Bot', '默认跳过所有 Bot 账号发的消息；自己拿小号自测时可以临时关掉。')}
          {renderTextField(['antispam', 'text'], '提醒文案', '会引用触发的那条消息并 @ 他，{count} 会替换成命中的张数或字数。')}
        </>
      ))}
    </>
  )
}

export default AntispamConfigPage
