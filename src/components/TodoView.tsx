import { Fragment, useMemo, useRef, useState, useEffect } from 'react'
import {
  addDays,
  format,
  parseISO,
  startOfMonth,
  startOfWeek,
  subDays,
  eachDayOfInterval,
} from 'date-fns'
import type { Requirement, TodoItem } from '../types'
import { toDateStr } from '../lib/utils'
import { useI18n } from '../i18n'
import { sortTodos } from '../lib/todos'
import { TodoRow } from './TodoRow'
import { TodoHeatmap } from './TodoHeatmap'
import { TodoAddBar } from './TodoAddBar'
import { CalendarGrid } from './CalendarGrid'


interface TodoViewProps {
  todos: TodoItem[]
  requirements: Requirement[]
  onAddTodo: (content: string, date: string) => void
  onToggleTodo: (id: string) => void
  onUpdateTodo: (id: string, patch: Partial<Pick<TodoItem, 'content' | 'date' | 'done' | 'priority' | 'requirementId'>>) => void
  onRemoveTodo: (id: string) => void
  /** 点击关联需求 chip → 跳回需求抽屉 */
  onOpenRequirement?: (reqId: string) => void
  /** 外部指定要跳转的日期（如命令面板搜索待办），消费后回调清空 */
  externalDate?: string
  onExternalDateConsumed?: () => void
}

/** 每天完成数（completedAt 缺失的旧数据回退用待办目标日期） */
function buildDoneByDay(todos: TodoItem[]): Map<string, number> {
  const m = new Map<string, number>()
  for (const t of todos) {
    if (!t.done) continue
    let day: string
    try {
      day = t.completedAt ? format(parseISO(t.completedAt), 'yyyy-MM-dd') : t.date
    } catch {
      day = t.date
    }
    m.set(day, (m.get(day) ?? 0) + 1)
  }
  return m
}

/** 简报：本周完成 / 本月完成 / 连续打卡（今天没完成则从昨天起算） */
function buildStats(doneByDay: Map<string, number>) {
  const now = new Date()
  const today = toDateStr(now)

  const weekStart = startOfWeek(now, { weekStartsOn: 1 })
  const weekDone = eachDayOfInterval({ start: weekStart, end: now })
    .reduce((sum, d) => sum + (doneByDay.get(toDateStr(d)) ?? 0), 0)

  const monthPrefix = format(now, 'yyyy-MM')
  let monthDone = 0
  for (const [day, n] of doneByDay) {
    if (day.startsWith(monthPrefix)) monthDone += n
  }

  let streak = 0
  let cursor = now
  if ((doneByDay.get(today) ?? 0) === 0) cursor = subDays(now, 1)
  while ((doneByDay.get(toDateStr(cursor)) ?? 0) > 0) {
    streak++
    cursor = subDays(cursor, 1)
  }

  return { weekDone, monthDone, streak }
}

