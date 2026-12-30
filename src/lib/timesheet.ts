/**
 * 工时月报纯函数库：从待办 + 需求推导每月工时底稿。
 * 口径（经用户确认 2026-11-25/26，2026-11-26 补充时点与上线口径）：
 *  - 一天默认 8h；每个工作日（排除周末/法定节假日，含调休上班日）都算工时
 *  - 区间/智能推导只回算今天以前的日期：今天只按实际完成待办推导（无待办留空），
 *    未来日不推导、不进空白漏记提醒；手动指定归属 / 休假标记不受时点限制
 *  - 已上线需求不参与上线日之后的区间/智能推导（上线日当天及以前仍可归）；
 *    当天所有候选需求均已上线时留空，进空白清单标红提醒补记
 *  - 过去日期：当天有完成待办 → 按待办关联需求归属；未关联的先回退开发区间推导，
 *    区间也对不上时智能选一个最近需求归属（当天标 smart，UI 提示可手动改）
 *  - 过去日期无待办记录 → 落在某需求 devStartTime~devEndTime 开发区间内则归该需求，多需求平摊；
 *    区间也没命中时同样智能选一个最近需求归属（标 smart），需求列表为空才留空标红提醒补记
 *  - 手动指定归属 / 休假 / 改时数 / 手动条目走 overrides（仅 localStorage，不进同步协议）
 *  - 手动模式（autoDerive=false，UI 开关控制）：不跑待办/区间/智能推导，每天由用户自己添加
 *    条目（一天多条、各带时长、可关联需求或自由文本）；手动条目日不受时点限制
 *  - 周末/法定节假日加班：overtime 标记（半天 4h / 一天 8h 额度）+ 手动条目，结构同手动条目日；
 *    只在 weekend/holiday 生效，不受 autoDerive 影响；不加班不推导、不进空白提醒
 *  - 永不出现「杂项」：仅当连一个可选需求都没有时才兜底「未关联待办」
 */
import { format, parseISO } from 'date-fns'
import type { Requirement, TodoItem } from '../types'
import { holidayDataOf } from './holidays'
import { projectTypeOf, VACATION_CODE, type TimesheetCodeDef } from './timesheetCodes'

export type DayType = 'workday' | 'weekend' | 'holiday' | 'makeup'

/** 一天的工时条目 */
export interface TimesheetEntry {
  /** 汇总行键：需求名 / 未关联待办 / 休假 */
  label: string
  /** 项目名（可空） */
  project?: string
  /** 关联需求 id（兜底行/休假无） */
  reqId?: string
  /** 来源：todo=完成待办推导 / range=开发区间推导 / manual=手动指定 / rest=休假 / overtime=加班 */
  source: 'todo' | 'range' | 'manual' | 'rest' | 'overtime'
  hours: number
}

/** 一个月中的一天 */
export interface TimesheetDay {
  date: string
  dayType: DayType
  holidayName: string | null
  entries: TimesheetEntry[]
  /** 智能推导标记：当天有未关联待办且区间对不上，归属是猜的，UI 提示可手动改 */
  smart?: boolean
}

/** 汇总行类型：work=工作行（需求行或手工事项）/ rest=休假行 / unlinked=未关联待办兜底行 */
export type TimesheetRowKind = 'work' | 'rest' | 'unlinked'

/** 休假行的固定 label（数据/导出口径，不随界面语言变化） */
export const REST_LABEL = '休假'
/** 未关联待办兜底行的固定 label */
export const UNLINKED_LABEL = '未关联待办'

/** 由条目派生汇总行的稳定身份（id + 类型），避免逻辑依赖显示文案 */
function rowIdentityOf(e: TimesheetEntry): { id: string; kind: TimesheetRowKind } {
  if (e.source === 'rest' || e.label === REST_LABEL) return { id: 'rest', kind: 'rest' }
  if (!e.reqId && e.label === UNLINKED_LABEL) return { id: 'unlinked', kind: 'unlinked' }
  return { id: e.reqId ? `req:${e.reqId}` : `label:${e.label}`, kind: 'work' }
}

