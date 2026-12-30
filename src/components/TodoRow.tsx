import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { format, parseISO } from 'date-fns'
import type { Requirement, TodoItem, TodoPriority } from '../types'
import { statusMeta } from '../types'
import { nextPriority, priorityOf, linkableRequirements } from '../lib/todos'
import { setAiFocusTodo } from '../lib/aiFocus'
import { useI18n, prioKey } from '../i18n'

/** 完成时间展示：HH:mm（旧数据缺 completedAt 时不显示） */
export function fmtCompletedAt(iso: string | undefined): string {
  if (!iso) return ''
  try {
    return format(parseISO(iso), 'HH:mm')
  } catch {
    return ''
  }
}

interface TodoRowProps {
  todo: TodoItem
  onToggle: (id: string) => void
  onUpdate: (id: string, patch: Partial<Pick<TodoItem, 'content' | 'date' | 'done' | 'priority' | 'requirementId'>>) => void
  onRemove: (id: string) => void
  /** 置灰内容（昨日遗留等次要场景） */
  muted?: boolean
  /** 关联需求名称（有值且 todo.requirementId 存在时展示 chip，可点击跳转） */
  reqName?: string
  /** 点击关联需求 chip → 跳回需求抽屉 */
  onOpenRequirement?: (reqId: string) => void
  /** 需求列表（关联需求选择器数据源；不传则不显示关联入口） */
  requirements?: Requirement[]
  /** 删除退出态：原地收起 + 淡出，260ms 后由父组件卸载 */
  exiting?: boolean
}

/**
 * 待办行：勾选 / 行内编辑（双击或铅笔）/ 优先级三态循环 / 关联需求 chip 与选择器 / 删除 / 完成时间。
 * 今日概览与待办 Tab 共用。完成态 = 不划线 + 整行置灰 + 编辑类操作收起（铅笔/改关联/优先级隐藏、关联 chip 锁定、双击禁用），
 * 勾选框与删除保留（唯一反悔入口 / 列表管理）；删除 PC hover 浮现、移动端常显。
 */
