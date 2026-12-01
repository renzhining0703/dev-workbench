import { useMemo } from 'react'
import { addDays, eachDayOfInterval, endOfMonth, format, isSameDay, isSameMonth, startOfMonth, startOfWeek } from 'date-fns'
import { toDateStr } from '../lib/utils'

const WEEK_LABELS = ['一', '二', '三', '四', '五', '六', '日']

interface CalendarGridProps {
  /** 当前展示月份（任意当月日期） */
  month: Date
  onMonthChange: (m: Date) => void
  /** 选中日期 yyyy-MM-dd */
  selected: string
  /** 有完成记录的日期集合（显示绿点） */
  dots?: Set<string>
  onPick: (date: string) => void
}

/** 统一月历格子（弹层内容）：月头 + 7 列日历，三入口共用（待办页弹层 / 添加行 / 需求弹框） */
export function CalendarGrid({ month, onMonthChange, selected, dots, onPick }: CalendarGridProps) {
  const days = useMemo(() => {
    const start = startOfWeek(startOfMonth(month), { weekStartsOn: 1 })
    const end = endOfMonth(month)
    const lastWeekStart = startOfWeek(end, { weekStartsOn: 1 })
    return eachDayOfInterval({ start, end: addDays(lastWeekStart, 6) })
  }, [month])

  return (
    <>
      <div className="wb-cal-head">
        <button type="button" onClick={() => onMonthChange(new Date(month.getFullYear(), month.getMonth() - 1, 1))} aria-label="上个月">◀</button>
        <b>{format(month, 'yyyy年M月')}</b>
        <button type="button" onClick={() => onMonthChange(new Date(month.getFullYear(), month.getMonth() + 1, 1))} aria-label="下个月">▶</button>
      </div>
      <div className="wb-cal-grid">
        {WEEK_LABELS.map((w) => (
          <span key={w} className="wk">{w}</span>
        ))}
        {days.map((d) => {
          const inMonth = isSameMonth(d, month)
          const dayStr = toDateStr(d)
          const isSel = dayStr === selected
          const isToday = isSameDay(d, new Date())
          const isRest = d.getDay() === 0 || d.getDay() === 6
          const hasDot = dots?.has(dayStr) ?? false
          return (
            <button
              key={dayStr}
              type="button"
              className={`wb-cal-day ${isSel ? 'sel' : ''} ${isToday ? 'today' : ''} ${inMonth ? '' : 'out'} ${isRest ? 'rest' : ''}`}
              onClick={() => onPick(dayStr)}
            >
              {format(d, 'd')}
              {hasDot && <span className="fdot" />}
            </button>
          )
        })}
      </div>
    </>
  )
}
