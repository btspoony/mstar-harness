/**
 * `mstar-panel` locale namespace: the host-only chrome this plugin owns for
 * the thin iframe shell. The workbench's own product strings come from the
 * embedded `mstar view` page; what remains here is the sidebar tab name, the
 * guide capsule, and the shell's loading / ready / recovery states.
 *
 * see packages/dsh/tests/theme-locale.spec.ts
 */

import type { LocaleDictOf } from '@deepseek-ai/dsh-client-ui-slots'

/** Locale namespace id for the workflow panel. */
export const NS = 'mstar-panel'

/** The host's locale id mapped onto the two product locales. */
export type ProductLocale = 'zh' | 'en'

export function productLocale(active: string): ProductLocale {
  return /^zh/i.test(active) ? 'zh' : 'en'
}

/** Panel dictionary keys: the thin shell chrome, and nothing else. */
export type PanelKey =
  | 'view.mstar-workflow'
  | 'guide.description'
  | 'shell.loading'
  | 'shell.ready'
  | 'shell.unavailable.heading'
  | 'shell.unavailable.hint'
  | 'shell.unavailable.retry'
  | 'shell.unavailable.popout'
  | 'shell.unavailable.no-harness'
  | 'shell.unavailable.invalid-origin'
  | 'shell.unavailable.malformed-answer'
  | 'shell.unavailable.start-failed'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    'mstar-panel': PanelKey
  }
}

/** zh dictionary (repo bilingual convention; zh is the stub fallback locale). */
export const zh: LocaleDictOf<'mstar-panel'> = {
  'view.mstar-workflow': '晨星工作流',
  'guide.description': '查看工作区状态、计划与迭代进度',
  'shell.loading': '正在加载晨星工作台…',
  'shell.ready': '晨星工作台已就绪',
  'shell.unavailable.heading': '暂时无法加载晨星工作台',
  'shell.unavailable.hint': '在仓库的 harness 根目录运行以下命令，或重试以重新连接：',
  'shell.unavailable.retry': '重试',
  'shell.unavailable.popout': '在新标签页打开完整页面',
  'shell.unavailable.no-harness': '此工作区未检测到 harness。',
  'shell.unavailable.invalid-origin': '无法确认当前页面的来源，因此没有加载工作台。',
  'shell.unavailable.malformed-answer': '宿主返回了无法识别的加载结果。',
  'shell.unavailable.start-failed': '工作台服务启动失败。',
}

/** en dictionary (the host's fallback locale). */
export const en: LocaleDictOf<'mstar-panel'> = {
  'view.mstar-workflow': 'Morning Star Workflow',
  'guide.description': 'See the workspace state, plans and iteration progress',
  'shell.loading': 'Loading the Morning Star workbench…',
  'shell.ready': 'Morning Star workbench ready',
  'shell.unavailable.heading': 'Could not load the Morning Star workbench',
  'shell.unavailable.hint': 'Run the command below from the workspace harness root, or retry to reconnect:',
  'shell.unavailable.retry': 'Retry',
  'shell.unavailable.popout': 'Open the full page in a new tab',
  'shell.unavailable.no-harness': 'No workspace harness was detected.',
  'shell.unavailable.invalid-origin': 'The current page origin could not be verified, so the workbench was not loaded.',
  'shell.unavailable.malformed-answer': 'The host answered in a shape this shell cannot read.',
  'shell.unavailable.start-failed': 'The workbench server failed to start.',
}