export function TodoRow({
  todo,
  onToggle,
  onUpdate,
  onRemove,
  muted,
  reqName,
  requirements,
  exiting = false,
}: TodoRowProps) {
  const { t } = useI18n()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(todo.content)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [reqQuery, setReqQuery] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus()
      inputRef.current?.select()
    }
  }, [editing])

  const startEdit = () => {
    setDraft(todo.content)
    setEditing(true)
  }

  const commit = () => {
    const content = draft.trim()
    if (content && content !== todo.content) {
      onUpdate(todo.id, { content })
    }
    setEditing(false)
  }

  const cancel = () => {
    setDraft(todo.content)
    setEditing(false)
  }

  const setReq = (reqId: string | undefined) => {
    onUpdate(todo.id, { requirementId: reqId })
    setPickerOpen(false)
  }

  // 选择器候选：只保留推进中的需求（过滤已上线/已完成/已归档/待开发/未开始）
  const candidates = useMemo(() => {
    const base = linkableRequirements(requirements ?? [])
    const q = reqQuery.trim().toLowerCase()
    if (!q) return base
    return base.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        (r.projects ?? []).some((p) => p.project.toLowerCase().includes(q)),
    )
  }, [requirements, reqQuery])

  const doneTime = fmtCompletedAt(todo.completedAt)
  const prio = priorityOf(todo)
  // NOVA 语义色：高=危险红 / 普通=琥珀 / 低=弱化灰
  const prioChipStyle: Record<TodoPriority, CSSProperties> = {
    high: { background: 'var(--wb-danger-soft)', color: 'var(--wb-danger)' },
    normal: { background: 'var(--wb-surface-2)', color: 'var(--wb-ink-2)' },
    low: { background: 'transparent', color: 'var(--wb-ink-3)' },
  }

  return (
    <li className={`wb-todo-row ${todo.done ? 'done' : ''}${exiting ? ' wb-row-exit' : ''}`}>
      <button
        onClick={() => onToggle(todo.id)}
        className="wb-check"
        aria-label={todo.done ? t('todo.row.markUndone') : t('todo.row.markDone')}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
          <path d="M20 6 9 17l-5-5" pathLength={1} />
        </svg>
      </button>

      {editing ? (
        <input
          ref={inputRef}
          className="wb-input wb-todo-edit"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit()
            if (e.key === 'Escape') cancel()
          }}
          onBlur={commit}
          aria-label={t('todo.row.editContent')}
        />
      ) : (
        <>
          {/* 优先级圆点（设计稿风格） */}
          <span className={`pri ${prio === 'high' ? 'pri-high' : prio === 'normal' ? 'pri-normal' : 'pri-low'}`} />
          <div className="wb-todo-main">
            <span
              className="content"
              style={muted ? { color: 'var(--wb-ink-3)' } : undefined}
              onClick={() => setAiFocusTodo(todo)}
              onDoubleClick={() => {
                // 完成行禁编辑（铅笔已隐藏，双击是唯一隐藏入口，一并堵上）
                if (!todo.done) startEdit()
              }}
              title={`${todo.content}${todo.done ? t('todo.row.carryHint') : t('todo.row.carryEditHint')}`}
            >
              {todo.content}
              {todo.done && doneTime && (
                <span style={{ fontSize: 11, color: 'var(--wb-ink-3)', marginLeft: 8 }}>
                  {t('todo.row.doneAt', { time: doneTime })}
                </span>
              )}
            </span>

            {/* 来源标签：机器人写入的待办（无 source 的旧数据视为手写，不显示） */}
            {todo.source === 'bot' && (
              <span className="src-chip" title={t('todo.row.botHint')}>
                🤖 {t('todo.row.bot')}
              </span>
            )}

            {/* 关联需求 chip：未完成可点击更换/清除；完成态纯展示锁定（统计口径仍有效，交互关闭） */}
            {reqName && todo.requirementId ? (
              todo.done ? (
                <span className="req-chip" title={t('todo.row.reqLockedHint')}>
                  🔗 {reqName}
                </span>
              ) : (
                <button
                  onClick={() => {
                    setReqQuery('')
                    setPickerOpen(true)
                  }}
                  className="req-chip"
                  title={t('todo.row.changeReq', { name: reqName })}
                >
                  🔗 {reqName}
                </button>
              )
            ) : !todo.done && requirements && requirements.length > 0 ? (
              <button
                onClick={() => {
                  setReqQuery('')
                  setPickerOpen(true)
                }}
                className="req-chip req-chip-empty"
                title={t('todo.row.linkReq')}
              >
                🔗 {t('todo.row.linkReqShort')}
              </button>
            ) : null}
          </div>
        </>
      )}

      {/* 优先级三态循环：高 / 普通 / 低，点击切换（完成态隐藏——改优先级无意义） */}
      {!editing && !todo.done && (
        <button
          onClick={() => onUpdate(todo.id, { priority: nextPriority(prio) })}
          className="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold transition"
          style={prioChipStyle[prio]}
          aria-label={t('todo.row.prioAria', { label: t(prioKey(prio)) })}
          title={t('todo.row.prioAria', { label: t(prioKey(prio)) })}
        >
          {prio === 'normal' ? '·' : t(prioKey(prio))}
        </button>
      )}

      {!editing && (
        <div className="flex shrink-0 items-center gap-0.5">
          {/* 改关联：已关联时操作区显示链接图标（未关联走虚位 chip）；完成态隐藏 */}
          {!todo.done && requirements && requirements.length > 0 && todo.requirementId && (
            <button
              onClick={() => {
                setReqQuery('')
                setPickerOpen(true)
              }}
              className="rounded p-1 transition hover:text-blue-500"
              style={{ color: 'var(--wb-ink-3)' }}
              aria-label={t('todo.row.editReq')}
              title={t('todo.row.editReq')}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
              </svg>
            </button>
          )}
          {/* 编辑铅笔：完成态隐藏（勾选框是唯一反悔入口） */}
          {!todo.done && (
            <button
              onClick={startEdit}
              className="rounded p-1 transition hover:text-blue-500"
              style={{ color: 'var(--wb-ink-3)' }}
              aria-label={t('todo.row.edit')}
              title={t('todo.row.edit')}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
              </svg>
            </button>
          )}
          {/* 删除保留：列表管理不是内容编辑；PC hover 浮现（.del 规则），移动端常显 */}
          <button
            onClick={() => onRemove(todo.id)}
            className="del rounded p-1 transition"
            aria-label={t('todo.row.delete')}
            title={t('todo.row.delete')}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
      )}

      {/* 关联需求选择器：Portal 挂 body（防祖先 transform/backdrop-filter 劫持 fixed 定位） */}
      {pickerOpen &&
        createPortal(
          <div className="wb-req-picker-mask" onClick={() => setPickerOpen(false)}>
            <div className="wb-req-picker" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={t('todo.row.pickerTitle')}>
              <div className="wb-req-picker-head">
                <b>{t('todo.row.pickerTitle')}</b>
                <button onClick={() => setPickerOpen(false)} aria-label={t('common.close')}>✕</button>
              </div>
              <input
                className="wb-input"
                placeholder={t('todo.row.pickerSearch')}
                value={reqQuery}
                onChange={(e) => setReqQuery(e.target.value)}
                autoFocus
              />
              <div className="wb-req-picker-list">
                {candidates.length === 0 ? (
                  <p className="wb-req-picker-empty">
                    {reqQuery ? t('todo.row.pickerEmpty') : t('todo.row.pickerEmptyAll')}
                  </p>
                ) : (
                  candidates.map((r) => (
                    <button
                      key={r.id}
                      className={`wb-req-picker-item ${r.id === todo.requirementId ? 'active' : ''}`}
                      onClick={() => setReq(r.id)}
                    >
                      <span className="name">{r.name}</span>
                      <span className="meta">
                        {(r.projects ?? []).map((p) => p.project).join(' / ')}
                        <span className="st">{statusMeta(r.status).label}</span>
                      </span>
                    </button>
                  ))
                )}
              </div>
              {todo.requirementId && (
                <button className="wb-req-picker-clear" onClick={() => setReq(undefined)}>
                  {t('todo.row.clearLink')}
                </button>
              )}
            </div>
          </div>,
          document.body,
        )}
    </li>
  )
}
