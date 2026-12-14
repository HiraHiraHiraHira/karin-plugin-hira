import type { ReactNode } from 'react'

export type ConfigPath = Array<string | number>
export type ConfigRecord = Record<string | number, unknown>

export type SelectOption = {
  label: string
  value: string
  description?: string
  disabled?: boolean
}

export type TextFieldOptions = {
  type?: 'text' | 'number' | 'password'
  placeholder?: string
  disabled?: boolean
  fallback?: number
  min?: number
  max?: number
  step?: number
  pattern?: string
  format?: (value: unknown) => string | number
  parse?: (value: string) => unknown
}

export type DeviceLayout = 'desktop' | 'mobile'

export type ConfigFileKey =
  | 'app'
  | 'music'
  | 'resolver'
  | 'runtime'
  | 'light'
  | 'translate'
  | 'antispam'
  | 'ai'

export interface ConfigFieldRenderers {
  renderSwitch: (
    path: ConfigPath,
    label: string,
    help?: ReactNode,
    disabled?: boolean
  ) => ReactNode
  renderTextField: (
    path: ConfigPath,
    label: string,
    help: ReactNode,
    options?: TextFieldOptions
  ) => ReactNode
  renderSelectField: (
    path: ConfigPath,
    label: string,
    help: ReactNode,
    options: SelectOption[],
    parser?: (value: string) => unknown,
    disabled?: boolean
  ) => ReactNode
  renderListField: (
    path: ConfigPath,
    label: string,
    help: ReactNode,
    options?: { disabled?: boolean; placeholder?: string }
  ) => ReactNode
  renderPageHeader: (title: string, description: string) => ReactNode
  renderSubSection: (title: string, children: ReactNode) => ReactNode
}
