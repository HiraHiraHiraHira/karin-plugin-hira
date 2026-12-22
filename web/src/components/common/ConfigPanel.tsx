/**
 * 通用配置管理面板。
 * 配置项直接在前端硬编码，不依赖 Karin schema 数据。
 */

import { useEffect, useMemo, useRef, type FormEvent, type Key } from 'react'
import { Button, Description, Form, Spinner, Tabs, Tooltip, toast } from '@heroui/react'
import { useMemoizedFn, useRequest, useSetState } from 'ahooks'
import { RotateCcw, Save } from 'lucide-react'
import { getConfig, saveConfig } from '../../api/config'
import type { ConfigType } from '../../types/config'
import ActiveConfigPage from './config-panel/pages/ActiveConfigPage'
import { configFiles } from './config-panel/options'
import { getLayoutClasses } from './config-panel/layout'
import { createConfigFieldRenderers } from './config-panel/fieldRenderers'
import { setValue } from './config-panel/utils'
import { validateConfig } from './config-panel/validation'
import type { ConfigFileKey, ConfigPath, DeviceLayout } from './config-panel/types'

interface ConfigPanelProps {
  device?: DeviceLayout
}

const ConfigPanel = ({ device = 'desktop' }: ConfigPanelProps) => {
  const panelRef = useRef<HTMLDivElement>(null)
  const [state, setPanelState] = useSetState({
    config: null as ConfigType | null,
    savedSnapshot: '',
    activeFile: 'app' as ConfigFileKey
  })
  const { activeFile, config, savedSnapshot } = state
  const classes = useMemo(() => getLayoutClasses(device), [device])
  const controlSize = device === 'mobile' ? 'sm' : 'md'
  const hasConfig = Boolean(config)

  const { loading, error: loadError, run: fetchConfig } = useRequest(getConfig, {
    onSuccess: (data) => {
      setPanelState({
        config: data,
        savedSnapshot: JSON.stringify(data)
      })
    },
    onError: (error) => {
      toast.danger('加载配置失败', { description: error.message })
    }
  })

  const { loading: saving, runAsync: submitConfig } = useRequest(saveConfig, {
    manual: true
  })

  const hasChanges = useMemo(() => {
    return config ? JSON.stringify(config) !== savedSnapshot : false
  }, [config, savedSnapshot])

  const validationErrors = useMemo(() => {
    return validateConfig(config)
  }, [config])

  const validationEntries = useMemo(() => {
    return Object.entries(validationErrors).filter(([, message]) => Boolean(message))
  }, [validationErrors])

  const hasValidationError = validationEntries.length > 0

  const errorCountByTab = useMemo(() => {
    const counts: Partial<Record<ConfigFileKey, number>> = {}
    for (const [path] of validationEntries) {
      const tabKey = path.split('.')[0] as ConfigFileKey
      counts[tabKey] = (counts[tabKey] ?? 0) + 1
    }
    return counts
  }, [validationEntries])

  const tabLabelByKey = useMemo(() => {
    return Object.fromEntries(configFiles.map((item) => [item.key, item.label])) as Record<ConfigFileKey, string>
  }, [])

  const saveActionActive = useMemo(() => {
    return hasChanges && !hasValidationError && !loading && !saving
  }, [hasChanges, hasValidationError, loading, saving])

  const updateConfigValue = useMemoizedFn((path: ConfigPath, value: unknown) => {
    setPanelState((current) => {
      if (!current.config) return null
      return { config: setValue(current.config, path, value) }
    })
  })

  const applyMigratedConfig = useMemoizedFn((nextConfig: ConfigType) => {
    setPanelState({ config: nextConfig })
  })

  const handleSave = useMemoizedFn(() => {
    if (!config || !hasChanges || hasValidationError || saving) return

    const nextConfig = config
    const savePromise = submitConfig(nextConfig).then((savedConfig) => {
      setPanelState({ config: savedConfig, savedSnapshot: JSON.stringify(savedConfig) })
    })

    toast.promise(savePromise, {
      loading: '正在保存配置...',
      success: '配置已保存',
      error: (error) => error instanceof Error ? error.message : '保存配置失败'
    })
  })

  useEffect(() => {
    if (!hasChanges) return
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload)
    }
  }, [hasChanges])

  const handleReset = useMemoizedFn(() => {
    fetchConfig()
  })

  const handleTabChange = useMemoizedFn((key: Key) => {
    setPanelState({ activeFile: key as ConfigFileKey })
  })

  const handleFormSubmit = useMemoizedFn((event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    handleSave()
  })

  useEffect(() => {
    if (!hasConfig) return
    const container = panelRef.current?.querySelector<HTMLElement>('[data-config-tabs-scroll="true"]')
    if (!container) return

    const handleTabsWheel = (event: WheelEvent) => {
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY)
        ? event.deltaX
        : event.deltaY

      if (!delta) return

      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation()

      if (container.scrollWidth <= container.clientWidth) return

      container.scrollLeft += delta
    }

    container.addEventListener('wheel', handleTabsWheel, { passive: false })

    return () => {
      container.removeEventListener('wheel', handleTabsWheel)
    }
  }, [hasConfig])

  if (loading && !config) {
    return (
      <div className={`${classes.root} ${classes.loading}`}>
        <Spinner size="sm" aria-label="正在读取配置" />
        <span>正在读取配置</span>
      </div>
    )
  }

  if (!config) {
    return (
      <div className={`${classes.root} ${classes.loading} flex-col`}>
        <Description>{loadError?.message || '读取配置失败，请检查后端服务状态。'}</Description>
        <Button size={controlSize} variant="secondary" onPress={handleReset}>
          <RotateCcw size={16} aria-hidden="true" />
          <span>重试</span>
        </Button>
      </div>
    )
  }

  const renderers = createConfigFieldRenderers({
    config,
    device,
    classes,
    validationErrors,
    updateConfigValue
  })

  const actionControls = (
    <div className={classes.floatingActions}>
      <div className={classes.actionControls}>
        <Tooltip delay={0}>
          <Tooltip.Trigger aria-label="重新读取配置">
            <Button isIconOnly size={controlSize} variant="secondary" isDisabled={loading || saving} onPress={handleReset}>
              <RotateCcw size={16} aria-hidden="true" />
            </Button>
          </Tooltip.Trigger>
          <Tooltip.Content showArrow placement="bottom">
            <Tooltip.Arrow />
            重新读取
          </Tooltip.Content>
        </Tooltip>
        <Button
          size={controlSize}
          isDisabled={!saveActionActive}
          isPending={saving}
          onPress={handleSave}
          variant="primary"
        >
          <Save size={16} aria-hidden="true" />
          <span>保存</span>
        </Button>
      </div>
    </div>
  )

  return (
    <div ref={panelRef} className={classes.root}>
      <Form className={classes.form} onSubmit={handleFormSubmit}>
        <Tabs className="w-full min-w-0 max-w-full" selectedKey={activeFile} onSelectionChange={handleTabChange}>
          <Tabs.ListContainer
            className={classes.tabsListContainer}
            data-config-tabs-scroll="true"
            data-scrollbar="none"
          >
            <Tabs.List aria-label="配置文件选择" className={classes.tabsList}>
              {configFiles.map((item, index) => {
                const tabErrors = errorCountByTab[item.key] ?? 0
                return (
                  <Tabs.Tab key={item.key} id={item.key}>
                    {index > 0 ? <Tabs.Separator /> : null}
                    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                      <span>{item.label}</span>
                      {tabErrors > 0 ? (
                        <span
                          aria-label={`${tabErrors} 项校验错误`}
                          className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-semibold leading-none text-white"
                        >
                          {tabErrors}
                        </span>
                      ) : null}
                    </span>
                    <Tabs.Indicator />
                  </Tabs.Tab>
                )
              })}
            </Tabs.List>
          </Tabs.ListContainer>
        </Tabs>

        {hasValidationError ? (
          <div
            role="alert"
            aria-live="polite"
            className="rounded-large border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger"
          >
            <div className="font-semibold">
              存在 {validationEntries.length} 项配置校验错误，修复后方可保存：
            </div>
            <ul className="mt-1.5 list-disc space-y-1 pl-5">
              {validationEntries.slice(0, 5).map(([path, message]) => {
                const tabKey = path.split('.')[0] as ConfigFileKey
                const tabLabel = tabLabelByKey[tabKey] || tabKey
                return (
                  <li key={path}>
                    <button
                      type="button"
                      className="underline decoration-danger/50 underline-offset-2 hover:decoration-danger"
                      onClick={() => handleTabChange(tabKey)}
                    >
                      [{tabLabel}] {path}
                    </button>
                    ：{message}
                  </li>
                )
              })}
              {validationEntries.length > 5 ? <li>还有 {validationEntries.length - 5} 项错误…</li> : null}
            </ul>
          </div>
        ) : null}

        <div className="relative min-w-0 max-w-full">
          {actionControls}
          <div key={activeFile}>
            <ActiveConfigPage
              activeFile={activeFile}
              config={config}
              device={device}
              onApplyConfig={applyMigratedConfig}
              renderers={renderers}
            />
          </div>
        </div>
      </Form>
    </div>
  )
}

export default ConfigPanel
