/**
 * 翻译纯函数（无 DOM 依赖，便于单测）
 *
 * - interpolate：{name} 占位替换，缺参数保留原占位而不报错
 * - makeT：按语言产 t(key, params)；英文缺 key 回退中文，中文缺 key 回退 key 本身
 *   （宁可露出 key，也绝不渲染成 undefined / 白屏）
 */
import type { Lang } from './types'
import { zh, type I18nKey } from './zh'
import { en } from './en'

export type TParams = Record<string, string | number>

/** 把 {name} 占位替换为参数值；未提供的占位原样保留 */
export function interpolate(template: string, params?: TParams): string {
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in params ? String(params[name]) : whole,
  )
}

/** 取某语言下某 key 的原始文案（英缺回退中，中缺回退 key） */
export function lookup(lang: Lang, key: I18nKey): string {
  const dict = lang === 'en' ? en : zh
  return dict[key] ?? zh[key] ?? key
}

/** 生成某语言的 t 函数 */
export function makeT(lang: Lang) {
  return (key: I18nKey, params?: TParams): string => interpolate(lookup(lang, key), params)
}
