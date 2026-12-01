import type { ConfigType } from '../../../../types/config'
import type { ConfigFieldRenderers, DeviceLayout } from '../types'

export interface ConfigPageProps {
  config: ConfigType
  device: DeviceLayout
  onApplyConfig: (config: ConfigType) => void
  renderers: ConfigFieldRenderers
}
