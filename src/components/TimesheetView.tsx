import { useEffect, useMemo, useState } from 'react'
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
import { useStore } from '../store/StoreContext'
import { linkableRequirements } from '../lib/todos'
import { WbSelect, type WbSelectOption } from './WbSelect'
import { codeSelectOptions } from '../lib/timesheetCodes'
import { CodeManagerModal } from './CodeManagerModal'

const WEEK_LABELS = ['一', '二', '三', '四', '五', '六', '日']
const SOURCE_META: Record<string, { label: string; color: string }> = {
  todo: { label: '待办', color: 'var(--wb-success)' },
  range: { label: '开发区间', color: 'var(--wb-purple)' },
  manual: { label: '手动指定', color: 'var(--wb-warn)' },
  rest: { label: '休假', color: 'var(--wb-ink-3)' },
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
  const token = session?.token ?? null
  const now = new Date()
  const [cursor, setCursor] = useState({ year: now.getFullYear(), month: now.getMonth() + 1 })
  const [selected, setSelected] = useState(() => format(now, 'yyyy-MM-dd'))
  const [copied, setCopied] = useState(false)
  const [copiedFull, setCopiedFull] = useState(false)
  const [codeMgrOpen, setCodeMgrOpen] = useState(false)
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
      notify({ tone: 'error', text: '提醒开关保存失败，请稍后重试' })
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
    a.download = `工时表-${monthKey}.csv`
    a.click()
    URL.revokeObjectURL(url)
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

  // 可关联需求 → WbSelect 选项（按项目分组，desc 显示项目名）。
  // 已上线需求会被 linkableRequirements 过滤，但当天条目已关联的需求必须保留在选项中，
  // 否则下拉回退显示 placeholder（如「自定义事项…」），看起来像关联丢失
  const reqOptions: WbSelectOption[] = useMemo(() => {
    const linkable = linkableRequirements(requirements)
    const usedIds = new Set(
      (overrides.manualEntries?.[selected] ?? [])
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
  }, [requirements, overrides.manualEntries, selected])
  // 条目区今日合计（手动条目求和；满额度绿、不足 warn）
  const manualSum =
    (overrides.manualEntries?.[selected] ?? []).reduce((s, m) => s + m.hours, 0) || 0
  const quota =
    overrides.vacation[selected] ? 0 : overrides.vacationHalf[selected] ? 4 : 8

  return (
    <div className="space-y-[18px]">
      {/* 页头 */}
      <div className="wb-page-head">
        <div>
          <div className="wb-eyebrow">Timesheet</div>
          <h1 className="wb-page-title">工时 <em>月报</em></h1>
          <p className="wb-page-sub">
            每个工作日默认 8h，从待办完成记录与需求开发区间自动推导；休假、归属与时数微调仅存本机
          </p>
        </div>
      </div>

      {/* 概览 */}
      <div className="wb-todo-stats">
        <div className="wb-card wb-stat-mini">
          <div className="num num-brand">{sheet.totalHours}</div>
          <div className="lbl">当月合计（小时）</div>
          <div className="cap">{workdayCount} 个工作日</div>
        </div>
        <div className="wb-card wb-stat-mini">
          <div className="num num-accent">{workdayCount - missedCount}/{workdayCount}</div>
          <div className="lbl">已覆盖工作日</div>
          <div className="cap">休假也算覆盖</div>
        </div>
        <div className="wb-card wb-stat-mini">
          <div className={`num ${missedCount > 0 ? '' : 'num-ink'}`} style={missedCount > 0 ? { color: 'var(--wb-danger)' } : undefined}>
            {missedCount}
          </div>
          <div className="lbl">待补记（天）</div>
          <div className="cap">{missedCount > 0 ? `有 ${missedCount} 天漏记，点红点日期补记` : '本月没有漏记 👍'}</div>
        </div>
      </div>

      {/* 月历总览 */}
      <div className="wb-card" style={{ padding: 18 }}>
        {/* 月份切换：日历顶部居中 */}
        <div className="wb-ts-nav-bar">
          <button className="wb-day-nav" onClick={() => setCursor(({ year, month }) => prevMonth(year, month))} aria-label="上个月">◀</button>
          <b className="min-w-[92px] text-center" style={{ fontFamily: 'var(--wb-serif)' }}>
            {cursor.year}年{cursor.month}月
          </b>
          <button className="wb-day-nav" onClick={() => setCursor(({ year, month }) => nextMonth(year, month))} aria-label="下个月">▶</button>
          <button
            className="wb-btn-ghost"
            style={{ padding: '5px 10px', fontSize: 12 }}
            onClick={() => {
              setCursor({ year: now.getFullYear(), month: now.getMonth() + 1 })
              setSelected(format(now, 'yyyy-MM-dd'))
            }}
          >
            回到本月
          </button>
        </div>
        <div className="wb-ts-cal-grid">
          {WEEK_LABELS.map((w) => (
            <span key={w} className="wk">{w}</span>
          ))}
          {calendarDays.map((d) => {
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
                title={isMiss ? `${format(d, 'M月d日')}未填工时，点击补记` : undefined}
              >
                <span className="d">{format(d, 'd')}</span>
                {isMakeup && <span className="tag tag-makeup">班</span>}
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
                {overrides.vacation[date] && <span className="tag tag-vac">休</span>}
                {!overrides.vacation[date] && overrides.vacationHalf[date] && <span className="tag tag-vac">半休</span>}
                {sd?.smart && <span className="tag tag-smart">智</span>}
              </button>
            )
          })}
        </div>
        {/* 图例：漏记项仅在本月存在漏记时显示，避免常态占位 */}
        <div className="wb-ts-legend">
          {missedCount > 0 && (
            <i><span className="dot-red" />漏记（昨天及以前没填）</i>
          )}
          <i><span className="sq today" />今天</i>
          <i style={{ color: 'var(--wb-warn)' }}>班 = 调休上班</i>
          <i style={{ color: 'var(--wb-warn)' }}>智 = 智能推导</i>
          <i style={{ color: 'var(--wb-success)' }}>休 = 休假</i>
        </div>
      </div>

      {/* 单日明细 + 微调 */}
      <div className="wb-card" style={{ padding: 18 }}>
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div>
            <b style={{ fontFamily: 'var(--wb-serif)' }}>
              {format(selectedDate, 'M月d日')}
              <span style={{ fontSize: 12, color: 'var(--wb-ink-3)', marginLeft: 8, fontFamily: 'inherit' }}>
                {WEEKDAY_CN(selectedDate)}{selectedSheet?.holidayName ? ` · ${selectedSheet.holidayName}` : ''}
              </span>
            </b>
          </div>
          <div className="wb-ts-vac-seg" role="group" aria-label="休假标记">
            {(
              [
                ['none', '不休假'],
                ['half', '休半天'],
                ['full', '休全天'],
              ] as const
            ).map(([mode, label]) => {
              const active =
                mode === 'full' ? !!overrides.vacation[selected] : mode === 'half' ? !!overrides.vacationHalf[selected] : !overrides.vacation[selected] && !overrides.vacationHalf[selected]
              return (
                <button
                  key={mode}
                  className={active ? 'active' : ''}
                  onClick={() => setVacation(selected, mode)}
                >
                  {label}
                </button>
              )
            })}
          </div>
        </div>

        {/* 自动推导开关：休假标记下方，switch 样式 */}
        <div className="wb-ts-derive-row">
          <span className="lbl">自动推导</span>
          <button
            className={`wb-switch ${autoDerive ? 'on' : ''}`}
            role="switch"
            aria-checked={autoDerive}
            aria-label="自动推导开关"
            onClick={toggleAutoDerive}
          >
            <span className="knob" />
          </button>
          <span className="hint">{autoDerive ? '开：本月从待办/区间自动推导' : '关：本月每天手动录入（仅影响本月）'}</span>
        </div>

        {/* 每日提醒开关：17:30 还没录当天工时 → 台小二企微私聊提醒（自愿开通，存服务端） */}
        <div className="wb-ts-derive-row">
          <span className="lbl">每日提醒</span>
          <button
            className={`wb-switch ${remindEnabled === true ? 'on' : ''}`}
            role="switch"
            aria-checked={remindEnabled === true}
            aria-label="每日 17:30 工时提醒开关"
            disabled={!token || remindEnabled === null}
            onClick={toggleRemind}
          >
            <span className="knob" />
          </button>
          <span className="hint">
            {!token
              ? '登录后可开启：17:30 没录工时时由台小二企微私聊提醒'
              : remindEnabled === null
                ? '加载中…'
                : remindEnabled
                  ? '开：工作日 17:30 还没录当天工时，台小二企微私聊提醒你'
                  : '关：开启后工作日 17:30 没录工时，台小二企微私聊提醒'}
          </span>
        </div>

        {/* 归属需求手动指定（自动模式下可选；指定后当天工时全归该需求。手动模式改用下方条目编辑器） */}
        {autoDerive && selectedSheet && (selectedSheet.dayType === 'workday' || selectedSheet.dayType === 'makeup') && !overrides.vacation[selected] && (
          <div className="wb-ts-attr-row">
            <span>归属需求</span>
            <div style={{ flex: 1, minWidth: 0, maxWidth: 340 }}>
              <WbSelect
                value={overrides.attributions?.[selected] ?? ''}
                options={reqOptions}
                onChange={(v) => setAttribution(selected, v)}
                placeholder="自动推导"
                clearable
                ariaLabel="手动指定归属需求"
              />
            </div>
          </div>
        )}

        {/* 手动模式条目编辑器：一天可加多条，各带时长，可关联需求或填自由文本 */}
        {!autoDerive && !overrides.vacation[selected] && (
          <div className="wb-ts-attr-row" style={{ display: 'block' }}>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span>当天工时条目（以此为准，自动推导已关）</span>
              {/* 今日合计：满额度变绿，不足 warn 色 */}
              <b style={{ fontSize: 12, color: quota > 0 && manualSum >= quota ? 'var(--wb-brand-400)' : 'var(--wb-warn)' }}>
                {manualSum}h / {quota}h
              </b>
            </div>
            {(overrides.manualEntries?.[selected] ?? []).length === 0 ? (
              <p className="wb-todo-empty" style={{ margin: 0 }}>
                还没添加条目，点下方按钮记录这天干了什么
              </p>
            ) : (
              <ul className="wb-ts-entries">
                {(overrides.manualEntries?.[selected] ?? []).map((m, i) => (
                  <li key={i} className="wb-ts-entry">
                    <div className="wb-ts-entry-main" style={{ flex: 1, minWidth: 0, flexWrap: 'nowrap' }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <WbSelect
                          value={m.reqId ?? ''}
                          options={reqOptions}
                          onChange={(v) => {
                            if (v) {
                              const r = requirements.find((x) => x.id === v)
                              updateManualEntry(selected, i, { reqId: v, label: r?.name ?? '' })
                            } else {
                              // 清除/切回自由文本：清掉需求，label 待用户填写
                              updateManualEntry(selected, i, { reqId: undefined, label: '' })
                            }
                          }}
                          placeholder="自定义事项…"
                          clearable
                          ariaLabel="条目关联需求"
                        />
                      </div>
                      {!m.reqId && (
                        <input
                          type="text"
                          placeholder="干了什么"
                          value={m.label}
                          onChange={(ev) => updateManualEntry(selected, i, { label: ev.target.value })}
                          style={{ maxWidth: 180 }}
                          aria-label="自定义事项名"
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
                          const num = Number(ev.target.value)
                          if (!Number.isNaN(num) && num >= 0) updateManualEntry(selected, i, { hours: num })
                        }}
                        aria-label="条目时长"
                      />
                      <span>h</span>
                      <button
                        className="wb-btn-ghost"
                        style={{ padding: '2px 8px', fontSize: 12 }}
                        onClick={() => removeManualEntry(selected, i)}
                        aria-label="删除条目"
                      >
                        ✕
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <div className="wb-ts-add-wrap">
              <button className="wb-ts-add-btn" onClick={() => addManualEntry(selected)}>
                + 添加一条
              </button>
            </div>
          </div>
        )}

        {/* 智能推导提示：仅展示层，复制/导出内容不含此提示 */}
        {selectedSheet?.smart && (
          <p className="wb-ts-smart-hint">
            ⚠️ 这天没有可直接归属的待办记录，也不在任何需求开发区间内，工时已智能归属到「
            {selectedSheet.entries.find((e) => e.source !== 'rest')?.label ?? '未关联待办'}
            」，可在上方「归属需求」里手动改。
          </p>
        )}

        {selectedSheet && selectedSheet.entries.length === 0 && !autoDerive ? (
          <p className="wb-todo-empty">这天没有工时记录。在上方添加条目，或用右上角按钮标记休假。</p>
        ) : !autoDerive ? (
          restEntries.length > 0 ? (
            <ul className="wb-ts-entries">
              {restEntries.map((e, i) => (
                <li key={i} className="wb-ts-entry">
                  <div className="wb-ts-entry-main">
                    <span className="label">{e.label}</span>
                    <span className="src" style={{ color: SOURCE_META.rest.color }}>休假</span>
                  </div>
                  <div className="wb-ts-entry-hours">
                    <b style={{ fontSize: 13 }}>{e.hours}</b>
                    <span>h</span>
                  </div>
                </li>
              ))}
            </ul>
          ) : null
        ) : selectedSheet && (selectedSheet.dayType === 'holiday' || selectedSheet.dayType === 'weekend') && !overrides.vacation[selected] && !overrides.vacationHalf[selected] ? (
          <p className="wb-todo-empty">周末/节假日不计工时{selectedSheet.holidayName ? `（${selectedSheet.holidayName}）` : ''}</p>
        ) : selectedSheet && selectedSheet.entries.length > 0 ? (
          <ul className="wb-ts-entries">
            {selectedSheet.entries.map((e, i) => (
              <li key={i} className="wb-ts-entry">
                <div className="wb-ts-entry-main">
                  <span className="label">{e.label}</span>
                  {e.project && <span className="proj">{e.project}</span>}
                  <span className="src" style={{ color: SOURCE_META[e.source]?.color }}>
                    {SOURCE_META[e.source]?.label ?? e.source}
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
                    aria-label={`${e.label} 当日工时`}
                  />
                  <span>h</span>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="wb-todo-empty">
            这天没有工时记录。可在上方「归属需求」手动指定补记，或去待办 Tab 补记并勾选完成，或标记休假。
          </p>
        )}
        {/* <p className="wb-ts-note">💡 休假、归属与时数微调仅保存在本机浏览器，不同步到服务器；智能推导提示只在页面显示，复制和导出的内容不含提示</p> */}
      </div>

      {/* 汇总表 */}
      <div className="wb-card" style={{ padding: 18 }}>
        <div className="flex items-center justify-between gap-2 flex-wrap mb-3">
          <b style={{ fontFamily: 'var(--wb-serif)' }}>当月工时汇总</b>
          <div className="flex gap-2">
            <button
              className="wb-btn-ghost"
              style={{ padding: '4px 10px', fontSize: 12 }}
              title="复制信息列（事项/code/项目类型/工作类型，姓名留空），粘贴到产研工时表 A 列起；日格再用「复制工时」贴 G 列起，避开 F 汇总公式列"
              onClick={copyInfoTsv}
            >
              {copiedFull ? '✅ 已复制' : '复制信息列'}
            </button>
            <button
              className="wb-btn-ghost"
              style={{ padding: '4px 10px', fontSize: 12 }}
              title="复制纯日格 TSV，粘贴到已建好的产研工时表日期区（G 列起）"
              onClick={copyTsv}
            >
              {copied ? '✅ 已复制' : '复制工时'}
            </button>
            <button className="wb-btn-ghost" style={{ padding: '4px 10px', fontSize: 12 }} onClick={downloadCsv}>
              下载 CSV
            </button>
            <button
              className="wb-btn-ghost"
              style={{ padding: '4px 10px', fontSize: 12 }}
              title="新增/删除自定义工时code（随账号跨设备同步）"
              onClick={() => setCodeMgrOpen(true)}
            >
              管理 code
            </button>
          </div>
        </div>
        {sheet.rows.length === 0 ? (
          <p className="wb-todo-empty">本月还没有可汇总的工时数据</p>
        ) : (
          <>
            <p className="mb-2 text-xs" style={{ color: 'var(--wb-ink-3)' }}>
              粘贴姿势：先「复制信息列」贴到工时表 <b>A 列</b> 起，再「复制工时」贴到日期区 <b>G 列</b> 起——两段粘贴都不触碰 F 汇总公式列
            </p>
            <div className="wb-ts-table-wrap">
            <table className="wb-ts-table">
              <thead>
                <tr>
                  <th>事项</th>
                  <th style={{ minWidth: 90 }}>工时code</th>
                  {exportCols.map((d) => (
                    <th key={d} className={d === todayStr ? 'today-col' : ''}>{d.slice(8)}</th>
                  ))}
                  <th>合计</th>
                </tr>
              </thead>
              <tbody>
                {sheet.rows.map((r) => {
                  const code = resolveRowTimesheetCode(r, requirements, overrides.rowCodes)
                  return (
                    <tr key={r.label}>
                      <td className="lbl-cell">
                        {r.label}
                        {r.project && <span className="proj-sub">{r.project}</span>}
                      </td>
                      <td className="code-cell" onClick={(e) => e.stopPropagation()}>
                        {r.label === '休假' ? (
                          <span title="休假行固定 code">休假</span>
                        ) : (
                          <WbSelect
                            size="sm"
                            value={code}
                            onChange={(v) => setRowTimesheetCode(r, v)}
                            options={codeSelectOptions(userCodes)}
                            placeholder="⚠ 未绑定"
                            clearable
                            ariaLabel={`${r.label} 的工时code`}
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
                  <td className="lbl-cell">合计</td>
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

/** 上一个月（跨年处理） */
function prevMonth(year: number, month: number): { year: number; month: number } {
  return month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 }
}

/** 下一个月（跨年处理） */
function nextMonth(year: number, month: number): { year: number; month: number } {
  return month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 }
}

/** 中文星期几 */
function WEEKDAY_CN(d: Date): string {
  return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()]
}