/** 汇总行：某「需求（项目）」整月的每日工时 */
export interface TimesheetRow {
  /**
   * 稳定行标识：作 React key 与跨语言逻辑判断依据。
   * 不随显示文案变化 —— 即便未来把「休假」翻成 Vacation，逻辑仍认 id/kind。
   */
  id: string
  /** 行类型：休假/未关联兜底行不要靠 label 文本判断 */
  kind: TimesheetRowKind
  /** 显示/导出用名称：需求行=需求名，休假行=『休假』，兜底行=『未关联待办』 */
  label: string
  project?: string
  reqId?: string
  /** key = yyyy-MM-dd（仅工作日），value = 小时 */
  perDay: Record<string, number>
  total: number
}

/** 手动微调（仅存 localStorage，不跨端同步） */
export interface TimesheetOverrides {
  /** 按日标记休全天（true = 8h 全归休假） */
  vacation: Record<string, boolean>
  /** 按日标记休半天（true = 休假 4h + 当天自动推导工作 4h） */
  vacationHalf: Record<string, boolean>
  /** 按 date+label 覆盖自动推导的小时数 */
  hours: Record<string, Record<string, number>>
  /** 按日手动指定归属需求（date → requirementId），指定后当天工时全归该需求 */
  attributions?: Record<string, string>
  /** 按日手动条目（一天多条、各带时长）：存在时当天只用这些条目，跳过一切自动推导 */
  manualEntries?: Record<string, ManualEntry[]>
  /** 进半休前的条目快照（退出半休时精确还原） */
  manualEntriesBeforeHalf?: Record<string, ManualEntry[]>
  /** 行级工时code覆盖（行名 → code）：无关联需求的手工行选 code 存这里（当月有效） */
  rowCodes?: Record<string, string>
  /** 周末/法定节假日加班（date → 标记 + 条目），仅 weekend/holiday 生效 */
  overtime?: Record<string, OvertimeDay>
}

/** 手动条目：关联需求（reqId）或自由文本事项（label），hours 用户自定 */
export interface ManualEntry {
  reqId?: string
  label: string
  hours: number
  /** 用户手动改过时长：后续增删其他条目时不再自动平分（避免覆盖手填数字） */
  fixed?: boolean
}

/** 周末/法定节假日加班日：半天=4h 额度 / 一天=8h 额度；entries 为加班事项（同手动条目） */
export interface OvertimeDay {
  mode: 'half' | 'full'
  entries: ManualEntry[]
}

export const EMPTY_OVERRIDES: TimesheetOverrides = {
  vacation: {},
  vacationHalf: {},
  hours: {},
  attributions: {},
  manualEntries: {},
  manualEntriesBeforeHalf: {},
  overtime: {},
}

