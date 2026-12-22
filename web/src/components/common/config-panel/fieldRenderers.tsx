import { useEffect, useState, type ReactNode } from 'react'
import {
  Card,
  Description,
  FieldError,
  Input,
  Label,
  ListBox,
  Select,
  Switch,
  TextField
} from '@heroui/react'
import type { ConfigPanelLayoutClasses } from '../../../styles/desktopConfigPanel'
import type { ConfigType } from '../../../types/config'
import { booleanText } from './options'
import type {
  ConfigFieldRenderers,
  ConfigPath,
  DeviceLayout,
  SelectOption
} from './types'
import { getValue, toNumber, toPathKey } from './utils'

interface CreateConfigFieldRenderersArgs {
  config: ConfigType
  device: DeviceLayout
  classes: ConfigPanelLayoutClasses
  validationErrors: Record<string, string>
  updateConfigValue: (path: ConfigPath, value: unknown) => void
}

const parseListLines = (text: string) => text
  .split(/\r?\n/)
  .map((item) => item.trim())
  .filter(Boolean)

const arraysEqual = (left: string[], right: string[]) => (
  left.length === right.length && left.every((item, index) => item === right[index])
)

interface ListTextAreaProps {
  name: string
  values: string[]
  disabled: boolean
  placeholder: string
  hasError: boolean
  onChangeValues: (values: string[]) => void
}

const ListTextArea = ({ name, values, disabled, placeholder, hasError, onChangeValues }: ListTextAreaProps) => {
  const [draft, setDraft] = useState(() => values.join('\n'))

  useEffect(() => {
    setDraft((current) => (arraysEqual(parseListLines(current), values) ? current : values.join('\n')))
  }, [values])

  return (
    <textarea
      className={`min-h-28 w-full resize-y rounded-large border bg-default-50 px-3 py-2 text-sm outline-none transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
        hasError ? 'border-danger focus:border-danger' : 'border-default-200 focus:border-primary'
      }`}
      disabled={disabled}
      name={name}
      placeholder={placeholder}
      value={draft}
      onChange={(event) => {
        const nextText = event.currentTarget.value
        setDraft(nextText)
        onChangeValues(parseListLines(nextText))
      }}
      onBlur={() => {
        const cleaned = parseListLines(draft).join('\n')
        if (cleaned !== draft) setDraft(cleaned)
      }}
    />
  )
}

interface NumberInputFieldProps {
  name: string
  label: string
  help: ReactNode
  error?: string
  disabled: boolean
  displayValue: string
  placeholder: string
  min?: number
  max?: number
  step?: number
  pattern?: string
  parse: (value: string) => unknown
  onCommit: (value: unknown) => void
}

const NumberInputField = ({
  name,
  label,
  help,
  error,
  disabled,
  displayValue,
  placeholder,
  min,
  max,
  step,
  pattern,
  parse,
  onCommit
}: NumberInputFieldProps) => {
  const [draft, setDraft] = useState(displayValue)
  const [focused, setFocused] = useState(false)

  useEffect(() => {
    if (!focused) setDraft(displayValue)
  }, [displayValue, focused])

  const commitDraft = (raw: string) => {
    const trimmed = raw.trim()
    if (!trimmed) {
      // 清空后失焦不悄悄改写原值，恢复为当前已生效展示值
      setDraft(displayValue)
      return
    }
    const numeric = Number(trimmed)
    if (!Number.isFinite(numeric)) {
      setDraft(displayValue)
      return
    }
    onCommit(parse(trimmed))
    setDraft(String(numeric))
  }

  return (
    <TextField
      fullWidth
      isInvalid={Boolean(error)}
      isDisabled={disabled}
      name={name}
      type="number"
      value={draft}
      onChange={(nextValue) => {
        setDraft(nextValue)
        if (nextValue.trim() === '' || nextValue.endsWith('.') || nextValue === '-') return
        if (!Number.isFinite(Number(nextValue))) return
        onCommit(parse(nextValue))
      }}
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false)
        commitDraft(draft)
      }}
    >
      <Label className="font-semibold">{label}</Label>
      <Input
        max={max}
        min={min}
        pattern={pattern}
        placeholder={placeholder}
        step={step}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commitDraft(draft)
        }}
      />
      {error ? <FieldError>{error}</FieldError> : <Description>{help}</Description>}
    </TextField>
  )
}

