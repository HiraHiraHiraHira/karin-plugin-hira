import { useEffect, useState } from 'react'

const themeStorageKey = 'theme'
const themeChangedEventName = 'hira-theme-changed'
const karinThemeMessageType = 'karin-theme-change'

const ThemeProps = {
  light: 'light',
  dark: 'dark',
  system: 'system',
  inverse: 'inverse'
} as const

type StoredTheme = typeof ThemeProps.system | typeof ThemeProps.inverse
type AppliedTheme = typeof ThemeProps.light | typeof ThemeProps.dark

interface KarinThemeMessage {
  type: typeof karinThemeMessageType
  theme?: StoredTheme
  appliedTheme?: AppliedTheme
}

const isStoredTheme = (value: string | null): value is StoredTheme => (
  value === ThemeProps.system || value === ThemeProps.inverse
)

const isAppliedTheme = (value: unknown): value is AppliedTheme => (
  value === ThemeProps.light || value === ThemeProps.dark
)

const isKarinThemeMessage = (value: unknown): value is KarinThemeMessage => {
  if (!value || typeof value !== 'object') return false
  return (value as Partial<KarinThemeMessage>).type === karinThemeMessageType
}

const readStoredTheme = (): StoredTheme => {
  const rawValue = localStorage.getItem(themeStorageKey)
  if (isStoredTheme(rawValue)) return rawValue

  try {
    const parsedValue = JSON.parse(rawValue ?? '')
    if (isStoredTheme(parsedValue)) return parsedValue
  } catch {
    // Karin 主 Web 会把 theme 写成普通字符串，这里兼容空值和非 JSON 值。
  }

  localStorage.setItem(themeStorageKey, ThemeProps.system)
  return ThemeProps.system
}

const getAppliedTheme = (theme: StoredTheme): AppliedTheme => {
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches
  if (theme === ThemeProps.system) return prefersDark ? ThemeProps.dark : ThemeProps.light
  return prefersDark ? ThemeProps.light : ThemeProps.dark
}

const applyResolvedThemeClass = (appliedTheme: AppliedTheme) => {
  document.documentElement.classList.remove(ThemeProps.light, ThemeProps.dark)
  document.documentElement.classList.add(appliedTheme)
  document.documentElement.dataset.theme = appliedTheme
  return appliedTheme
}

const isTrustedThemeMessageEvent = (event: MessageEvent<unknown>) => {
  if (event.origin === window.location.origin) return true
  return window.parent !== window && event.source === window.parent
}

export const useTheme = () => {
  const [themeState, setThemeState] = useState<{ theme: StoredTheme, appliedTheme: AppliedTheme }>(() => {
    const initialTheme = readStoredTheme()
    return { theme: initialTheme, appliedTheme: getAppliedTheme(initialTheme) }
  })

  useEffect(() => {
    applyResolvedThemeClass(themeState.appliedTheme)
  }, [themeState.appliedTheme])

  useEffect(() => {
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)')

    const syncFromStored = (nextTheme: StoredTheme, forcedApplied?: AppliedTheme) => {
      const nextApplied = forcedApplied ?? getAppliedTheme(nextTheme)
      setThemeState({ theme: nextTheme, appliedTheme: nextApplied })
    }

    const handleSystemThemeChange = () => {
      syncFromStored(readStoredTheme())
    }

    const handleStorageChange = (event: StorageEvent) => {
      if (event.key !== themeStorageKey) return
      syncFromStored(readStoredTheme())
    }

    const handleThemeChange = (event: Event) => {
      const nextTheme = (event as CustomEvent<StoredTheme>).detail
      if (!isStoredTheme(nextTheme)) return
      syncFromStored(nextTheme)
    }

    const handleKarinThemeMessage = (event: MessageEvent<unknown>) => {
      if (!isTrustedThemeMessageEvent(event)) return
      if (!isKarinThemeMessage(event.data)) return

      const messageTheme = event.data.theme
      const nextTheme: StoredTheme = isStoredTheme(messageTheme ?? null)
        ? messageTheme as StoredTheme
        : readStoredTheme()
      const nextApplied = isAppliedTheme(event.data.appliedTheme)
        ? event.data.appliedTheme
        : undefined

      localStorage.setItem(themeStorageKey, nextTheme)
      syncFromStored(nextTheme, nextApplied)
    }

    mediaQuery.addEventListener('change', handleSystemThemeChange)
    window.addEventListener('storage', handleStorageChange)
    window.addEventListener(themeChangedEventName, handleThemeChange)
    window.addEventListener('message', handleKarinThemeMessage)

    return () => {
      mediaQuery.removeEventListener('change', handleSystemThemeChange)
      window.removeEventListener('storage', handleStorageChange)
      window.removeEventListener(themeChangedEventName, handleThemeChange)
      window.removeEventListener('message', handleKarinThemeMessage)
    }
  }, [])

  return themeState
}
