/**
 * i18n 入口：useI18n() 返回 { lang, setLang, t, fmt }
 *
 * 挂载位置：无需 Provider —— 语言状态在模块级 store（lib 层订阅），
 * 这样 StoreProvider 内外（含认证页）都能直接用。
 */
import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { getLang, setLang, subscribeLang } from './store'
import { makeT } from './translate'
import { fmtDate, weekLabels, weekdayNamesSunFirst, dateLocale, type DatePreset } from './format'

export type { Lang } from './types'
export { LANGS } from './types'
export type { I18nKey } from './zh'
export type { TParams } from './translate'
export { getLang, setLang } from './store'
export { statusKey, fieldKey, prioKey } from './labels'

/** 语言 + 翻译函数 + 日期格式化 */
export function useI18n() {
  const lang = useSyncExternalStore(subscribeLang, getLang, getLang)

  const t = useMemo(() => makeT(lang), [lang])

  const fmt = useCallback(
    (date: Date | string | number, preset?: DatePreset) => fmtDate(date, lang, preset),
    [lang],
  )

  const labels = useMemo(() => weekLabels(lang), [lang])
  /** 周日起的星期名，配合 Date.getDay() 用 */
  const weekdays = useMemo(() => weekdayNamesSunFirst(lang), [lang])
  const locale = useMemo(() => dateLocale(lang), [lang])

  return { lang, setLang, t, fmt, labels, weekdays, locale }
}
