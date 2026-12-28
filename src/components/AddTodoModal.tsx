import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { startOfMonth } from 'date-fns'
import type { Requirement, TodoItem, TodoPriority } from '../types'
import { PRIORITY_META, defaultTodoContent, linkedTodosOf } from '../lib/todos'
import { fmtDateShort, toDateStr } from '../lib/utils'
import { Modal } from './ui'
import { useI18n } from '../i18n'
import { CalendarGrid } from './CalendarGrid'

/**
 * 需求列表「+ 待办」弹框
 *
 * - 三个字段：待办内容（预填「开发：需求名」）/ 日期（默认今天）/ 优先级（默认普通）
 * - 已有关联待办时顶部展示提示条（含各条日期与完成状态）——同一需求允许分多天排
 * - 所选日期已存在该需求的待办时禁用提交，避免同日重复
 * - 提交后由外层调 store.addTodo(content, date, { requirementId, priority })
 */

const PRIORITIES: TodoPriority[] = ['low', 'normal', 'high']

/** 日期快捷按钮：今天 / 明天 / 下周一（显示名走 i18n） */
function quickDates(): { labelKey: 'todo.quick.today' | 'todo.quick.tomorrow' | 'todo.quick.nextMonday'; date: string }[] {
  const today = new Date()
  const tomorrow = new Date(today)
  tomorrow.setDate(tomorrow.getDate() + 1)
  const nextMonday = new Date(today)
  // getDay(): 0=周日 … 1=周一。距下一个周一的天数（今天是周一则 +7）
  nextMonday.setDate(nextMonday.getDate() + ((8 - nextMonday.getDay()) % 7 || 7))
  return [
    { labelKey: 'todo.quick.today', date: toDateStr(today) },
    { labelKey: 'todo.quick.tomorrow', date: toDateStr(tomorrow) },
    { labelKey: 'todo.quick.nextMonday', date: toDateStr(nextMonday) },
  ]
}