/** 本地时区 yyyy-MM-dd（completedAt 是完整 ISO，需归日避免 UTC 偏移） */
function toDateStr(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

/** ISO 串 → yyyy-MM-dd，解析失败返回 null */
function isoToDateStr(iso: string | null | undefined): string | null {
  if (!iso) return null
  try {
    return toDateStr(parseISO(iso))
  } catch {
    return null
  }
}

/** 判断某天类型：节假日 / 调休上班 / 周末 / 工作日 */
export function dayTypeOf(dateStr: string, year = Number(dateStr.slice(0, 4))): DayType {
  const data = holidayDataOf(year)
  if (data.holidays.includes(dateStr)) return 'holiday'
  if (data.makeupWorkdays.includes(dateStr)) return 'makeup'
  const d = new Date(dateStr + 'T00:00:00')
  const wd = d.getDay()
  return wd === 0 || wd === 6 ? 'weekend' : 'workday'
}

/** 列出整月每天（含前后补齐到整周的部分不在此处理，UI 层自行补） */
export function monthDayList(year: number, month: number): { date: string; dayType: DayType; holidayName: string | null }[] {
  const data = holidayDataOf(year)
  const days: { date: string; dayType: DayType; holidayName: string | null }[] = []
  const d = new Date(year, month - 1, 1)
  while (d.getMonth() === month - 1) {
    const date = toDateStr(d)
    const dayType = dayTypeOf(date, year)
    days.push({ date, dayType, holidayName: data.names[date] ?? null })
    d.setDate(d.getDate() + 1)
  }
  return days
}

/** 当月最后一个工作日（月底提醒用），无工作日返回 null */
export function lastWorkdayOfMonth(year: number, month: number): string | null {
  const list = monthDayList(year, month).filter((x) => x.dayType === 'workday' || x.dayType === 'makeup')
  return list.length ? list[list.length - 1].date : null
}

/** 把 total 小时按份数平摊：0.5h 粒度，尾差给最后一份（大差不差口径） */
export function splitHours(n: number, total = 8): number[] {
  if (n <= 0) return []
  if (n === 1) return [total]
  const base = Math.floor((total / n) * 2) / 2
  const out = Array.from({ length: n }, () => base)
  out[n - 1] = Math.round((total - base * (n - 1)) * 10) / 10
  return out
}

/** 智能选需求：开发区间边界距 date 最近者（同距取先）；无有效区间时取第一个需求，都没有返回 null */
function pickSmartReq(
  devRanges: { req: Requirement; start: string; end: string }[],
  reqs: Requirement[],
  date: string,
): Requirement | null {
  if (devRanges.length > 0) {
    const t = new Date(date + 'T00:00:00').getTime()
    let best = devRanges[0]
    let bestDist = Infinity
    for (const x of devRanges) {
      const s = new Date(x.start + 'T00:00:00').getTime()
      const e = new Date(x.end + 'T00:00:00').getTime()
      const dist = t < s ? s - t : t > e ? t - e : 0
      if (dist < bestDist) {
        bestDist = dist
        best = x
      }
    }
    return best.req
  }
  return reqs.length > 0 ? reqs[0] : null
}

/**
 * 手动条目总时长按比例调整到 total（进半休 4h / 退出半休还原 8h 用）：
 * 0.5h 粒度舍入、尾差给最后一个非零项。
 */
export function scaleManualEntries(list: ManualEntry[], total: number): ManualEntry[] {
  const valid = list.filter((m) => m.reqId || m.label.trim())
  const sum = valid.reduce((s, m) => s + m.hours, 0)
  if (sum <= 0 || sum === total) return list.map((m) => ({ ...m }))
  const factor = total / sum
  const scaled = valid.map((m) => Math.round(m.hours * factor * 2) / 2)
  const drift = Math.round((total - scaled.reduce((s, h) => s + h, 0)) * 10) / 10
  for (let i = scaled.length - 1; i >= 0; i--) {
    if (scaled[i] > 0) {
      scaled[i] = Math.round((scaled[i] + drift) * 10) / 10
      break
    }
  }
  let vi = 0
  return list.map((m) => (m.reqId || m.label.trim() ? { ...m, hours: scaled[vi++] } : { ...m }))
}

/** 需求最早上线日（yyyy-MM-dd，多项目分批上线取最早），未上线返回 null */
function launchDateOf(r: Requirement): string | null {
  const cands: string[] = []
  const pub = isoToDateStr(r.publishTime)
  if (pub) cands.push(pub)
  for (const p of r.projects ?? []) {
    const d = isoToDateStr(p.publishedAt ?? null)
    if (d) cands.push(d)
  }
  return cands.length ? cands.sort()[0] : null
}

/**
 * 构建整月工时底稿：每天推导条目 + 汇总行 + 空白工作日清单。
 * 休全天覆盖全部自动条目；休半天把自动推导压缩到 4h，其余 4h 归休假。
 * overrides.attributions 指定归属后当天工时全归该需求（优先级最高）。
 * overrides.hours 仅在同名条目已存在时生效（改时数），不凭空造条目。
 * overrides.manualEntries 存在时当天只用手动条目（不受时点限制），跳过一切自动推导。
 * overrides.overtime 存在时周末/法定节假日按加班条目产出（source=overtime），不受 autoDerive 影响。
 * autoDerive=false（手动模式）时全天不跑待办/区间/智能推导，只认手动条目/归属指定/休假。
 * today 缺省取本地当天；区间/智能推导只对今天以前的日期生效，已上线需求不参与上线后的推导。
 */
export function buildMonthTimesheet(
  todos: TodoItem[],
  requirements: Requirement[],
  year: number,
  month: number,
  overrides: TimesheetOverrides = EMPTY_OVERRIDES,
  today?: string,
  autoDerive = true,
): { days: TimesheetDay[]; rows: TimesheetRow[]; totalHours: number; emptyWorkdays: string[] } {
  const todayStr = today ?? toDateStr(new Date())
  const reqMap = new Map(requirements.filter((r) => !r.deletedAt).map((r) => [r.id, r]))
  const reqList = [...reqMap.values()]

  // 需求开发区间 → 日期串（闭区间），解析失败的需求跳过区间推导
  const devRanges: { req: Requirement; start: string; end: string }[] = []
  for (const r of reqMap.values()) {
    const start = isoToDateStr(r.devStartTime)
    const end = isoToDateStr(r.devEndTime)
    if (start && end && start <= end) devRanges.push({ req: r, start, end })
  }

  // 需求最早上线日：上线日之后的日期不再把该需求当推导候选（上线当天及以前仍可归）
  const launchById = new Map<string, string | null>()
  for (const r of reqList) launchById.set(r.id, launchDateOf(r))
  const isLaunchedBefore = (reqId: string, date: string): boolean => {
    const ld = launchById.get(reqId)
    return ld != null && ld < date
  }

  // 每天完成的待办：关联的按 label 归组；未关联的只记「这天有」，归属延后到区间/智能推导
  const todosByDay = new Map<string, Map<string, { label: string; reqId?: string; project?: string }>>()
  const unlinkedDays = new Set<string>()
  for (const t of todos) {
    if (t.done === false || t.deletedAt) continue
    let day: string | null
    try {
      day = t.completedAt ? format(parseISO(t.completedAt), 'yyyy-MM-dd') : t.date
    } catch {
      day = t.date
    }
    if (!day) continue
    const req = t.requirementId ? reqMap.get(t.requirementId) : undefined
    if (req) {
      const map = todosByDay.get(day) ?? new Map()
      map.set(req.name, { label: req.name, reqId: req.id, project: req.projects?.[0]?.project })
      todosByDay.set(day, map)
    } else {
      unlinkedDays.add(day)
    }
  }

  const days: TimesheetDay[] = monthDayList(year, month).map(({ date, dayType, holidayName }) => {
    const entries: TimesheetEntry[] = []
    let smart = false
    const isVacFull = !!overrides.vacation[date]
    const isVacHalf = !isVacFull && !!overrides.vacationHalf[date]
    const manualList = overrides.manualEntries?.[date]
    const isWorkdayKind = dayType === 'workday' || dayType === 'makeup'
    // 加班标记只在周末/法定节假日生效（调休上班日按正常工作日走）
    const ot = !isWorkdayKind ? overrides.overtime?.[date] : undefined
    if (isVacFull) {
      // 休全天：8h 全归休假，覆盖一切工作条目
      entries.push({ label: REST_LABEL, source: 'rest', hours: 8 })
    } else if (ot) {
      // 周末/法定节假日加班：只认加班条目（时长以存储值为准，半天/一天的额度改写在 UI 切换时完成）
      for (const m of ot.entries) {
        const req = m.reqId ? reqMap.get(m.reqId) : undefined
        if (!req && !m.label.trim()) continue
        entries.push({
          label: req ? req.name : m.label,
          reqId: req?.id,
          project: req?.projects?.[0]?.project,
          source: 'overtime',
          hours: m.hours,
        })
      }
    } else if (manualList && manualList.length > 0) {
      // 手动条目日：只用手动条目（时长以存储值为准，半休压缩在 UI 切换休假时改写），跳过一切自动推导
      for (const m of manualList) {
        const req = m.reqId ? reqMap.get(m.reqId) : undefined
        // 未关联需求且事项名为空的占位行不产出条目
        if (!req && !m.label.trim()) continue
        entries.push({
          label: req ? req.name : m.label,
          reqId: req?.id,
          project: req?.projects?.[0]?.project,
          source: 'manual',
          hours: m.hours,
        })
      }
      if (isVacHalf) entries.push({ label: REST_LABEL, source: 'rest', hours: 4 })
    } else if (isWorkdayKind) {
      const workHours = isVacHalf ? 4 : 8
      // 手动指定归属优先级最高：当天工时全归该需求（可给空白日补记）
      const attrId = overrides.attributions?.[date]
      const attrReq = attrId ? reqMap.get(attrId) : undefined
      if (attrReq) {
        entries.push({
          label: attrReq.name,
          reqId: attrReq.id,
          project: attrReq.projects?.[0]?.project,
          source: 'manual',
          hours: workHours,
        })
      } else {
        const targets = new Map<string, { label: string; reqId?: string; project?: string }>()
        let fromTodos = false
        if (autoDerive) {
          fromTodos = todosByDay.get(date) != null || unlinkedDays.has(date)
          for (const [k, v] of todosByDay.get(date) ?? []) targets.set(k, v)
          // 区间回退：只回算今天以前的日期（今天只认实际待办，未来日不推导），
          // 且当天有未关联待办，或压根没有已关联待办覆盖时才走推导
          if (date < todayStr && (unlinkedDays.has(date) || targets.size === 0)) {
            // 候选资格：上线日之后不参与；需求创建日之前也不参与（如 12-01 建的需求不能推到 11 月）
            const existed = (r: Requirement) => (r.createdAt ?? '').slice(0, 10) <= date
            const hitable = devRanges.filter((x) => !isLaunchedBefore(x.req.id, date) && existed(x.req))
            const hits = hitable.filter((x) => x.start <= date && date <= x.end)
            if (hits.length > 0) {
              for (const h of hits) {
                if (!targets.has(h.req.name))
                  targets.set(h.req.name, { label: h.req.name, reqId: h.req.id, project: h.req.projects?.[0]?.project })
              }
            } else {
              // 区间对不上 → 智能选最近需求兜底（无待办日同样适用，标 smart，UI 提示可手动改）；
              // 候选为空说明当天需求均已上线或尚未创建 → 留空进空白清单提醒补记，不硬猜
              const activeReqs = reqList.filter((r) => !isLaunchedBefore(r.id, date) && existed(r))
              const picked = pickSmartReq(hitable, activeReqs, date)
              if (picked) {
                if (!targets.has(picked.name))
                  targets.set(picked.name, { label: picked.name, reqId: picked.id, project: picked.projects?.[0]?.project })
                smart = true
              } else if (unlinkedDays.has(date) && targets.size === 0) {
                // 当天确有未关联待办但无任何可选需求 → 可读兜底标签；纯空白工作日保持留空（红圈提醒补记）
                targets.set('未关联待办', { label: '未关联待办' })
                smart = true
              }
            }
          }
        }
        if (targets.size > 0) {
          const items = [...targets.values()]
          const hours = splitHours(items.length, workHours)
          items.forEach((it, i) => entries.push({ ...it, source: fromTodos ? 'todo' : 'range', hours: hours[i] }))
        }
      }
      if (isVacHalf) entries.push({ label: REST_LABEL, source: 'rest', hours: 4 })
    } else if (isVacHalf) {
      // 周末/节假日标记半天休假：仅记 4h（不参与自动推导）
      entries.push({ label: REST_LABEL, source: 'rest', hours: 4 })
    }
    // 手动改时数覆盖（仅同名条目已存在时生效）
    for (const e of entries) {
      const ov = overrides.hours[date]?.[e.label]
      if (typeof ov === 'number' && ov >= 0) e.hours = ov
    }
    return smart ? { date, dayType, holidayName, entries, smart } : { date, dayType, holidayName, entries }
  })

  // 汇总行：按 label 聚合（既有口径不变），合计降序；休假最后
  // id/kind 在首次遇到该 label 的条目时派生，之后逻辑判断一律认 id/kind，不看 label 文本
  const rowMap = new Map<string, TimesheetRow>()
  for (const day of days) {
    for (const e of day.entries) {
      if (e.hours <= 0) continue
      const row =
        rowMap.get(e.label) ??
        {
          ...rowIdentityOf(e),
          label: e.label,
          project: e.project,
          reqId: e.reqId,
          perDay: {},
          total: 0,
        }
      row.perDay[day.date] = (row.perDay[day.date] ?? 0) + e.hours
      row.total = Math.round((row.total + e.hours) * 10) / 10
      rowMap.set(e.label, row)
    }
  }
  const rows = [...rowMap.values()].sort((a, b) => {
    // 休假行恒排最后；同组内按合计降序
    const rank = (r: TimesheetRow) => (r.kind === 'rest' ? 1 : 0)
    if (rank(a) !== rank(b)) return rank(a) - rank(b)
    return b.total - a.total
  })

  const totalHours = Math.round(rows.reduce((s, r) => s + r.total, 0) * 10) / 10
  // 空白漏记清单只统计今天以前的工作日：今天还没过完、未来日不提醒
  const emptyWorkdays = days
    .filter(
      (d) =>
        (d.dayType === 'workday' || d.dayType === 'makeup') &&
        d.entries.length === 0 &&
        d.date < todayStr,
    )
    .map((d) => d.date)

  return { days, rows, totalHours, emptyWorkdays }
}

/** 导出列：工作日 + 休假标记日（有休假记 8h 行，也占列） */
export function exportDates(days: TimesheetDay[]): string[] {
  return days
    .filter((d) => d.dayType === 'workday' || d.dayType === 'makeup' || d.entries.length > 0)
    .map((d) => d.date)
}

/** Tab 分隔文本（粘贴进 Excel 自动分列），列 = 各日，末列 = 当月合计 */
export function toTsv(rows: TimesheetRow[], dates: string[]): string {
  const head = ['事项', '项目', ...dates.map(shortDate), '合计']
  const lines = [head.join('\t')]
  for (const r of rows) {
    const cells = [
      r.label,
      r.project ?? '',
      ...dates.map((d) => (r.perDay[d] ? String(r.perDay[d]) : '')),
      String(r.total),
    ]
    lines.push(cells.join('\t'))
  }
  return lines.join('\n')
}

/** CSV（UTF-8 BOM 由调用方加，Excel 直接打开不乱码） */
export function toCsv(rows: TimesheetRow[], dates: string[]): string {
  return toTsv(rows, dates).replace(/\t/g, ',')
}

/**
 * 解析汇总行的工时code：休假行固定「休假」；有绑定的需求取 Requirement.timesheetCode，
 * 未绑定返回空串（汇总表标黄提示到需求表单补绑一次）。
 */
/** 找到行对应的需求：reqId 优先，未关联时按行名与需求名精确匹配回退（手输名称/未关联待办也能绑 code） */
export function findRowRequirement(row: TimesheetRow, requirements: Requirement[]): Requirement | undefined {
  const byId = row.reqId ? requirements.find((r) => r.id === row.reqId) : undefined
  if (byId) return byId
  return requirements.find((r) => !r.deletedAt && r.name === row.label)
}

/** 解析行的工时code：休假固定 > 需求绑定（reqId/行名匹配）> 行级覆盖（无需求手工行）> 空串 */
export function resolveRowTimesheetCode(row: TimesheetRow, requirements: Requirement[], rowCodes: Record<string, string> = {}): string {
  if (row.kind === 'rest') return VACATION_CODE
  return findRowRequirement(row, requirements)?.timesheetCode ?? rowCodes[row.label] ?? ''
}

/**
 * 信息列 TSV（粘贴进产研工时表，从 A 列起选首格整块贴）：
 * 事项 ⇥ 工时code ⇥ 项目类型 ⇥ 空工作类型占位 ⇥ 空姓名占位，共 5 列。
 * 不含日格（用「复制工时」另贴 G 列起），也不含 F 汇总列——该列是表格公式，粘贴空值也会被清掉。
 * 项目类型由 code 查字典表确定；休假行项目类型固定「休假」（表内口径，非字典的公共项目）；
 * 工作类型列留空——智能表格单选字段贴文本成纯标签还得手改，索性留空对齐列位。
 */
export function toInfoTsv(
  rows: TimesheetRow[],
  resolveCode: (row: TimesheetRow) => string,
  userCodes?: TimesheetCodeDef[],
): string {
  const lines: string[] = []
  for (const r of rows) {
    const isRest = r.kind === 'rest'
    const code = resolveCode(r)
    const cells = [r.label, code, isRest ? REST_LABEL : projectTypeOf(code, userCodes) ?? '', '', '']
    lines.push(cells.join('\t'))
  }
  return lines.join('\n')
}

/**
 * 纯工时区网格（粘贴进工时表日期区用）：无表头/无事项列/无合计，
 * 列 = 全月每一天（含周末节假日，空格子占位保证与工时表日期列对齐），行顺序与汇总表一致。
 */
export function toHoursGrid(rows: TimesheetRow[], allDates: string[]): string {
  return rows.map((r) => allDates.map((d) => (r.perDay[d] ? String(r.perDay[d]) : '')).join('\t')).join('\n')
}

/** MM/dd（导出列头） */
function shortDate(dateStr: string): string {
  return dateStr.slice(5).replace('-', '/')
}

/** 读取某月 overrides（localStorage，键按月隔离） */
export function loadOverrides(monthKey: string): TimesheetOverrides {
  try {
    const raw = localStorage.getItem(`dev-workbench:timesheet-overrides:${monthKey}`)
    if (!raw) return EMPTY_OVERRIDES
    const parsed = JSON.parse(raw) as Partial<TimesheetOverrides>
    return {
      vacation: parsed.vacation ?? {},
      vacationHalf: parsed.vacationHalf ?? {},
      hours: parsed.hours ?? {},
      attributions: parsed.attributions ?? {},
      manualEntries: parsed.manualEntries ?? {},
      manualEntriesBeforeHalf: parsed.manualEntriesBeforeHalf ?? {},
      rowCodes: parsed.rowCodes ?? {},
      overtime: parsed.overtime ?? {},
    }
  } catch {
    return EMPTY_OVERRIDES
  }
}

/** 保存某月 overrides */
export function saveOverrides(monthKey: string, ov: TimesheetOverrides): void {
  try {
    localStorage.setItem(`dev-workbench:timesheet-overrides:${monthKey}`, JSON.stringify(ov))
  } catch {
    /* 存储满/禁用：静默，UI 层不依赖它也能用 */
  }
}

/** 自动推导开关（按月存储）：Record<yyyy-MM, boolean>，缺省开 */
const AUTO_DERIVES_KEY = 'dev-workbench:timesheet-auto-derives'
/** 旧版全局开关键（单值），迁移用 */
const LEGACY_AUTO_DERIVE_KEY = 'dev-workbench:timesheet-auto-derive'

/** 读取各月自动推导开关状态；旧版全局关过的值迁移到当前月（其余月份缺省开） */
export function loadAutoDerives(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(AUTO_DERIVES_KEY)
    const map = raw ? (JSON.parse(raw) as Record<string, boolean>) : {}
    // 一次性迁移：旧全局键若为关，只把它落到「迁移时的当前月」，历史月份保持开
    if (localStorage.getItem(LEGACY_AUTO_DERIVE_KEY) === '0') {
      const nowKey = new Date().toISOString().slice(0, 7)
      if (!(nowKey in map)) map[nowKey] = false
      localStorage.removeItem(LEGACY_AUTO_DERIVE_KEY)
      localStorage.setItem(AUTO_DERIVES_KEY, JSON.stringify(map))
    }
    return map
  } catch {
    return {}
  }
}

