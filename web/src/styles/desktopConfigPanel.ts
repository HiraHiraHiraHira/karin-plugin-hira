/**
 * PC 端配置面板布局类。
 * 只放布局、间距和尺寸，不覆盖 HeroUI 组件视觉。
 */
export interface ConfigPanelLayoutClasses {
  root: string
  loading: string
  form: string
  floatingActions: string
  actionControls: string
  sectionHeader: string
  sectionContent: string
  fields: string
  field: string
  tabsListContainer: string
  tabsList: string
}

export const desktopConfigPanelClasses: ConfigPanelLayoutClasses = {
  root: 'relative flex min-w-0 max-w-full flex-col gap-8',
  loading: 'flex min-h-80 items-center justify-center gap-3',
  form: 'flex min-w-0 max-w-full flex-col gap-6',
  floatingActions: 'fixed right-6 top-20 z-10 rounded-xl bg-background/85 px-2 py-1.5 shadow-sm backdrop-blur-md',
  actionControls: 'flex items-center justify-end gap-3',
  sectionHeader: 'p-2',
  sectionContent: 'p-6',
  fields: 'grid grid-cols-2 gap-x-6 gap-y-5',
  field: 'flex min-w-0 flex-col gap-2',
  tabsListContainer: 'w-full min-w-0 max-w-full overflow-x-auto overflow-y-hidden overscroll-x-contain overscroll-y-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
  tabsList: 'w-fit min-w-max *:w-fit *:min-w-fit *:flex-none *:shrink-0 *:whitespace-nowrap'
}
