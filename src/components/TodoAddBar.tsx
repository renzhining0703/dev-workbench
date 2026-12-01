import { useEffect, useRef, useState } from 'react'
import { format, startOfMonth } from 'date-fns'
import { toDateStr } from '../lib/utils'
import { CalendarGrid } from './CalendarGrid'

const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

interface TodoAddBarProps {
  /** 初始提交目标日期 yyyy-MM-dd（首页 = 今天，待办页 = 选中日） */
  defaultDate: string
  /** 外部日期变化时同步提交目标（待办页切换日期导航时 chip 跟随） */
  syncDate?: string
  /** 有完成记录的日期集合（弹层绿点） */
  dots?: Set<string>
  onSubmit: (content: string, date: string) => void
}

/** 统一添加待办行：输入框 + 日期 chip + 添加按钮，chip 点击展开月历弹层选提交目标（三入口共用控件） */
export function TodoAddBar({ defaultDate, syncDate, dots, onSubmit }: TodoAddBarProps) {
  const [input, setInput] = useState('')
  const [targetDate, setTargetDate] = useState(defaultDate)
  const [calOpen, setCalOpen] = useState(false)
  const [calMonth, setCalMonth] = useState(() => startOfMonth(new Date()))
  const [hint, setHint] = useState('')
  const wrapRef = useRef<HTMLDivElement>(null)
  const hintTimer = useRef<number>(0)

  // 待办页切换日期导航时，chip 跟随选中日（用户在 chip 上手动改过目标也不冲突：那不改 selected）
  useEffect(() => {
    if (syncDate) setTargetDate(syncDate)
  }, [syncDate])

  // 点击弹层外部关闭
  useEffect(() => {
    if (!calOpen) return
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setCalOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [calOpen])

  useEffect(() => () => window.clearTimeout(hintTimer.current), [])

  const today = toDateStr(new Date())
  const d = new Date(targetDate + 'T00:00:00')
  const chipLabel = targetDate === today ? '今天' : `${format(d, 'M月d日')} · ${WEEKDAY_LABELS[d.getDay()]}`
  const placeholder = `添加到 ${chipLabel.split(' · ')[0]} 的待办，回车确认…`

  const submit = () => {
    const content = input.trim()
    if (!content) return
    onSubmit(content, targetDate)
    setInput('')
    // 提交到非今天时轻提示，避免条目「消失」感（首页进后续待办区 / 待办页列表不动）
    if (targetDate !== today) {
      setHint(`✓ 已添加到 ${format(d, 'M月d日')}`)
      window.clearTimeout(hintTimer.current)
      hintTimer.current = window.setTimeout(() => setHint(''), 3000)
    }
  }

  const openCal = () => {
    setCalMonth(startOfMonth(new Date(targetDate + 'T00:00:00')))
    setCalOpen((v) => !v)
  }

  return (
    <div ref={wrapRef} style={{ position: 'relative' }}>
      <div className="wb-add-row">
        <div className="wb-add-inp">
          <svg className="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M12 5v14M5 12h14" />
          </svg>
          <input
            placeholder={placeholder}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
          />
        </div>
        <button
          type="button"
          className="wb-add-chip active"
          onClick={openCal}
          title="选择提交目标日期"
        >
          {chipLabel} <span className="ic">▾</span>
        </button>
        <button type="button" className="wb-btn-soft" onClick={submit}>添加</button>
      </div>
      {hint && <p className="wb-add-hint">{hint}</p>}
      {calOpen && (
        <div className="wb-cal-pop" style={{ left: 0, right: 'auto' }}>
          <CalendarGrid
            month={calMonth}
            onMonthChange={setCalMonth}
            selected={targetDate}
            dots={dots}
            onPick={(date) => {
              setTargetDate(date)
              setCalOpen(false)
            }}
          />
        </div>
      )}
    </div>
  )
}
