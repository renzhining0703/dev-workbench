import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import {
  addDays,
  endOfMonth,
  eachDayOfInterval,
  format,
  isSameDay,
  isSameMonth,
  parseISO,
  startOfWeek,
} from 'date-fns'
import type { Requirement, TodoItem } from '../types'
import {
  buildMonthTimesheet,
  loadOverrides,
  loadAutoDerives,
  saveAutoDerive,
  autoDeriveOn,
  monthDayList,
  saveOverrides,
  scaleManualEntries,
  splitHours,
  toHoursGrid,
  toInfoTsv,
  resolveRowTimesheetCode,
  UNLINKED_LABEL,
  REST_LABEL,
  findRowRequirement,
  toCsv,
  isDayFilled,
  listRestDays,
  dayTypeOf,
  type ManualEntry,
  type TimesheetOverrides,
  type TimesheetRow,
} from '../lib/timesheet'
import { fetchReminderEnabled, setReminderEnabled, reportTimesheetStatus } from '../lib/timesheetRemind'
import { useAuth } from '../store/AuthContext'
import { useI18n } from '../i18n'
import { useStore } from '../store/StoreContext'
import { linkableRequirements } from '../lib/todos'
import { WbSelect, type WbSelectOption } from './WbSelect'
import { codeSelectOptions } from '../lib/timesheetCodes'
import { CodeManagerModal } from './CodeManagerModal'
import { Segmented } from './Segmented'

const SOURCE_META: Record<string, { labelKey: 'src.todo' | 'src.range' | 'src.manual' | 'src.rest' | 'src.overtime'; color: string }> = {
  todo: { labelKey: 'src.todo', color: 'var(--wb-success)' },
  range: { labelKey: 'src.range', color: 'var(--wb-purple)' },
  manual: { labelKey: 'src.manual', color: 'var(--wb-warn)' },
  rest: { labelKey: 'src.rest', color: 'var(--wb-ink-3)' },
  overtime: { labelKey: 'src.overtime', color: 'var(--wb-brand-500)' },
}

/** 当日工时 → 热力档位 class（与月历/待办热力图同色阶，阈值可在前端调） */
function heatCls(h: number): string {
  if (h <= 0) return ''
  if (h <= 1) return 'heat-1'
  if (h <= 3) return 'heat-2'
  if (h <= 5) return 'heat-3'
  if (h < 8) return 'heat-4'
  return 'heat-5'
}

interface TimesheetViewProps {
  todos: TodoItem[]
  requirements: Requirement[]
}