export function TodoView({
  todos,
  requirements,
  onAddTodo,
  onToggleTodo,
  onUpdateTodo,
  onRemoveTodo,
  onOpenRequirement,
  externalDate,
  onExternalDateConsumed,
}: TodoViewProps) {
  const { t, fmt, weekdays } = useI18n()
  const today = toDateStr(new Date())
  const [selected, setSelected] = useState(today)
  const [calOpen, setCalOpen] = useState(false)
  const [calMonth, setCalMonth] = useState(() => startOfMonth(new Date()))
  const calRef = useRef<HTMLDivElement>(null)
  // 退出中的行快照：删除后继续渲染 260ms，等 CSS 收起动画播完再卸载
  const [ghosts, setGhosts] = useState<{ key: number; todo: TodoItem; index: number }[]>([])
  const timers = useRef<number[]>([])

  useEffect(() => () => timers.current.forEach(clearTimeout), [])

  // 切换日期：清空退出中的行，避免跨日期残留
  useEffect(() => {
    setGhosts([])
  }, [selected])

  // 外部跳转日期（命令面板搜索待办）：选中该日期后回调清空，避免重复触发
  useEffect(() => {
    if (!externalDate) return
    setSelected(externalDate)
    setCalOpen(false)
    onExternalDateConsumed?.()
  }, [externalDate, onExternalDateConsumed])

  const selectedDate = parseISO(selected)
  const dayTodos = useMemo(
    () => sortTodos(todos.filter((t) => t.date === selected)),
    [todos, selected],
  )
  const doneCount = dayTodos.filter((t) => t.done).length

  const doneByDay = useMemo(() => buildDoneByDay(todos), [todos])
  const stats = useMemo(() => buildStats(doneByDay), [doneByDay])
  const dotDays = useMemo(() => new Set(doneByDay.keys()), [doneByDay])

  // 点击日历外部关闭
  useEffect(() => {
    if (!calOpen) return
    const onDown = (e: MouseEvent) => {
      if (calRef.current && !calRef.current.contains(e.target as Node)) setCalOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [calOpen])

  const removeWithGhost = (todo: TodoItem, index: number) => {
    const key = Date.now() + Math.random()
    setGhosts((g) => [...g, { key, todo, index }])
    const t = window.setTimeout(() => setGhosts((g) => g.filter((x) => x.key !== key)), 260)
    timers.current.push(t)
    onRemoveTodo(todo.id)
  }

  const goDay = (offset: number) => {
    setSelected(toDateStr(addDays(selectedDate, offset)))
    setCalOpen(false)
  }

  const dateLabel = (() => {
    const weekday = weekdays[selectedDate.getDay()]
    const day = fmt(selectedDate, 'monthDay')
    if (selected === today) return t('todo.date.today', { date: day })
    if (selected === toDateStr(addDays(new Date(), 1))) return t('todo.date.tomorrow', { date: day })
    if (selected === toDateStr(subDays(new Date(), 1))) return t('todo.date.yesterday', { date: day })
    return t('todo.date.full', { date: fmt(selectedDate, 'longDate'), weekday })
  })()

  return (
    <div className="space-y-[18px]">
      {/* 页头 */}
      <div className="wb-page-head">
        <div>
          <div className="wb-eyebrow">Todos</div>
          <h1 className="wb-page-title">{t('todo.page.titleHead')} <em>{t('todo.page.titleEm')}</em></h1>
          <p className="wb-page-sub">{t('todo.page.sub')}</p>
        </div>
      </div>

      {/* 简报 */}
      <div className="wb-todo-stats">
        <div className="wb-card wb-stat-mini">
          <div className="num num-brand">{stats.weekDone}</div>
          <div className="lbl">{t('todo.stat.weekDone')}</div>
          <div className="cap">{t('todo.stat.weekCap')}</div>
        </div>
        <div className="wb-card wb-stat-mini">
          <div className="num num-accent">{stats.streak}</div>
          <div className="lbl">{t('todo.stat.streak')}</div>
          <div className="cap">{t('todo.stat.streakCap')}</div>
        </div>
        <div className="wb-card wb-stat-mini">
          <div className="num num-ink">{stats.monthDone}</div>
          <div className="lbl">{t('todo.stat.monthDone')}</div>
          <div className="cap">{t('todo.stat.monthCap', { month: fmt(new Date(), 'month') })}</div>
        </div>
      </div>

      {/* 月历热力图：按天查看完成量，颜色越深完成越多 */}
      <TodoHeatmap
        todos={todos}
        selected={selected}
        onSelectDate={(d) => {
          setSelected(d)
          setCalOpen(false)
        }}
      />

      {/* 日期导航 + 待办列表 */}
      <div className="wb-card" style={{ padding: 18 }}>
        <div className="wb-datebar" ref={calRef}>
          <button
            className="wb-day-nav"
            onClick={() => goDay(-1)}
            aria-label={t('todo.nav.prev')}
          >
            ◀
          </button>
          <div style={{ position: 'relative' }}>
            <button
              className="wb-date-label"
              onClick={() => {
                setCalOpen((v) => !v)
                setCalMonth(startOfMonth(selectedDate))
              }}
            >
              {dateLabel}
              <span className="cal">📅</span>
            </button>

            {/* 日历弹层（公共月历格子） */}
            {calOpen && (
              <div className="wb-cal-pop">
                <CalendarGrid
                  month={calMonth}
                  onMonthChange={setCalMonth}
                  selected={selected}
                  dots={dotDays}
                  onPick={(date) => {
                    setSelected(date)
                    setCalOpen(false)
                  }}
                />
              </div>
            )}
          </div>
          <button
            className="wb-day-nav"
            onClick={() => goDay(1)}
            aria-label={t('todo.nav.next')}
          >
            ▶
          </button>
          {selected !== today && (
            <button
              className="wb-btn-ghost"
              style={{ padding: '5px 10px', fontSize: 12 }}
              onClick={() => {
                setSelected(today)
                setCalOpen(false)
              }}
            >
              {t('todo.nav.today')}
            </button>
          )}
          <span className="wb-date-progress">
            {t('todo.progress', { done: doneCount, total: dayTodos.length })}
          </span>
        </div>

        {/* 统一添加行：chip = 提交目标（默认跟随选中日，可在 chip 弹层改目标，列表不跟着跳） */}
        <TodoAddBar defaultDate={selected} syncDate={selected} dots={dotDays} onSubmit={(content, date) => onAddTodo(content, date)} />

        {/* 删最后一行时列表变空：等退出中的行播完再显示空态 */}
        {dayTodos.length === 0 && ghosts.length === 0 ? (
          <p className="wb-todo-empty">
            {selected === today ? t('todo.empty.today') : t('todo.empty.day')}
          </p>
        ) : (
          <ul className="wb-todo-list">
            {Array.from({ length: dayTodos.length + 1 }, (_, i) => (
              <Fragment key={i}>
                {ghosts
                  .filter((g) => Math.min(g.index, dayTodos.length) === i)
                  .map((g) => (
                    <TodoRow
                      key={`x-${g.key}`}
                      exiting
                      todo={g.todo}
                      onToggle={() => {}}
                      onUpdate={() => {}}
                      onRemove={() => {}}
                      reqName={g.todo.requirementId ? requirements.find((r) => r.id === g.todo.requirementId)?.name : undefined}
                      onOpenRequirement={onOpenRequirement}
                      requirements={requirements}
                    />
                  ))}
                {dayTodos[i] && (
                  <TodoRow
                    key={dayTodos[i].id}
                    todo={dayTodos[i]}
                    onToggle={onToggleTodo}
                    onUpdate={onUpdateTodo}
                    onRemove={() => removeWithGhost(dayTodos[i], i)}
                    reqName={dayTodos[i].requirementId ? requirements.find((r) => r.id === dayTodos[i].requirementId)?.name : undefined}
                    onOpenRequirement={onOpenRequirement}
                    requirements={requirements}
                  />
                )}
              </Fragment>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