/** 写入某月自动推导开关 */
export function saveAutoDerive(monthKey: string, on: boolean): void {
  try {
    const map = loadAutoDerives()
    if (on) delete map[monthKey]
    else map[monthKey] = false
    localStorage.setItem(AUTO_DERIVES_KEY, JSON.stringify(map))
  } catch {
    /* 静默 */
  }
}

/** 某月自动推导是否开启（缺省开） */
export function autoDeriveOn(map: Record<string, boolean>, monthKey: string): boolean {
  return map[monthKey] !== false
}

/**
 * 某日是否算「已录工时」（每日提醒口径，用户 2026-12-01 定）：
 * 有任意工作条目（手动 / 待办 / 归属，不看自动推导开关），或标记休全天；只有休半天不算。
 */
export function isDayFilled(day: TimesheetDay | undefined, vacationFull: boolean): boolean {
  if (vacationFull) return true
  return !!day && day.entries.some((e) => e.source !== 'rest')
}

/** 从 from 起 days 天内的休息日（周末 + 法定节假日，调休上班日不算），供服务端提醒脚本跳过 */
export function listRestDays(from: string, days: number): string[] {
  const out: string[] = []
  const d = parseISO(`${from}T00:00:00`)
  for (let i = 0; i < days; i++) {
    const date = format(d, 'yyyy-MM-dd')
    const t = dayTypeOf(date)
    if (t === 'weekend' || t === 'holiday') out.push(date)
    d.setDate(d.getDate() + 1)
  }
  return out
}