/** 月度工时月报 Tab：月历总览 + 汇总表 + 手动微调（仅本地）+ 导出 */
export function TimesheetView({ todos, requirements }: TimesheetViewProps) {
  const { session, notify } = useAuth()
  const { updateRequirement, userCodes } = useStore()
  const { t, fmt, labels, weekdays } = useI18n()
  const token = session?.token ?? null
  const now = new Date()
  const [cursor, setCursor] = useState({ year: now.getFullYear(), month: now.getMonth() + 1 })
  const [selected, setSelected] = useState(() => format(now, 'yyyy-MM-dd'))
  const [copied, setCopied] = useState(false)
  const [copiedFull, setCopiedFull] = useState(false)
  const [copiedRow, setCopiedRow] = useState<string | null>(null)
  const [codeMgrOpen, setCodeMgrOpen] = useState(false)
  const [calAnim, setCalAnim] = useState(false)
  // 每日提醒开关（存服务端，按账号；null = 尚未拿到）
  const [remindEnabled, setRemindEnabled] = useState<boolean | null>(null)
  const monthKey = `${cursor.year}-${String(cursor.month).padStart(2, '0')}`
  const [overrides, setOverrides] = useState<TimesheetOverrides>(() => loadOverrides(monthKey))
  // 自动推导按月隔离：历史月保持推导，当月起可手动（缺省开）
  const [autoDerives, setAutoDerives] = useState<Record<string, boolean>>(() => loadAutoDerives())
  const autoDerive = autoDeriveOn(autoDerives, monthKey)

  // 切月时重载该月的本地微调数据
  useEffect(() => {
    setOverrides(loadOverrides(monthKey))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monthKey])

  const sheet = useMemo(
    () => buildMonthTimesheet(todos, requirements, cursor.year, cursor.month, overrides, undefined, autoDerive),
    [todos, requirements, cursor, overrides, autoDerive],
  )

  // 全月每一天（含周末节假日空列），纯工时区粘贴时与工时表日期列一一对齐
  const allMonthDates = useMemo(() => monthDayList(cursor.year, cursor.month).map((d) => d.date), [cursor])
  // 汇总表/CSV 日期列：全月每一天，与复制网格、产研工时表日期区完全对齐（此前只显示有数据的工作日，11/1 周日被滤掉）
  const exportCols = allMonthDates
  const workdayCount = sheet.days.filter((d) => d.dayType === 'workday' || d.dayType === 'makeup').length
  const missedCount = sheet.emptyWorkdays.length

  // ---- 每日提醒：今天是否已录工时（不看当前浏览的月份，单独取今天的底稿）----
  const todayStr = format(now, 'yyyy-MM-dd')
  const todayMonthKey = todayStr.slice(0, 7)
  const viewingThisMonth = monthKey === todayMonthKey
  const todayDay = useMemo(() => {
    const ty = now.getFullYear()
    const tm = now.getMonth() + 1
    const s = viewingThisMonth
      ? sheet
      : buildMonthTimesheet(
          todos,
          requirements,
          ty,
          tm,
          loadOverrides(todayMonthKey),
          undefined,
          autoDeriveOn(autoDerives, todayMonthKey),
        )
    return s.days.find((d) => d.date === todayStr)
    // 非本月分支直接读 localStorage；本月分支随 sheet 变化
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheet, viewingThisMonth, todos, requirements, autoDerives])
  const todayVacationFull = !!(viewingThisMonth ? overrides.vacation : loadOverrides(todayMonthKey).vacation)[todayStr]
  const todayFilled = isDayFilled(todayDay, todayVacationFull)
  const todayIsWorkday = dayTypeOf(todayStr) === 'workday' || dayTypeOf(todayStr) === 'makeup'

  /** 拉取服务端的提醒开关（登录后） */
  useEffect(() => {
    if (!token) return
    let alive = true
    fetchReminderEnabled(token).then((on) => {
      if (alive) setRemindEnabled(on)
    })
    return () => {
      alive = false
    }
  }, [token])

  /** 上报今天的工时状态：挂载时 + 「已录 / 工作日」任一变化时（布尔值不变不会重复请求） */
  useEffect(() => {
    if (!token) return
    reportTimesheetStatus(token, {
      date: todayStr,
      filled: todayFilled,
      isWorkday: todayIsWorkday,
      restDays: listRestDays(todayStr, 45),
    })
  }, [token, todayStr, todayFilled, todayIsWorkday])

  /** 切换每日提醒（关 = 不再收到台小二 17:30 私聊提醒） */
  const toggleRemind = async () => {
    if (!token || remindEnabled === null) return
    const next = !remindEnabled
    setRemindEnabled(next)
    const ok = await setReminderEnabled(token, next)
    if (!ok) {
      setRemindEnabled((v) => (v === next ? !next : v))
      notify({ tone: 'error', text: t('ts.remind.saveFailed') })
    }
  }

  /** 更新微调并落盘（仅 localStorage） */
  const updateOverrides = (next: TimesheetOverrides) => {
    setOverrides(next)
    saveOverrides(monthKey, next)
  }

  /**
   * 休假三态：none 不休假 / half 半天（工作额度 4h + 休假 4h）/ full 全天（8h 休假）。
   * 手动条目随之改写：进半休按比例压到 4h（存快照），退出半休用快照精确还原。
   */
  const setVacation = (date: string, mode: 'none' | 'half' | 'full') => {
    const vacation = { ...overrides.vacation }
    const vacationHalf = { ...overrides.vacationHalf }
    const wasHalf = !!vacationHalf[date]
    delete vacation[date]
    delete vacationHalf[date]
    if (mode === 'full') vacation[date] = true
    if (mode === 'half') vacationHalf[date] = true

    const manualEntries = { ...(overrides.manualEntries ?? {}) }
    const snapshots = { ...(overrides.manualEntriesBeforeHalf ?? {}) }
    const list = manualEntries[date]
    if (list && list.length > 0) {
      if (mode === 'half' && !wasHalf) {
        snapshots[date] = list
        manualEntries[date] = scaleManualEntries(list, 4)
      } else if (wasHalf && mode !== 'half') {
        const snap = snapshots[date]
        if (snap) {
          manualEntries[date] = snap
          delete snapshots[date]
        } else {
          // 无快照（早期数据）→ 按 8h 额度还原
          manualEntries[date] = scaleManualEntries(list, 8)
        }
      }
    }
    updateOverrides({ ...overrides, vacation, vacationHalf, manualEntries, manualEntriesBeforeHalf: snapshots })
  }

  const setHours = (date: string, label: string, value: string) => {
    const monthHours = { ...(overrides.hours[date] ?? {}) }
    const num = value.trim() === '' ? undefined : Number(value)
    if (num === undefined || Number.isNaN(num) || num < 0) delete monthHours[label]
    else monthHours[label] = num
    updateOverrides({ ...overrides, hours: { ...overrides.hours, [date]: monthHours } })
  }

  /** 手动指定当天归属需求（空值 = 恢复自动推导） */
  const setAttribution = (date: string, reqId: string) => {
    const attributions = { ...(overrides.attributions ?? {}) }
    if (reqId) attributions[date] = reqId
    else delete attributions[date]
    updateOverrides({ ...overrides, attributions })
  }

  /** 覆写某天手动条目列表（空列表 = 删除该天手动条目，恢复自动行为） */
  const setManualEntries = (date: string, list: ManualEntry[]) => {
    const manualEntries = { ...(overrides.manualEntries ?? {}) }
    if (list.length > 0) manualEntries[date] = list
    else delete manualEntries[date]
    updateOverrides({ ...overrides, manualEntries })
  }

  /** 周末/法定节假日加班三态：none 不加班 / half 半天（4h 额度）/ full 一天（8h 额度），与休假日互斥 */
  const setOvertime = (date: string, mode: 'none' | 'half' | 'full') => {
    const overtime = { ...(overrides.overtime ?? {}) }
    const vacation = { ...overrides.vacation }
    const vacationHalf = { ...overrides.vacationHalf }
    const manualEntries = { ...(overrides.manualEntries ?? {}) }
    const snapshots = { ...(overrides.manualEntriesBeforeHalf ?? {}) }
    const cap = mode === 'half' ? 4 : 8
    // 历史周末手动条目（含半休快照）并入加班条目；同时清掉该日休假标记
    const legacy = snapshots[date] ?? manualEntries[date] ?? []
    delete manualEntries[date]
    delete snapshots[date]
    delete vacation[date]
    delete vacationHalf[date]
    if (mode === 'none') {
      delete overtime[date]
    } else {
      // 没有条目的新加班日预置一条待填事项
      const entries = overtime[date]?.entries.length ? overtime[date].entries : legacy.length ? legacy : [{ label: '', hours: cap }]
      overtime[date] = { mode, entries: scaleManualEntries(entries, cap) }
    }
    updateOverrides({ ...overrides, overtime, vacation, vacationHalf, manualEntries, manualEntriesBeforeHalf: snapshots })
  }

  /** 改写某天加班条目（加班标记保留） */
  const setOvertimeEntries = (date: string, list: ManualEntry[]) => {
    const cur = overrides.overtime?.[date]
    if (!cur) return
    updateOverrides({ ...overrides, overtime: { ...overrides.overtime, [date]: { ...cur, entries: list } } })
  }

  /** 添加加班事项：全部条目按当天加班额度（半天 4h / 一天 8h）平摊，用户可再改 */
  const addOvertimeEntry = (date: string) => {
    const cur = overrides.overtime?.[date]
    if (!cur) return
    const cap = cur.mode === 'half' ? 4 : 8
    const list = [...cur.entries, { label: '', hours: cap }]
    const even = splitHours(list.length, cap)
    setOvertimeEntries(date, list.map((m, i) => ({ ...m, hours: even[i] })))
  }

  /** 修改第 idx 条加班事项 */
  const updateOvertimeEntry = (date: string, idx: number, patch: Partial<ManualEntry>) => {
    const cur = overrides.overtime?.[date]
    if (!cur || !cur.entries[idx]) return
    const list = [...cur.entries]
    list[idx] = { ...list[idx], ...patch }
    setOvertimeEntries(date, list)
  }

  /** 删除第 idx 条加班事项：剩余条目按额度等比补足 */
  const removeOvertimeEntry = (date: string, idx: number) => {
    const cur = overrides.overtime?.[date]
    if (!cur) return
    const cap = cur.mode === 'half' ? 4 : 8
    setOvertimeEntries(date, scaleManualEntries(cur.entries.filter((_, i) => i !== idx), cap))
  }

  /** 添加一条手动条目：全部条目按当日额度平摊（半休 4h / 正常 8h，0.5h 粒度尾差给最后一条），用户可再改 */
  const addManualEntry = (date: string) => {
    const cap = overrides.vacationHalf[date] ? 4 : 8
    const list = [...(overrides.manualEntries?.[date] ?? []), { label: '', hours: cap }]
    const even = splitHours(list.length, cap)
    setManualEntries(date, list.map((m, i) => ({ ...m, hours: even[i] })))
  }

  /** 修改某天第 idx 条手动条目 */
  const updateManualEntry = (date: string, idx: number, patch: Partial<ManualEntry>) => {
    const list = [...(overrides.manualEntries?.[date] ?? [])]
    if (!list[idx]) return
    list[idx] = { ...list[idx], ...patch }
    setManualEntries(date, list)
  }

  /** 删除某天第 idx 条手动条目：剩余条目按当日额度等比补足（半休 4h / 正常 8h），保留用户自定义比例 */
  const removeManualEntry = (date: string, idx: number) => {
    const rest = (overrides.manualEntries?.[date] ?? []).filter((_, i) => i !== idx)
    const cap = overrides.vacationHalf[date] ? 4 : 8
    setManualEntries(date, scaleManualEntries(rest, cap))
  }

  /** 切换当前月的自动推导开关（关 = 该月手动模式；其他月不受影响） */
  const toggleAutoDerive = () => {
    saveAutoDerive(monthKey, !autoDerive)
    setAutoDerives((m) => ({ ...m, [monthKey]: !autoDerive }))
  }

  const copyTsv = async () => {
    try {
      await navigator.clipboard.writeText(toHoursGrid(sheet.rows, allMonthDates))
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      /* 剪贴板不可用：静默，用户可改用 CSV 下载 */
    }
  }

  /** 汇总表内联改绑工时code：直接写回需求（清除 = 解绑），同步走需求 LWW */
  const setReqTimesheetCode = (reqId: string, code: string) => {
    const req = requirements.find((x) => x.id === reqId)
    if (!req) return
    updateRequirement({ ...req, timesheetCode: code || undefined })
  }

  /** 汇总行选 code：能匹配到需求写需求（跨月复用），纯手工行存当月行级覆盖（overrides.rowCodes） */
  const setRowTimesheetCode = (row: TimesheetRow, code: string) => {
    const req = findRowRequirement(row, requirements)
    if (req) {
      setReqTimesheetCode(req.id, code)
      return
    }
    const rowCodes = { ...(overrides.rowCodes ?? {}) }
    if (code) rowCodes[row.label] = code
    else delete rowCodes[row.label]
    updateOverrides({ ...overrides, rowCodes })
  }

  // 复制信息列：事项+code+项目类型+工作类型（姓名空占位），粘到工时表 A 列起；
  // 日格另用「复制工时」粘 G 列起——两段粘贴避开 F 汇总公式列
  const copyInfoTsv = async () => {
    try {
      await navigator.clipboard.writeText(
        toInfoTsv(sheet.rows, (r) => resolveRowTimesheetCode(r, requirements, overrides.rowCodes), userCodes),
      )
      setCopiedFull(true)
      window.setTimeout(() => setCopiedFull(false), 2000)
    } catch {
      /* 剪贴板不可用：静默 */
    }
  }

  const downloadCsv = () => {
    const blob = new Blob(['\ufeff' + toCsv(sheet.rows, exportCols)], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = t('ts.fileName', { month: monthKey })
    a.click()
    URL.revokeObjectURL(url)
  }

  /** 汇总表点击事项名复制（仅事项名），短暂显示「已复制」 */
  const copyItemLabel = async (rowId: string, label: string) => {
    try {
      await navigator.clipboard.writeText(label)
      setCopiedRow(rowId)
      window.setTimeout(() => setCopiedRow((cur) => (cur === rowId ? null : cur)), 1600)
    } catch {
      /* 剪贴板不可用：静默 */
    }
  }

  // 月历格子：补齐前后到整周（与待办日历同规则）
  const calendarDays = useMemo(() => {
    const monthStart = new Date(cursor.year, cursor.month - 1, 1)
    const start = startOfWeek(monthStart, { weekStartsOn: 1 })
    const end = endOfMonth(monthStart)
    const lastWeekStart = startOfWeek(end, { weekStartsOn: 1 })
    return eachDayOfInterval({ start, end: addDays(lastWeekStart, 6) })
  }, [cursor])

  const sheetByDate = useMemo(() => new Map(sheet.days.map((d) => [d.date, d])), [sheet])
  const selectedDate = (() => {
    try {
      return parseISO(selected)
    } catch {
      return now
    }
  })()
  const selectedSheet = sheetByDate.get(selected)
  // 手动模式下明细区只补展示休假条目（工作条目已在上方编辑器中）
  const restEntries = selectedSheet?.entries.filter((e) => e.source === 'rest') ?? []
  // 选中日是否周末/法定节假日（其间显示加班三态 + 加班条目编辑器）
  const selectedDayType = selectedSheet?.dayType ?? dayTypeOf(selected)
  const isOffDay = selectedDayType === 'weekend' || selectedDayType === 'holiday'
  const overtime = isOffDay ? overrides.overtime?.[selected] : undefined

  // 可关联需求 → WbSelect 选项（按项目分组，desc 显示项目名）。
  // 已上线需求会被 linkableRequirements 过滤，但当天条目已关联的需求必须保留在选项中，
  // 否则下拉回退显示 placeholder（如「自定义事项…」），看起来像关联丢失
  const reqOptions: WbSelectOption[] = useMemo(() => {
    const linkable = linkableRequirements(requirements)
    const usedIds = new Set(
      [...(overrides.manualEntries?.[selected] ?? []), ...(overrides.overtime?.[selected]?.entries ?? [])]
        .map((m) => m.reqId)
        .filter((id): id is string => !!id),
    )
    const referenced = requirements.filter(
      (r) => usedIds.has(r.id) && !linkable.some((l) => l.id === r.id),
    )
    return [...linkable, ...referenced].map((r) => {
      const proj = r.projects?.[0]?.project
      return { value: r.id, label: r.name, desc: proj, group: proj }
    })
  }, [requirements, overrides.manualEntries, overrides.overtime, selected])
  // 手动条目日额度：休假 0 / 半休 4h / 正常 8h
  const quota =
    overrides.vacation[selected] ? 0 : overrides.vacationHalf[selected] ? 4 : 8

  return (
    <div className="space-y-[18px]">
      {/* 页头 */}
      <div className="wb-page-head">
        <div>
          <div className="wb-eyebrow">Timesheet</div>
          <h1 className="wb-page-title">{t('ts.page.titleHead')} <em>{t('ts.page.titleEm')}</em></h1>
          <p className="wb-page-sub">{t('ts.page.sub')}</p>
        </div>
      </div>

      {/* 概览 */}
      <div className="wb-todo-stats">
        <div className="wb-card wb-stat-mini">
          <div className="num num-brand">{sheet.totalHours}</div>
          <div className="lbl">{t('ts.stat.total')}</div>
          <div className="cap">{t('ts.stat.workdays', { n: workdayCount })}</div>
        </div>
        <div className="wb-card wb-stat-mini">
          <div className="num num-accent">{workdayCount - missedCount}/{workdayCount}</div>
          <div className="lbl">{t('ts.stat.covered')}</div>
          <div className="cap">{t('ts.stat.coveredCap')}</div>
        </div>
        <div className="wb-card wb-stat-mini">
          <div className={`num ${missedCount > 0 ? '' : 'num-ink'}`} style={missedCount > 0 ? { color: 'var(--wb-danger)' } : undefined}>
            {missedCount}
          </div>
          <div className="lbl">{t('ts.stat.missing')}</div>
          <div className="cap">{missedCount > 0 ? t('ts.stat.missingCap', { n: missedCount }) : t('ts.stat.noMissing')}</div>
        </div>
      </div>

      {/* 月历总览 */}
      <div className="wb-card" style={{ padding: 18 }}>
        {/* 月份切换：日历顶部居中 */}
        <div className="wb-ts-nav-bar">
          <button className="wb-day-nav" onClick={() => { setCalAnim(true); setCursor(({ year, month }) => prevMonth(year, month)) }} aria-label={t('ts.nav.prev')}>◀</button>
          <b className="min-w-[92px] text-center" style={{ fontFamily: 'var(--wb-serif)' }}>
            {fmt(new Date(cursor.year, cursor.month - 1, 1), 'month')}
          </b>
          <button className="wb-day-nav" onClick={() => { setCalAnim(true); setCursor(({ year, month }) => nextMonth(year, month)) }} aria-label={t('ts.nav.next')}>▶</button>
          <button
            className="wb-btn-ghost"
            style={{ padding: '5px 10px', fontSize: 12 }}
            onClick={() => {
              setCalAnim(true)
              setCursor({ year: now.getFullYear(), month: now.getMonth() + 1 })
              setSelected(format(now, 'yyyy-MM-dd'))
            }}
          >
            {t('ts.nav.thisMonth')}
          </button>
        </div>
        <div key={monthKey} className={`wb-ts-cal-grid${calAnim ? ' wb-ts-cal-anim' : ''}`}>
          {labels.map((w) => (
            <span key={w} className="wk">{w}</span>
          ))}
          {calendarDays.map((d, i) => {
            const date = format(d, 'yyyy-MM-dd')
            const inMonth = isSameMonth(d, new Date(cursor.year, cursor.month - 1, 1))
            const sd = sheetByDate.get(date)
            const isSel = selected === date
            const isToday = isSameDay(d, now)
            // 漏记只标过去的工作日（今天/未来保持安静态）
            const isMiss =
              !!sd && (sd.dayType === 'workday' || sd.dayType === 'makeup') && sd.entries.length === 0 && date < todayStr
            const isRest = !!sd && (sd.dayType === 'holiday' || sd.dayType === 'weekend')
            const isMakeup = sd?.dayType === 'makeup'
            return (
              <button
                key={date}
                className={[
                  'wb-ts-day',
                  isSel ? 'sel' : '',
                  isToday ? 'today' : '',
                  inMonth ? '' : 'out',
                  isMiss ? 'miss' : '',
                  isRest ? 'rest' : '',
                ].join(' ')}
                onClick={() => setSelected(date)}
                title={isMiss ? t('ts.missTip', { date: fmt(d, 'monthDay') }) : undefined}
                style={{ ['--wb-i' as string]: (i % 7) + Math.floor(i / 7) } as React.CSSProperties}
              >
                <span className="d">{format(d, 'd')}</span>
                {isMakeup && <span className="tag tag-makeup">{t('ts.tag.makeup')}</span>}
                {sd?.holidayName && !isMakeup && <span className="tag">{sd.holidayName}</span>}
                {sd?.entries.length ? (
                  <span className="wb-ts-dots">
                    {/* 移动端：每个事项一个点；PC 显示事项名 */}
                    {sd.entries.slice(0, 3).map((e, i) => (
                      <span key={i} className="wb-ts-dot-item">{e.label}</span>
                    ))}
                    {sd.entries.length > 3 && <span className="wb-ts-dot-item">+{sd.entries.length - 3}</span>}
                  </span>
                ) : null}
                {overrides.vacation[date] && <span className="tag tag-vac">{t('ts.tag.rest')}</span>}
                {!overrides.vacation[date] && overrides.vacationHalf[date] && <span className="tag tag-vac">{t('ts.tag.half')}</span>}
                {overrides.overtime?.[date] && <span className="tag tag-ot">{t('ts.tag.overtime')}</span>}
                {sd?.smart && <span className="tag tag-smart">{t('ts.tag.smart')}</span>}
              </button>
            )
          })}
        </div>
        {/* 图例：漏记项仅在本月存在漏记时显示，避免常态占位 */}
        <div className="wb-ts-legend">
          {missedCount > 0 && (
            <i><span className="dot-red" />{t('ts.legend.missing')}</i>
          )}
          <i><span className="sq today" />{t('ts.legend.today')}</i>
          <i style={{ color: 'var(--wb-warn)' }}>{t('ts.legend.makeup')}</i>
          <i style={{ color: 'var(--wb-warn)' }}>{t('ts.legend.smart')}</i>
          <i style={{ color: 'var(--wb-success)' }}>{t('ts.legend.rest')}</i>
          <i style={{ color: 'var(--wb-brand-500)' }}>{t('ts.legend.overtime')}</i>
        </div>
      </div>

      {/* 单日明细 + 微调 */}
      <div className="wb-card" style={{ padding: 18 }}>
        <div key={selected} className="wb-ts-detail">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div>
            <b style={{ fontFamily: 'var(--wb-serif)' }}>
              {fmt(selectedDate, 'monthDay')}
              <span style={{ fontSize: 12, color: 'var(--wb-ink-3)', marginLeft: 8, fontFamily: 'inherit' }}>
                {weekdays[selectedDate.getDay()]}{selectedSheet?.holidayName ? ` · ${selectedSheet.holidayName}` : ''}
              </span>
            </b>
          </div>
          <Segmented className="wb-ts-vac-seg" role="group" aria-label={isOffDay ? t('ts.ot.groupAria') : t('ts.vac.groupAria')}>
            {(isOffDay
              ? ([
                  ['half', t('ts.ot.half')],
                  ['full', t('ts.ot.full')],
                ] as const)
              : ([
                  ['none', t('ts.vac.none')],
                  ['half', t('ts.vac.half')],
                  ['full', t('ts.vac.full')],
                ] as const)
            ).map(([mode, label]) => {
              // 周末为两态 toggle：再次点击已选中的按钮 = 取消加班
              const active = isOffDay
                ? overtime?.mode === mode
                : mode === 'full'
                  ? !!overrides.vacation[selected]
                  : mode === 'half'
                    ? !!overrides.vacationHalf[selected]
                    : !overrides.vacation[selected] && !overrides.vacationHalf[selected]
              return (
                <button
                  key={mode}
                  className={active ? 'active' : ''}
                  title={isOffDay && active ? t('ts.ot.toggleOffHint') : undefined}
                  onClick={() => (isOffDay ? setOvertime(selected, active ? 'none' : mode) : setVacation(selected, mode))}
                >
                  {label}
                </button>
              )
            })}
          </Segmented>
        </div>

        {/* 自动推导开关：休假标记下方，switch 样式 */}
        <div className="wb-ts-derive-row">
          <span className="lbl">{t('ts.autoDerive.label')}</span>
          <button
            className={`wb-switch ${autoDerive ? 'on' : ''}`}
            role="switch"
            aria-checked={autoDerive}
            aria-label={t('ts.autoDerive.aria')}
            onClick={toggleAutoDerive}
          >
            <span className="knob" />
          </button>
          <span className="hint">{autoDerive ? t('ts.autoDerive.on') : t('ts.autoDerive.off')}</span>
        </div>

        {/* 每日提醒开关：17:30 还没录当天工时 → 台小二企微私聊提醒（自愿开通，存服务端） */}
        <div className="wb-ts-derive-row">
          <span className="lbl">{t('ts.remind.label')}</span>
          <button
            className={`wb-switch ${remindEnabled === true ? 'on' : ''}`}
            role="switch"
            aria-checked={remindEnabled === true}
            aria-label={t('ts.remind.aria')}
            disabled={!token || remindEnabled === null}
            onClick={toggleRemind}
          >
            <span className="knob" />
          </button>
          <span className="hint">
            {!token
              ? t('ts.remind.needLogin')
              : remindEnabled === null
                ? t('ts.remind.loading')
                : remindEnabled
                  ? t('ts.remind.on')
                  : t('ts.remind.off')}
          </span>
        </div>

        {/* 归属需求手动指定（自动模式下可选；指定后当天工时全归该需求。手动模式改用下方条目编辑器） */}
        {autoDerive && selectedSheet && (selectedSheet.dayType === 'workday' || selectedSheet.dayType === 'makeup') && !overrides.vacation[selected] && (
          <div className="wb-ts-attr-row">
            <span>{t('ts.attr.label')}</span>
            <div style={{ flex: 1, minWidth: 0, maxWidth: 340 }}>
              <WbSelect
                value={overrides.attributions?.[selected] ?? ''}
                options={reqOptions}
                onChange={(v) => setAttribution(selected, v)}
                placeholder={t('ts.attr.placeholder')}
                clearable
                ariaLabel={t('ts.attr.aria')}
              />
            </div>
          </div>
        )}

        {/* 手动模式条目编辑器（仅工作日）：一天可加多条，各带时长，可关联需求或填自由文本 */}
        {!autoDerive && !isOffDay && !overrides.vacation[selected] &&
          <EntryEditor
            title={t('ts.entry.title')}
            emptyText={t('ts.entry.empty')}
            list={overrides.manualEntries?.[selected] ?? []}
            cap={quota}
            addLabel={t('ts.entry.add')}
            onAdd={() => addManualEntry(selected)}
            onUpdate={(i, patch) => updateManualEntry(selected, i, patch)}
            onRemove={(i) => removeManualEntry(selected, i)}
            reqOptions={reqOptions}
            requirements={requirements}
            t={t}
          />}

        {/* 周末/节假日加班条目编辑器：标了加班半天/一天才出现，额度 4h/8h */}
        {isOffDay && overtime &&
          <EntryEditor
            title={t('ts.ot.title')}
            emptyText={t('ts.ot.empty')}
            list={overtime.entries}
            cap={overtime.mode === 'half' ? 4 : 8}
            addLabel={t('ts.ot.add')}
            onAdd={() => addOvertimeEntry(selected)}
            onUpdate={(i, patch) => updateOvertimeEntry(selected, i, patch)}
            onRemove={(i) => removeOvertimeEntry(selected, i)}
            reqOptions={reqOptions}
            requirements={requirements}
            t={t}
          />}

        {/* 智能推导提示：仅展示层，复制/导出内容不含此提示 */}
        {selectedSheet?.smart && (
          <p className="wb-ts-smart-hint">
            {t('ts.smartTip', {
              name: selectedSheet.entries.find((e) => e.source !== 'rest')?.label ?? UNLINKED_LABEL,
            })}
          </p>
        )}

        {isOffDay && overtime ? null : !autoDerive ? (
          restEntries.length > 0 ? (
            <ul className="wb-ts-entries">
              {restEntries.map((e, i) => (
                <li key={i} className="wb-ts-entry">
                  <div className="wb-ts-entry-main">
                    <span className="label">{e.label}</span>
                    <span className="src" style={{ color: SOURCE_META.rest.color }}>{t('src.rest')}</span>
                  </div>
                  <div className="wb-ts-entry-hours">
                    <b style={{ fontSize: 13 }}>{e.hours}</b>
                    <span>h</span>
                  </div>
                </li>
              ))}
            </ul>
          ) : !selectedSheet || selectedSheet.entries.length === 0 ? (
            <p className="wb-todo-empty">
              {isOffDay ? t('ts.weekend') : t('ts.empty.manual')}
              {isOffDay && selectedSheet?.holidayName ? `（${selectedSheet.holidayName}）` : ''}
            </p>
          ) : null
        ) : isOffDay && !overrides.vacation[selected] && !overrides.vacationHalf[selected] ? (
          <p className="wb-todo-empty">
            {t('ts.weekend')}{selectedSheet?.holidayName ? `（${selectedSheet.holidayName}）` : ''}
          </p>
        ) : selectedSheet && selectedSheet.entries.length > 0 ? (
          <ul className="wb-ts-entries">
            {selectedSheet.entries.map((e, i) => (
              <li key={i} className="wb-ts-entry">
                <div className="wb-ts-entry-main">
                  <span className="label">{e.label}</span>
                  {e.project && <span className="proj">{e.project}</span>}
                  <span className="src" style={{ color: SOURCE_META[e.source]?.color }}>
                    {SOURCE_META[e.source] ? t(SOURCE_META[e.source].labelKey) : e.source}
                  </span>
                </div>
                <div className="wb-ts-entry-hours">
                  <input
                    type="number"
                    min={0}
                    max={24}
                    step={0.5}
                    value={e.hours}
                    onChange={(ev) => setHours(selected, e.label, ev.target.value)}
                    aria-label={t('ts.entryHoursAria', { label: e.label })}
                  />
                  <span>h</span>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="wb-todo-empty">{t('ts.empty.auto')}</p>
        )}
        </div>
        {/* <p className="wb-ts-note">💡 休假、归属与时数微调仅保存在本机浏览器，不同步到服务器；智能推导提示只在页面显示，复制和导出的内容不含提示</p> */}
      </div>

      {/* 汇总表 */}
      <div className="wb-card" style={{ padding: 18 }}>
        <div className="flex items-center justify-between gap-2 flex-wrap mb-3">
          <b style={{ fontFamily: 'var(--wb-serif)' }}>{t('ts.summary.title')}</b>
          <div className="flex gap-2">
            <button
              className="wb-btn-ghost"
              style={{ padding: '4px 10px', fontSize: 12 }}
              title={t('ts.summary.copyInfoHint')}
              onClick={copyInfoTsv}
            >
              <span key={copiedFull ? 'copied' : 'idle'} className={copiedFull ? 'wb-bump' : undefined}>
                {copiedFull ? `✅ ${t('req.copy.copied')}` : t('ts.summary.copyInfo')}
              </span>
            </button>
            <button
              className="wb-btn-ghost"
              style={{ padding: '4px 10px', fontSize: 12 }}
              title={t('ts.summary.copyHoursHint')}
              onClick={copyTsv}
            >
              <span key={copied ? 'copied' : 'idle'} className={copied ? 'wb-bump' : undefined}>
                {copied ? `✅ ${t('req.copy.copied')}` : t('ts.summary.copyHours')}
              </span>
            </button>
            <button className="wb-btn-ghost" style={{ padding: '4px 10px', fontSize: 12 }} onClick={downloadCsv}>
              {t('ts.summary.downloadCsv')}
            </button>
            <button
              className="wb-btn-ghost"
              style={{ padding: '4px 10px', fontSize: 12 }}
              title={t('ts.summary.manageCodesHint')}
              onClick={() => setCodeMgrOpen(true)}
            >
              {t('ts.summary.manageCodes')}
            </button>
          </div>
        </div>
        {sheet.rows.length === 0 ? (
          <p className="wb-todo-empty">{t('ts.summary.empty')}</p>
        ) : (
          <>
            <p className="mb-2 text-xs" style={{ color: 'var(--wb-ink-3)' }}>
              {t('ts.summary.pasteHint')}
            </p>
            <div key={monthKey} className="wb-ts-table-wrap wb-ts-fade">
            <table className="wb-ts-table">
              <thead>
                <tr>
                  <th>{t('ts.col.item')}</th>
                  <th style={{ minWidth: 90 }}>{t('ts.col.code')}</th>
                  {exportCols.map((d) => (
                    <th key={d} className={d === todayStr ? 'today-col' : ''}>{d.slice(8)}</th>
                  ))}
                  <th>{t('ts.col.total')}</th>
                </tr>
              </thead>
              <tbody>
                {sheet.rows.map((r) => {
                  const code = resolveRowTimesheetCode(r, requirements, overrides.rowCodes)
                  return (
                    <tr key={r.id}>
                      <td className="lbl-cell">
                        <button
                          type="button"
                          className="wb-ts-item-copy"
                          title={t('ts.summary.copyItemHint')}
                          onClick={() => copyItemLabel(r.id, r.label)}
                        >
                          {r.label}
                          {copiedRow === r.id && <span className="wb-ts-item-copied">{t('ts.summary.copied')}</span>}
                        </button>
                        {r.project && <span className="proj-sub">{r.project}</span>}
                      </td>
                      <td className="code-cell" onClick={(e) => e.stopPropagation()}>
                        {r.kind === 'rest' ? (
                          <span title={REST_LABEL}>{REST_LABEL}</span>
                        ) : (
                          <WbSelect
                            size="sm"
                            value={code}
                            onChange={(v) => setRowTimesheetCode(r, v)}
                            options={codeSelectOptions(userCodes)}
                            placeholder={`⚠ ${t('ts.col.unbound')}`}
                            clearable
                            ariaLabel={t('ts.col.codeAria', { label: r.label })}
                            popMinWidth={300}
                          />
                        )}
                      </td>
                      {exportCols.map((d) => (
                        <td
                          key={d}
                          className={[
                            r.perDay[d] ? heatCls(r.perDay[d]) : '',
                            d === todayStr ? 'today-col' : '',
                          ].join(' ').trim() || undefined}
                        >
                          {r.perDay[d] || ''}
                        </td>
                      ))}
                      <td className="total-cell">{r.total}</td>
                    </tr>
                  )
                })}
                <tr className="sum-row">
                  <td className="lbl-cell">{t('ts.col.total')}</td>
                  <td />
                  {/* 合计行是「账目」保持素底不取档；今天列保留微绿 */}
                  {exportCols.map((d) => (
                    <td key={d} className={d === todayStr ? 'today-col' : undefined}>
                      {Math.round(sheet.rows.reduce((s, r) => s + (r.perDay[d] ?? 0), 0) * 10) / 10 || ''}
                    </td>
                  ))}
                  <td className="total-cell">{sheet.totalHours}</td>
                </tr>
              </tbody>
            </table>
          </div>
          </>
        )}
      </div>

      {/* 自定义工时code 管理（汇总卡「管理 code」按钮打开） */}
      <CodeManagerModal open={codeMgrOpen} onClose={() => setCodeMgrOpen(false)} />
    </div>
  )
}

interface EntryEditorProps {
  title: string
  emptyText: string
  list: ManualEntry[]
  cap: number
  addLabel: string
  onAdd: () => void
  onUpdate: (idx: number, patch: Partial<ManualEntry>) => void
  onRemove: (idx: number) => void
  reqOptions: WbSelectOption[]
  requirements: Requirement[]
  t: ReturnType<typeof useI18n>['t']
}

/** 条目编辑器（手动模式与周末加班共用）：每条可选关联需求或填自由文本 + 时长 + 删除；删除行带收起淡出 */
function EntryEditor({
  title,
  emptyText,
  list,
  cap,
  addLabel,
  onAdd,
  onUpdate,
  onRemove,
  reqOptions,
  requirements,
  t,
}: EntryEditorProps) {
  // 退出中的行：删除后数据立即移除，这行保留 260ms 播收起动画
  const [ghosts, setGhosts] = useState<{ key: number; entry: ManualEntry; index: number }[]>([])
  const timers = useRef<number[]>([])
  useEffect(
    () => () => {
      timers.current.forEach((id) => window.clearTimeout(id))
      timers.current = []
    },
    [],
  )

  const sum = list.reduce((s, m) => s + m.hours, 0) || 0
  const isFull = sum >= cap && cap > 0

  const handleRemove = (i: number) => {
    const entry = list[i]
    if (entry) {
      const key = Date.now() + Math.random()
      setGhosts((g) => [...g, { key, entry, index: i }])
      const timer = window.setTimeout(() => {
        timers.current = timers.current.filter((id) => id !== timer)
        setGhosts((g) => g.filter((x) => x.key !== key))
      }, 260)
      timers.current.push(timer)
    }
    onRemove(i)
  }

  /** 行内容：正常行与退出中的 ghost 共用同一结构，保证高度一致、收起时后续行平滑上移 */
  const renderEntry = (m: ManualEntry, i: number, ghost: boolean) => (
    <>
      <div className="wb-ts-entry-main" style={{ flex: 1, minWidth: 0, flexWrap: 'nowrap' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <WbSelect
            value={m.reqId ?? ''}
            options={reqOptions}
            onChange={(v) => {
              if (ghost) return
              if (v) {
                const r = requirements.find((x) => x.id === v)
                onUpdate(i, { reqId: v, label: r?.name ?? '' })
              } else {
                // 清除/切回自由文本：清掉需求，label 待用户填写
                onUpdate(i, { reqId: undefined, label: '' })
              }
            }}
            placeholder={t('ts.entry.custom')}
            clearable
            ariaLabel={t('ts.entry.linkAria')}
            disabled={ghost}
          />
        </div>
        {!m.reqId && (
          <input
            type="text"
            placeholder={t('ts.entry.labelPlaceholder')}
            value={m.label}
            onChange={(ev) => {
              if (ghost) return
              onUpdate(i, { label: ev.target.value })
            }}
            style={{ maxWidth: 180 }}
            aria-label={t('ts.entry.labelAria')}
            readOnly={ghost}
          />
        )}
      </div>
      <div className="wb-ts-entry-hours">
        <input
          type="number"
          min={0}
          max={24}
          step={0.5}
          value={m.hours}
          onChange={(ev) => {
            if (ghost) return
            const num = Number(ev.target.value)
            if (!Number.isNaN(num) && num >= 0) onUpdate(i, { hours: num })
          }}
          aria-label={t('ts.entry.hoursAria')}
          readOnly={ghost}
        />
        <span>h</span>
        <button
          className="wb-btn-ghost"
          style={{ padding: '2px 8px', fontSize: 12 }}
          onClick={() => handleRemove(i)}
          aria-label={t('ts.entry.removeAria')}
          disabled={ghost}
        >
          ✕
        </button>
      </div>
    </>
  )

  const slots = Array.from({ length: list.length + 1 }, (_, i) => i)

  return (
    <div className="wb-ts-attr-row" style={{ display: 'block' }}>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span>{title}</span>
        {/* 今日合计：满额度变绿，不足 warn 色；达标瞬间轻弹 */}
        <b
          key={isFull ? 'full' : 'part'}
          className={isFull ? 'wb-bump' : undefined}
          style={{ fontSize: 12, color: isFull ? 'var(--wb-brand-400)' : 'var(--wb-warn)' }}
        >
          {t('ts.entry.total', { done: sum, cap })}
        </b>
      </div>
      {list.length === 0 && ghosts.length === 0 ? (
        <p className="wb-todo-empty" style={{ margin: 0 }}>{emptyText}</p>
      ) : (
        <ul className="wb-ts-entries">
          {slots.map((i) => {
            const ghostsAt = ghosts.filter((g) => Math.max(0, Math.min(g.index, list.length)) === i)
            return (
              <Fragment key={`slot-${i}`}>
                {ghostsAt.map((g) => (
                  <li key={`x-${g.key}`} className="wb-ts-entry wb-row-exit" aria-hidden="true">
                    {renderEntry(g.entry, g.index, true)}
                  </li>
                ))}
                {i < list.length && <li key={i} className="wb-ts-entry">{renderEntry(list[i], i, false)}</li>}
              </Fragment>
            )
          })}
        </ul>
      )}
      <div className="wb-ts-add-wrap">
        <button className="wb-ts-add-btn" onClick={onAdd}>+ {addLabel}</button>
      </div>
    </div>
  )
}

/** 上一个月（跨年处理） */
function prevMonth(year: number, month: number): { year: number; month: number } {
  return month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 }
}

/** 下一个月（跨年处理） */
function nextMonth(year: number, month: number): { year: number; month: number } {
  return month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 }
}

/** 中文星期几 */
