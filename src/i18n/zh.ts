/**
 * 中文基准字典（key 的唯一来源）
 *
 * 结构：本文件只做聚合，实际文案按模块放在 ./dict/*.ts，
 * 每个模块文件里 zh / en 并列，便于对照校对、翻译时不易漏。
 *
 * 约束：
 *  - key 命名 `模块.用途`；en.ts 用 `Record<I18nKey, string>` 声明，少一条编译失败
 *  - 只放「界面文案」：业务数据（需求名/项目名/工时 code/导出内容）不进字典
 *  - 插值用 {name} 占位
 */
import { baseZh } from './dict/base'
import { appZh } from './dict/app'
import { reqZh } from './dict/req'
import { todoZh } from './dict/todo'
import { tsZh } from './dict/ts'
import { enumsZh } from './dict/enums'

export const zh = {
  ...baseZh,
  ...appZh,
  ...reqZh,
  ...todoZh,
  ...tsZh,
  ...enumsZh,
} as const

export type I18nKey = keyof typeof zh