export const createConfigFieldRenderers = ({
  config,
  classes,
  validationErrors,
  updateConfigValue
}: CreateConfigFieldRenderersArgs): ConfigFieldRenderers => {
  const renderHelp = (help: ReactNode) => <Description>{help}</Description>

  const renderSwitch: ConfigFieldRenderers['renderSwitch'] = (path, label, help, disabled = false) => {
    const selected = getValue<boolean>(config, path, false)

    return (
      <Switch
        isDisabled={disabled}
        isSelected={selected}
        onChange={(isSelected) => updateConfigValue(path, isSelected)}
      >
        <Switch.Control>
          <Switch.Thumb />
        </Switch.Control>
        <Switch.Content>
          <Label className="font-semibold">{label}</Label>
          {renderHelp(help || (selected ? booleanText.enabled : booleanText.disabled))}
        </Switch.Content>
      </Switch>
    )
  }

  const renderTextField: ConfigFieldRenderers['renderTextField'] = (path, label, help, options) => {
    const type = options?.type || 'text'
    const storedValue = getValue<unknown>(config, path, undefined)
    const displayValue = storedValue === undefined
      ? (type === 'number' ? options?.fallback ?? 0 : '')
      : (options?.format ? options.format(storedValue) : storedValue)
    const value = String(displayValue)
    const pathKey = toPathKey(path)
    const error = validationErrors[pathKey]
    const disabled = options?.disabled ?? false

    if (type === 'number') {
      const parse = options?.parse ?? ((nextValue: string) => toNumber(nextValue, options?.fallback ?? 0))
      return (
        <NumberInputField
          key={pathKey}
          name={pathKey}
          label={label}
          help={help}
          error={error}
          disabled={disabled}
          displayValue={value}
          placeholder={options?.placeholder || label}
          min={options?.min}
          max={options?.max}
          step={options?.step}
          pattern={options?.pattern}
          parse={parse}
          onCommit={(parsedValue) => updateConfigValue(path, parsedValue)}
        />
      )
    }

    return (
      <TextField
        fullWidth
        isInvalid={Boolean(error)}
        isDisabled={disabled}
        name={pathKey}
        type={type}
        value={value}
        onChange={(nextValue) => {
          const parsedValue = options?.parse ? options.parse(nextValue) : nextValue
          updateConfigValue(path, parsedValue)
        }}
      >
        <Label className="font-semibold">{label}</Label>
        <Input
          max={options?.max}
          min={options?.min}
          pattern={options?.pattern}
          placeholder={options?.placeholder || label}
          step={options?.step}
        />
        {error ? <FieldError>{error}</FieldError> : renderHelp(help)}
      </TextField>
    )
  }

  const renderListField: ConfigFieldRenderers['renderListField'] = (path, label, help, options) => {
    const values = getValue<string[]>(config, path, [])
    const normalizedValues = Array.isArray(values) ? values : []
    const disabled = options?.disabled ?? false
    const pathKey = toPathKey(path)
    const error = validationErrors[pathKey]

    return (
      <div className={classes.field}>
        <Label className="font-semibold">{label}</Label>
        <ListTextArea
          key={pathKey}
          name={pathKey}
          values={normalizedValues}
          disabled={disabled}
          placeholder={options?.placeholder || label}
          hasError={Boolean(error)}
          onChangeValues={(nextValues) => updateConfigValue(path, nextValues)}
        />
        {error ? <Description className="text-danger">{error}</Description> : renderHelp(help)}
      </div>
    )
  }

  const renderSelectField = (
    path: ConfigPath,
    label: string,
    help: ReactNode,
    options: SelectOption[],
    parser: (value: string) => unknown = (value) => value,
    disabled = false
  ) => {
    const pathKey = toPathKey(path)
    const value = String(getValue(config, path, options[0]?.value || ''))
    const disabledKeys = options.filter((item) => item.disabled).map((item) => item.value)
    const error = validationErrors[pathKey]

    return (
      <Select
        disabledKeys={disabledKeys}
        fullWidth
        isInvalid={Boolean(error)}
        isDisabled={disabled}
        name={pathKey}
        placeholder={label}
        value={value}
        variant="secondary"
        onChange={(nextValue) => {
          if (nextValue === null || Array.isArray(nextValue)) return
          updateConfigValue(path, parser(String(nextValue)))
        }}
      >
        <Label className="font-semibold">{label}</Label>
        <Select.Trigger>
          <Select.Value />
          <Select.Indicator />
        </Select.Trigger>
        {error ? <FieldError>{error}</FieldError> : renderHelp(help)}
        <Select.Popover>
          <ListBox>
            {options.map((item) => (
              <ListBox.Item key={item.value} id={item.value} textValue={item.label}>
                <div className="flex min-w-0 flex-col gap-1">
                  <Label>{item.label}</Label>
                  {item.description ? <Description>{item.description}</Description> : null}
                </div>
                <ListBox.ItemIndicator />
              </ListBox.Item>
            ))}
          </ListBox>
        </Select.Popover>
      </Select>
    )
  }

  return {
    renderSwitch,
    renderTextField,
    renderSelectField,
    renderListField,
    renderPageHeader: (title, description) => (
      <div className="mb-6 pr-36" data-config-section>
        <h2 className="text-2xl font-bold">{title}</h2>
        <div className="mt-2.5">
          <Description>{description}</Description>
        </div>
      </div>
    ),
    renderSubSection: (title, children) => (
      <Card data-config-section className="mb-4">
        <Card.Header className={classes.sectionHeader}>
          <Card.Title className="text-lg font-semibold">{title}</Card.Title>
        </Card.Header>
        <Card.Content className={classes.sectionContent}>
          <div className={classes.fields}>{children}</div>
        </Card.Content>
      </Card>
    )
  }
}
