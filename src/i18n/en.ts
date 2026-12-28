/**
 * 英文字典（按模块聚合）
 *
 * 每个模块的 en 用 `Record<keyof typeof xxxZh, string>` 声明，
 * 作为整体再赋给 `Record<I18nKey, string>` —— 任一模块漏 key 都编译失败。
 */
import { baseEn } from './dict/base'
import { appEn } from './dict/app'
import { reqEn } from './dict/req'
import { todoEn } from './dict/todo'
import { tsEn } from './dict/ts'
import { enumsEn } from './dict/enums'
import type { I18nKey } from './zh'

export const en: Record<I18nKey, string> = {
  ...baseEn,
  ...appEn,
  ...reqEn,
  ...todoEn,
  ...tsEn,
  ...enumsEn,
}
