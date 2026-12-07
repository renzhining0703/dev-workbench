/**
 * 用户自定义工时code（静态字典 TIMESHEET_CODES 之外的补充项）
 *
 * 存储与同步（与 uiPrefs 同模式）：
 *   - localStorage 单源：dev-workbench:timesheet-user-codes
 *   - 跨设备随账号同步走 settings.timesheetCodes 通道——服务端对 settings 做
 *     字段级展开合并且未知 key 透传保留（server/lib/merge.mjs），**服务端零改动**
 *   - 冲突策略：updatedAt 时间戳 LWW（applyRemote 仅在远端时间戳更新时覆盖本地）
 */

import { isTsAfter } from './uiPrefs'
import type { TimesheetCodeDef } from './timesheetCodes'

/** 打包结构：codes 全量列表 + 最后变更时间（跨设备 LWW 判定） */
export interface UserCodes {
  updatedAt: string
  codes: TimesheetCodeDef[]
}

const STORAGE_KEY = 'dev-workbench:timesheet-user-codes'

/** 读取本地自定义 code（无数据/脏数据返回空集） */
export function loadUserCodes(): UserCodes {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const merged = mergeUserCodes(JSON.parse(raw))
      if (merged) return merged
    }
  } catch {
    /* 存储不可用/脏数据：按空集处理 */
  }
  return { updatedAt: new Date(0).toISOString(), codes: [] }
}

/** 写本地 + 打时间戳（调用方负责随后触发同步推送） */
export function saveUserCodes(uc: UserCodes): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(uc))
  } catch {
    /* 存储不可用：忽略，仅影响持久化 */
  }
}

/** 任意来源（服务端 / 旧数据 / 脏数据）→ 合法 UserCodes；结构非法返回 null */
export function mergeUserCodes(raw: unknown): UserCodes | null {
  if (!raw || typeof raw !== 'object') return null
  const src = raw as Record<string, unknown>
  const updatedAt =
    typeof src.updatedAt === 'string' && src.updatedAt ? src.updatedAt : new Date(0).toISOString()
  if (!Array.isArray(src.codes)) return null
  // 逐项校验：code 必须是非空字符串，type 允许空串（无类型的 code 下拉里也能选）
  const codes: TimesheetCodeDef[] = []
  for (const item of src.codes) {
    if (!item || typeof item !== 'object') continue
    const c = (item as Record<string, unknown>).code
    const t = (item as Record<string, unknown>).type
    if (typeof c !== 'string' || !c.trim()) continue
    codes.push({ code: c, type: typeof t === 'string' ? t : '' })
  }
  return { updatedAt, codes }
}

/** 时间戳比较（复用 uiPrefs 的实现） */
export { isTsAfter }
