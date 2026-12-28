/**
 * 枚举 → 字典 key 映射
 *
 * 数据层（types / fields / todos）里的 label 保持原样不动（同步、导出、逻辑判断都用它），
 * 展示层想显示本地化名称时走这里的 key 映射 + t()。
 */
import type { RequirementFieldKey } from '../lib/fields'
import type { TodoPriority } from '../types'
import type { I18nKey } from './zh'

/** 需求状态 → key（未知状态回退 pending，与 statusMeta 的降级口径一致） */
export function statusKey(status: string): I18nKey {
  const k = `status.${status}` as I18nKey
  return STATUS_KEY_SET.has(k) ? k : 'status.pending'
}

const STATUS_KEY_SET = new Set<string>([
  'status.pending',
  'status.developing',
  'status.testing',
  'status.ready',
  'status.paused',
  'status.published',
  'status.archived',
  'status.notStarted',
  'status.inProgress',
  'status.toConfirm',
  'status.done',
])

/** 需求字段 → key */
export function fieldKey(key: RequirementFieldKey): I18nKey {
  return `field.${key}` as I18nKey
}

/** 优先级 → key */
export function prioKey(p: TodoPriority): I18nKey {
  return `prio.${p}` as I18nKey
}