export function AddTodoModal({
  open,
  requirement,
  todos,
  onClose,
  onSubmit,
}: {
  open: boolean
  /** 目标需求；null 时不渲染 */
  requirement: Requirement | null
  /** 全量待办（active 过滤后），用于算已有关联与同日去重 */
  todos: TodoItem[]
  onClose: () => void
  onSubmit: (args: { content: string; date: string; priority: TodoPriority }) => void
}) {
  const [content, setContent] = useState('')
  const [date, setDate] = useState('')
  const [priority, setPriority] = useState<TodoPriority>('normal')
  const [calOpen, setCalOpen] = useState(false)
  const [calMonth, setCalMonth] = useState(() => startOfMonth(new Date()))
  const dateWrapRef = useRef<HTMLDivElement>(null)

  const reqId = requirement?.id ?? ''

  // 每次打开（或切换需求）重置为默认值
  useEffect(() => {
    if (!open || !requirement) return
    setContent(defaultTodoContent(requirement))
    setDate(toDateStr(new Date()))
    setPriority('normal')
    setCalOpen(false)
  }, [open, reqId, requirement])

  // 点击弹层外部关闭
  useEffect(() => {
    if (!calOpen) return
    const onDown = (e: MouseEvent) => {
      if (dateWrapRef.current && !dateWrapRef.current.contains(e.target as Node)) setCalOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [calOpen])

  const existing = useMemo(
    () => (reqId ? linkedTodosOf(todos, reqId) : []),
    [todos, reqId],
  )

  const { t, fmt, weekdays } = useI18n()
  const quick = useMemo(quickDates, [])

  // 绿点 = 该需求已排待办的日期（弹层里辅助避开重复日）
  const existingDays = useMemo(() => new Set(existing.map((t) => t.date)), [existing])

  const todayStr = toDateStr(new Date())
  const dateChipLabel = (() => {
    if (!date) return t('todo.pickDate')
    if (date === todayStr) return t('todo.quick.today')
    const d = new Date(date + 'T00:00:00')
    return `${fmt(d, 'monthDay')} · ${weekdays[d.getDay()]}`
  })()

  const trimmed = content.trim()
  const dateTaken = existing.some((t) => t.date === date)
  const canSubmit = trimmed.length > 0 && date.length > 0 && !dateTaken

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!canSubmit) return
    onSubmit({ content: trimmed, date, priority })
  }

  if (!requirement) return null

  return (
    <Modal open={open} onClose={onClose} title={t('todo.modal.title')} width="max-w-md">
      <form onSubmit={submit} className="space-y-4">
        {/* 关联需求 */}
        <div>
          <label className="mb-1.5 block text-xs font-medium" style={{ color: 'var(--wb-ink-2)' }}>
            {t('todo.modal.linkedReq')}
          </label>
          <div
            className="truncate rounded-lg px-3 py-2 text-sm"
            style={{ background: 'var(--wb-surface-2)', color: 'var(--wb-ink)' }}
            title={requirement.name}
          >
            🔗 {requirement.name}
          </div>
        </div>

        {/* 已有关联待办提示 */}
        {existing.length > 0 && (
          <div className="wb-hint-box">
            <span aria-hidden="true">ⓘ</span>
            <span>
              {t('todo.modal.existing', { n: existing.length })}
              {existing.map((todo, i) => (
                <span key={todo.id}>
                  {i > 0 && ' · '}
                  <span className="tabular-nums">{fmtDateShort(todo.date)}</span>
                  {todo.done && t('todo.modal.doneTag')}
                </span>
              ))}
            </span>
          </div>
        )}

        {/* 待办内容 */}
        <div>
          <label
            htmlFor="add-todo-content"
            className="mb-1.5 block text-xs font-medium"
            style={{ color: 'var(--wb-ink-2)' }}
          >
            {t('todo.modal.content')}
          </label>
          <input
            id="add-todo-content"
            className="wb-input"
            value={content}
            autoFocus
            placeholder={t('todo.modal.contentPlaceholder')}
            onChange={(e) => setContent(e.target.value)}
          />
        </div>

        {/* 日期：统一日期 chip + 月历弹层（替代原生 date input，暗色主题不再白底脱节） */}
        <div>
          <label className="mb-1.5 block text-xs font-medium" style={{ color: 'var(--wb-ink-2)' }}>
            {t('todo.modal.date')}
          </label>
          <div ref={dateWrapRef} style={{ position: 'relative' }}>
            <button
              type="button"
              className="wb-add-chip active"
              style={{ width: '100%', justifyContent: 'flex-start' }}
              aria-invalid={dateTaken || undefined}
              onClick={() => {
                setCalMonth(startOfMonth(new Date(date + 'T00:00:00')))
                setCalOpen((v) => !v)
              }}
            >
              📅 {dateChipLabel} <span className="ic">▾</span>
            </button>
            {calOpen && (
              <div className="wb-cal-pop">
                <CalendarGrid
                  month={calMonth}
                  onMonthChange={setCalMonth}
                  selected={date}
                  dots={existingDays}
                  onPick={(d) => {
                    setDate(d)
                    setCalOpen(false)
                  }}
                />
              </div>
            )}
          </div>
          <div className="mt-2 flex gap-1.5">
            {quick.map((q) => (
              <button
                key={q.labelKey}
                type="button"
                className={`wb-prio-btn ${date === q.date ? 'active' : ''}`}
                onClick={() => setDate(q.date)}
              >
                {t(q.labelKey)}
              </button>
            ))}
          </div>
          {dateTaken && (
            <p className="mt-2 text-xs" style={{ color: 'var(--wb-danger)' }} role="alert">
              {t('todo.modal.dateTaken')}
            </p>
          )}
        </div>

        {/* 优先级 */}
        <div>
          <label className="mb-1.5 block text-xs font-medium" style={{ color: 'var(--wb-ink-2)' }}>
            {t('todo.modal.priority')}
          </label>
          <div className="wb-prio-group" role="radiogroup" aria-label={t('todo.modal.priority')}>
            {PRIORITIES.map((p) => (
              <button
                key={p}
                type="button"
                role="radio"
                aria-checked={priority === p}
                className={`wb-prio-btn ${priority === p ? 'active' : ''}`}
                onClick={() => setPriority(p)}
              >
                <span className={`dot ${PRIORITY_META[p].dot}`} />
                {PRIORITY_META[p].label}
              </button>
            ))}
          </div>
        </div>

        {/* 操作 */}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className="wb-btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="submit" className="wb-btn-primary" disabled={!canSubmit}>
            {t('todo.modal.add')}
          </button>
        </div>
      </form>
    </Modal>
  )
}

/** 加号图标（日历 + 加号：区别于「新建需求」的纯加号） */
function CalendarPlusIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 13V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h8" />
      <path d="M16 2v4M8 2v4M3 10h18" />
      <path d="M18 15v6M15 18h6" />
    </svg>
  )
}

/**
 * 「+ 待办」图标按钮（表格操作列 / 移动端卡片 / 看板卡片共用）
 * count > 0 时右上角显示角标 = 该需求已有的关联待办条数。
 */
export function AddTodoIconButton({
  count,
  onClick,
  className = 'wb-icon-sm ok',
}: {
  count: number
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void
  className?: string
}) {
  const { t } = useI18n()
  const label = count > 0 ? t('todo.modal.addWithCount', { n: count }) : t('todo.modal.addHint')
  return (
    <button
      type="button"
      onClick={onClick}
      className={className}
      title={label}
      aria-label={label}
    >
      <CalendarPlusIcon />
      {count > 0 && <span className="wb-icon-badge">{count > 9 ? '9+' : count}</span>}
    </button>
  )
}
