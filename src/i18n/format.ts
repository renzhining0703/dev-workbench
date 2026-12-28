/**
 * 日期格式按语言收口
 *
 * 背景：全项目散落着 `format(d, 'M月d日')` / `'yyyy年M月d日'` 这类中文格式串，
 * 逐处改必漏。统一走这里，英文下自动换成 date-fns 的 enUS 风格。
 */
import { format } from 'date-fns'
import { enUS, zhCN } from 'date-fns/locale'
import type { Lang } from './types'

/** 某语言的 date-fns locale 对象 */
export function dateLocale(lang: Lang) {
  return lang === 'en' ? enUS : zhCN
}

/** 日期格式预设：中英各一套，key 语义化 */
const PATTERNS = {
  /** 12月14日 */
  monthDay: { zh: 'M月d日', en: 'MMM d' },
  /** 12月14日 · 周日 */
  monthDayWeek: { zh: 'M月d日 · EEEE', en: 'MMM d · EEEE' },
  /** 14 */
  day: { zh: 'd', en: 'd' },
  /** 2026年12月14日 周日 */
  full: { zh: 'yyyy年M月d日 EEEE', en: 'EEEE, MMM d, yyyy' },
  /** 12月14日 14:30 */
  dayFull: { zh: 'M月d日 HH:mm', en: 'MMM d, HH:mm' },
  /** 2026年12月14日 / Dec 14, 2026 */
  longDate: { zh: 'yyyy年M月d日', en: 'MMM d, yyyy' },
  /** 2026年12月 */
  month: { zh: 'yyyy年M月', en: 'MMMM yyyy' },
  /** 周日 */
  weekday: { zh: 'EEEE', en: 'EEEE' },
} satisfies Record<string, Record<Lang, string>>

export type DatePreset = keyof typeof PATTERNS

/** 按语言与预设格式化日期 */
export function fmtDate(date: Date | string | number, lang: Lang, preset: DatePreset = 'monthDay'): string {
  const d = date instanceof Date ? date : new Date(date)
  if (Number.isNaN(d.getTime())) return ''
  return format(d, PATTERNS[preset][lang], { locale: dateLocale(lang) })
}

/** 星期名（周日起，与 Date.getDay() 对齐） */
export function weekdayNamesSunFirst(lang: Lang): string[] {
  return lang === 'en'
    ? ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
    : ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
}

/** 星期标签（周一始，日历表头用） */
export function weekLabels(lang: Lang): string[] {
  return lang === 'en'
    ? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
    : ['一', '二', '三', '四', '五', '六', '日']
}
