import { describe, expect, it } from 'vitest'
import { dayTypeOf, lastWorkdayOfMonth, monthDayList, splitHours, buildMonthTimesheet, scaleManualEntries, toTsv, toHoursGrid, exportDates, EMPTY_OVERRIDES, isDayFilled, listRestDays, resolveRowTimesheetCode, findRowRequirement, toInfoTsv, REST_LABEL, UNLINKED_LABEL, type TimesheetRow } from './timesheet'
import { projectTypeOf, TIMESHEET_CODES } from './timesheetCodes'
import type { Requirement, TodoItem } from '../types'

/** 模拟「整月已过完」的历史月视角：区间/智能推导对全月生效 */
const TS_TODAY = '2027-01-01'

function mkTodo(p: Partial<TodoItem>): TodoItem {
  return {
    id: p.id ?? 't1',
    content: p.content ?? '干活',
    date: p.date ?? '2026-12-01',
    done: p.done ?? true,
    completedAt: p.completedAt,
    requirementId: p.requirementId,
    createdAt: p.createdAt ?? '2026-12-01T09:00:00',
    deletedAt: p.deletedAt,
  }
}

function mkReq(p: Partial<Requirement>): Requirement {
  return {
    id: p.id ?? 'r1',
    name: p.name ?? '快手年度账单',
    project: p.project ?? 'ks',
    publishModule: '',
    projects: p.projects ?? [{ project: 'ks', publishModule: '' }],
    branch: '',
    status: p.status ?? 'developing',
    createdAt: p.createdAt ?? '2026-11-01T09:00:00',
    devStartTime: p.devStartTime ?? null,
    devEndTime: p.devEndTime ?? null,
    testTime: null,
    publishTime: p.publishTime ?? null,
    remark: '',
    timesheetCode: p.timesheetCode,
    updatedAt: '2026-11-01T09:00:00',
  }
}

describe('holidays 2026', () => {
  it('法定节假日为 holiday，调休周六为 makeup，普通周六为 weekend', () => {
    expect(dayTypeOf('2026-01-01')).toBe('holiday')
    expect(dayTypeOf('2026-02-17')).toBe('holiday') // 春节正月初一
    expect(dayTypeOf('2026-02-14')).toBe('makeup') // 春节调休上班
    expect(dayTypeOf('2026-02-21')).toBe('holiday') // 春节假期内的周六
    expect(dayTypeOf('2026-12-05')).toBe('weekend') // 普通周六
    expect(dayTypeOf('2026-12-02')).toBe('workday')
  })

  it('2026-12 月历只有工作日/周末（无节假日数据年份按周末兜底）', () => {
    const days = monthDayList(2026, 12)
    expect(days).toHaveLength(31)
    expect(days.filter((d) => d.dayType === 'workday')).toHaveLength(23)
  })

  it('2027 无官方数据时按周末兜底', () => {
    expect(dayTypeOf('2027-02-17')).toBe('workday') // 周三
    expect(dayTypeOf('2027-02-20')).toBe('weekend') // 周六
  })

  it('月底最后一个工作日', () => {
    expect(lastWorkdayOfMonth(2026, 11)).toBe('2026-11-30') // 周一
    expect(lastWorkdayOfMonth(2026, 10)).toBe('2026-10-30') // 10/31 是周六
  })
})

describe('splitHours', () => {
  it('单份 8h，两份 4/4，三份 2.5/2.5/3', () => {
    expect(splitHours(1)).toEqual([8])
    expect(splitHours(2)).toEqual([4, 4])
    expect(splitHours(3)).toEqual([2.5, 2.5, 3])
  })
})

/** 测试共用需求（跨 describe 使用） */
const reqA = mkReq({ id: 'rA', name: '需求A', project: 'ks' })

describe('buildMonthTimesheet', () => {
  it('当天完成待办 → 按关联需求归属；未关联且无区间时智能归到可选需求（标 smart）', () => {
    const todos = [
      mkTodo({ id: 't1', requirementId: 'rA', completedAt: '2026-12-01T10:00:00' }),
      mkTodo({ id: 't2', completedAt: '2026-12-01T16:00:00' }),
    ]
    const { days, rows } = buildMonthTimesheet(todos, [reqA], 2026, 12, EMPTY_OVERRIDES, TS_TODAY)
    const d1 = days.find((d) => d.date === '2026-12-01')!
    // 未关联待办智能归到 reqA，与已关联的去重合并成一条
    expect(d1.entries).toEqual([{ label: '需求A', reqId: 'rA', project: 'ks', source: 'todo', hours: 8 }])
    expect(d1.smart).toBe(true)
    expect(rows.find((r) => r.label === '需求A')!.perDay['2026-12-01']).toBe(8)
  })

  it('未关联待办先回退开发区间推导，命中则不算智能（smart 缺省）', () => {
    const reqs = [mkReq({ id: 'rA', name: '需求A', devStartTime: '2026-12-01T00:00:00', devEndTime: '2026-12-05T00:00:00' })]
    const todos = [mkTodo({ id: 't1', completedAt: '2026-12-02T10:00:00' })]
    const { days } = buildMonthTimesheet(todos, reqs, 2026, 12, EMPTY_OVERRIDES, TS_TODAY)
    const d2 = days.find((d) => d.date === '2026-12-02')!
    expect(d2.entries).toEqual([{ label: '需求A', reqId: 'rA', project: 'ks', source: 'todo', hours: 8 }])
    expect(d2.smart).toBeUndefined()
  })

  it('区间对不上 → 智能选区间边界最近的需求', () => {
    const reqs = [
      mkReq({ id: 'rA', name: '需求A', devStartTime: '2026-12-01T00:00:00', devEndTime: '2026-12-05T00:00:00' }),
      mkReq({ id: 'rB', name: '需求B', devStartTime: '2026-12-10T00:00:00', devEndTime: '2026-12-20T00:00:00' }),
    ]
    const todos = [mkTodo({ id: 't1', completedAt: '2026-12-08T10:00:00' })] // 距 B 开头 2 天、A 结尾 3 天
    const { days } = buildMonthTimesheet(todos, reqs, 2026, 12, EMPTY_OVERRIDES, TS_TODAY)
    const d8 = days.find((d) => d.date === '2026-12-08')!
    expect(d8.entries).toEqual([{ label: '需求B', reqId: 'rB', project: 'ks', source: 'todo', hours: 8 }])
    expect(d8.smart).toBe(true)
  })

  it('手动指定归属：当天工时全归该需求（source=manual），智能提示消失', () => {
    const reqs = [
      mkReq({ id: 'rA', name: '需求A' }),
      mkReq({ id: 'rB', name: '需求B', project: 'zfl', projects: [{ project: 'zfl', publishModule: '' }] }),
    ]
    const todos = [mkTodo({ id: 't1', completedAt: '2026-12-01T10:00:00' })] // 本会智能归 A
    const { days, rows } = buildMonthTimesheet(todos, reqs, 2026, 12, {
      vacation: {},
      vacationHalf: {},
      hours: {},
      attributions: { '2026-12-01': 'rB' },
    }, TS_TODAY)
    const d1 = days.find((d) => d.date === '2026-12-01')!
    expect(d1.entries).toEqual([{ label: '需求B', reqId: 'rB', project: 'zfl', source: 'manual', hours: 8 }])
    expect(d1.smart).toBeUndefined()
    expect(rows.find((r) => r.label === '需求B')!.total).toBe(8)
    const rowA = rows.find((r) => r.label === '需求A')!
    expect(rowA.total).toBe(8 * 22) // 其余 22 个工作日智能归 A（2026-12 共 23 个工作日）
    expect(rowA.perDay['2026-12-01']).toBeUndefined()
  })

  it('手动指定归属可给空白工作日补记', () => {
    const reqs = [mkReq({ id: 'rA', name: '需求A' })]
    const { days, emptyWorkdays } = buildMonthTimesheet([], reqs, 2026, 12, {
      vacation: {},
      vacationHalf: {},
      hours: {},
      attributions: { '2026-12-02': 'rA' },
    }, TS_TODAY)
    const d2 = days.find((d) => d.date === '2026-12-02')!
    expect(d2.entries).toEqual([{ label: '需求A', reqId: 'rA', project: 'ks', source: 'manual', hours: 8 }])
    expect(emptyWorkdays).not.toContain('2026-12-02')
  })

  it('连一个可选需求都没有时才兜底「未关联待办」', () => {
    const todos = [mkTodo({ id: 't1', completedAt: '2026-12-01T10:00:00' })]
    const { days } = buildMonthTimesheet(todos, [], 2026, 12, EMPTY_OVERRIDES, TS_TODAY)
    const d1 = days.find((d) => d.date === '2026-12-01')!
    expect(d1.entries.map((e) => e.label)).toEqual(['未关联待办'])
    expect(d1.smart).toBe(true)
  })

  it('无待办时走需求开发区间推导；区间重叠平摊', () => {
    const reqs = [
      mkReq({ id: 'rA', name: '需求A', devStartTime: '2026-12-01T00:00:00', devEndTime: '2026-12-10T00:00:00' }),
      mkReq({ id: 'rB', name: '需求B', devStartTime: '2026-12-05T00:00:00', devEndTime: '2026-12-20T00:00:00' }),
    ]
    const { days } = buildMonthTimesheet([], reqs, 2026, 12, EMPTY_OVERRIDES, TS_TODAY)
    const d1 = days.find((d) => d.date === '2026-12-01')!
    expect(d1.entries.map((e) => [e.label, e.hours])).toEqual([['需求A', 8]])
    const d7 = days.find((d) => d.date === '2026-12-07')! // 两区间重叠且是周一
    expect(d7.entries.map((e) => [e.label, e.hours])).toEqual([['需求A', 4], ['需求B', 4]])
  })

  it('待办优先于区间推导（已关联需求的待办不被区间覆盖）', () => {
    const reqs = [
      mkReq({ id: 'rA', name: '需求A', devStartTime: '2026-12-01T00:00:00', devEndTime: '2026-12-05T00:00:00' }),
      mkReq({ id: 'rB', name: '需求B' }),
    ]
    const todos = [mkTodo({ id: 't1', requirementId: 'rB', completedAt: '2026-12-02T10:00:00' })]
    const { days } = buildMonthTimesheet(todos, reqs, 2026, 12, EMPTY_OVERRIDES, TS_TODAY)
    const d2 = days.find((d) => d.date === '2026-12-02')!
    expect(d2.entries).toEqual([{ label: '需求B', reqId: 'rB', project: 'ks', source: 'todo', hours: 8 }])
  })

  it('休假覆盖自动条目', () => {
    const todos = [mkTodo({ id: 't1', requirementId: 'rA', completedAt: '2026-12-01T10:00:00' })]
    const { days } = buildMonthTimesheet(todos, [reqA], 2026, 12, { vacation: { '2026-12-01': true }, vacationHalf: {}, hours: {} }, TS_TODAY)
    const d1 = days.find((d) => d.date === '2026-12-01')!
    expect(d1.entries).toEqual([{ label: '休假', source: 'rest', hours: 8 }])
  })

  it('休半天：自动推导压缩到 4h + 休假 4h，整天仍凑满 8h', () => {
    const todos = [
      mkTodo({ id: 't1', requirementId: 'rA', completedAt: '2026-12-01T10:00:00' }),
      mkTodo({ id: 't2', requirementId: 'rA', completedAt: '2026-12-01T16:00:00' }),
    ]
    const { days } = buildMonthTimesheet(todos, [reqA], 2026, 12, {
      vacation: {},
      vacationHalf: { '2026-12-01': true },
      hours: {},
    }, TS_TODAY)
    const d1 = days.find((d) => d.date === '2026-12-01')!
    // 两条待办同属一个需求 → 需求 4h + 休假 4h
    expect(d1.entries).toEqual([
      { label: '需求A', reqId: 'rA', project: 'ks', source: 'todo', hours: 4 },
      { label: '休假', source: 'rest', hours: 4 },
    ])
  })

  it('休半天且当天无工作记录：智能归 4h + 休假 4h', () => {
    const { days } = buildMonthTimesheet([], [reqA], 2026, 12, {
      vacation: {},
      vacationHalf: { '2026-12-02': true },
      hours: {},
    }, TS_TODAY)
    const d2 = days.find((d) => d.date === '2026-12-02')!
    expect(d2.entries).toEqual([
      { label: '需求A', reqId: 'rA', project: 'ks', source: 'range', hours: 4 },
      { label: '休假', source: 'rest', hours: 4 },
    ])
  })

  it('手动改时数覆盖自动值', () => {
    const todos = [mkTodo({ id: 't1', requirementId: 'rA', completedAt: '2026-12-01T10:00:00' })]
    const { rows } = buildMonthTimesheet(todos, [reqA], 2026, 12, {
      vacation: {},
      vacationHalf: {},
      hours: { '2026-12-01': { 需求A: 6 } },
    }, TS_TODAY)
    expect(rows.find((r) => r.label === '需求A')!.perDay['2026-12-01']).toBe(6)
  })

  it('需求非空时工作日不留空（智能推导兜底），需求为空才进空白清单', () => {
    const reqs = [mkReq({ id: 'rA', name: '需求A', devStartTime: '2026-12-07T00:00:00', devEndTime: '2026-12-07T00:00:00' })]
    const { days, emptyWorkdays } = buildMonthTimesheet([], reqs, 2026, 12, EMPTY_OVERRIDES, TS_TODAY)
    expect(emptyWorkdays).not.toContain('2026-12-01') // 无待办无区间 → 智能归需求A
    const d1 = days.find((d) => d.date === '2026-12-01')!
    expect(d1.entries.map((e) => e.label)).toEqual(['需求A'])
    expect(d1.smart).toBe(true)
    expect(emptyWorkdays).not.toContain('2026-12-05') // 周六
    expect(emptyWorkdays).not.toContain('2026-12-06') // 周日
    expect(emptyWorkdays).not.toContain('2026-12-07') // 有区间命中（非智能）
    const none = buildMonthTimesheet([], [], 2026, 12, EMPTY_OVERRIDES, TS_TODAY)
    expect(none.emptyWorkdays).toContain('2026-12-01') // 无任何需求才留空提醒补记
  })

  it('删除的待办（墓碑）不计；completedAt 缺失回退 date 字段', () => {
    const todos = [
      mkTodo({ id: 't1', deletedAt: '2026-12-01T11:00:00', completedAt: '2026-12-01T10:00:00' }),
      mkTodo({ id: 't2', completedAt: undefined, date: '2026-12-02' }),
    ]
    const { days } = buildMonthTimesheet(todos, [], 2026, 12, EMPTY_OVERRIDES, TS_TODAY)
    expect(days.find((d) => d.date === '2026-12-01')!.entries).toHaveLength(0)
    expect(days.find((d) => d.date === '2026-12-02')!.entries.map((e) => e.label)).toEqual(['未关联待办'])
  })

  it('复制/导出内容不含智能推导提示文案（只有需求名与工时数字）', () => {
    const reqs = [mkReq({ id: 'rA', name: '需求A' })]
    const todos = [mkTodo({ id: 't1', completedAt: '2026-12-01T10:00:00' })] // 智能归 A
    const { days, rows } = buildMonthTimesheet(todos, reqs, 2026, 12, EMPTY_OVERRIDES, TS_TODAY)
    expect(days.find((d) => d.date === '2026-12-01')!.smart).toBe(true)
    const tsv = toTsv(rows, exportDates(days))
    expect(tsv).not.toContain('智能')
    expect(tsv).not.toContain('提示')
    expect(tsv).toContain('需求A')
    const allDates = monthDayList(2026, 12).map((d) => d.date)
    const grid = toHoursGrid(rows, allDates)
    expect(grid).not.toContain('智能')
    expect(grid.split('\n')[0].split('\t')[0]).toBe('8')
  })
})

describe('时点与上线口径（2026-11-26 用户反馈）', () => {
  const reqsRange = [mkReq({ id: 'rA', name: '需求A', devStartTime: '2026-12-01T00:00:00', devEndTime: '2026-12-10T00:00:00' })]

  it('未来工作日不自动推导、也不进空白漏记清单', () => {
    const { days, emptyWorkdays } = buildMonthTimesheet([], reqsRange, 2026, 12, EMPTY_OVERRIDES, '2026-12-03')
    const d4 = days.find((d) => d.date === '2026-12-04')! // 未来工作日（周五）
    expect(d4.entries).toEqual([])
    expect(d4.smart).toBeUndefined()
    expect(emptyWorkdays).not.toContain('2026-12-04')
    const d1 = days.find((d) => d.date === '2026-12-01')! // 过去日正常区间推导
    expect(d1.entries.map((e) => e.label)).toEqual(['需求A'])
    expect(emptyWorkdays).not.toContain('2026-12-01')
  })

  it('今天只认实际完成待办：区间命中也不推导，不算漏记', () => {
    const { days, emptyWorkdays } = buildMonthTimesheet([], reqsRange, 2026, 12, EMPTY_OVERRIDES, '2026-12-02')
    const d2 = days.find((d) => d.date === '2026-12-02')! // 今天，落在区间内
    expect(d2.entries).toEqual([])
    expect(d2.smart).toBeUndefined()
    expect(emptyWorkdays).not.toContain('2026-12-02')
    // 今天有完成待办则照常归属（真实数据）
    const todos = [mkTodo({ id: 't1', requirementId: 'rA', completedAt: '2026-12-02T10:00:00' })]
    const sheet2 = buildMonthTimesheet(todos, reqsRange, 2026, 12, EMPTY_OVERRIDES, '2026-12-02')
    const today = sheet2.days.find((d) => d.date === '2026-12-02')!
    expect(today.entries.map((e) => e.label)).toEqual(['需求A'])
    expect(today.smart).toBeUndefined()
  })

  it('手动指定归属 / 休假不受时点限制（未来日也可标记）', () => {
    const { days } = buildMonthTimesheet([], reqsRange, 2026, 12, {
      vacation: { '2026-12-05': true },
      vacationHalf: {},
      hours: {},
      attributions: { '2026-12-07': 'rA' },
    }, '2026-12-03')
    const d5 = days.find((d) => d.date === '2026-12-05')! // 未来周六标记休假
    expect(d5.entries).toEqual([{ label: '休假', source: 'rest', hours: 8 }])
    const d7 = days.find((d) => d.date === '2026-12-07')! // 未来周一手动归属
    expect(d7.entries).toEqual([{ label: '需求A', reqId: 'rA', project: 'ks', source: 'manual', hours: 8 }])
  })

  it('已上线需求不参与上线日之后的推导，全部候选已上线时留空提醒补记', () => {
    const pub = mkReq({
      id: 'rP',
      name: '已上线需求',
      status: 'published',
      devStartTime: '2026-12-01T00:00:00',
      devEndTime: '2026-12-05T00:00:00',
      publishTime: '2026-12-04T20:00:00', // 12-04（周五）上线
    })
    const { days, emptyWorkdays } = buildMonthTimesheet([], [pub], 2026, 12, EMPTY_OVERRIDES, TS_TODAY)
    // 上线日当天仍可归（区间命中）
    const d4 = days.find((d) => d.date === '2026-12-04')!
    expect(d4.entries.map((e) => e.label)).toEqual(['已上线需求'])
    // 上线次日（12-07 周一）：区间已过 + 已上线被剔出智能候选 → 留空标红
    const d7 = days.find((d) => d.date === '2026-12-07')!
    expect(d7.entries).toEqual([])
    expect(d7.smart).toBeUndefined()
    expect(emptyWorkdays).toContain('2026-12-07')
  })

  it('多项目分批上线取最早上线日作为剔除起点', () => {
    const pub = mkReq({
      id: 'rP',
      name: '分批上线',
      projects: [
        { project: 'a', publishModule: '', publishedAt: '2026-12-06T10:00:00' },
        { project: 'b', publishModule: '', publishedAt: null },
      ],
    })
    // 无区间：12-04（周五）无待办 → 智能候选包含未上线前日期的它
    const { days } = buildMonthTimesheet([], [pub], 2026, 12, EMPTY_OVERRIDES, TS_TODAY)
    const d4 = days.find((d) => d.date === '2026-12-04')!
    expect(d4.entries.map((e) => e.label)).toEqual(['分批上线'])
    expect(d4.smart).toBe(true)
    // 12-08（周二）在最早上线日 12-06 之后 → 不再被猜
    const d8 = days.find((d) => d.date === '2026-12-08')!
    expect(d8.entries).toEqual([])
    expect(d8.smart).toBeUndefined()
  })

  it('上线前日期的区间推导不受上线状态影响（历史月正常回算）', () => {
    const pub = mkReq({
      id: 'rP',
      name: '已上线需求',
      status: 'published',
      devStartTime: '2026-12-01T00:00:00',
      devEndTime: '2026-12-10T00:00:00',
      publishTime: '2026-12-11T20:00:00',
    })
    const { days } = buildMonthTimesheet([], [pub], 2026, 12, EMPTY_OVERRIDES, TS_TODAY)
    const d3 = days.find((d) => d.date === '2026-12-03')! // 上线前区间命中
    expect(d3.entries.map((e) => e.label)).toEqual(['已上线需求'])
    expect(d3.smart).toBeUndefined()
  })
})

describe('export', () => {
  it('TSV 含表头/合计列，导出列含工作日', () => {
    const todos = [mkTodo({ id: 't1', requirementId: 'rA', completedAt: '2026-12-01T10:00:00' })]
    const { days, rows } = buildMonthTimesheet(todos, [reqA], 2026, 12, EMPTY_OVERRIDES, TS_TODAY)
    const dates = exportDates(days)
    expect(dates[0]).toBe('2026-12-01')
    expect(dates).not.toContain('2026-12-05') // 周六不进导出列
    const tsv = toTsv(rows, dates)
    expect(tsv.split('\n')[0].startsWith('事项\t项目\t12/01\t12/02\t12/03\t12/04\t')).toBe(true)
    expect(tsv.split('\n')[0].endsWith('\t合计')).toBe(true)
    expect(tsv).toContain('需求A\tks\t8')
  })

  it('纯工时区网格：列=全月每天（周末空格子占位），无表头无合计', () => {
    const todos = [mkTodo({ id: 't1', requirementId: 'rA', completedAt: '2026-12-01T10:00:00' })]
    const { rows } = buildMonthTimesheet(todos, [reqA], 2026, 12, EMPTY_OVERRIDES, TS_TODAY)
    const allDates = monthDayList(2026, 12).map((d) => d.date)
    const grid = toHoursGrid(rows, allDates)
    const lines = grid.split('\n')
    expect(lines).toHaveLength(rows.length)
    // 12/1 是周二有 8h；12/5 周六空格子占位（列对齐用）
    const cells = lines[0].split('\t')
    expect(cells).toHaveLength(31)
    expect(cells[0]).toBe('8')
    expect(cells[4]).toBe('') // 12/05 周六
    expect(lines[0]).not.toContain('合计')
  })
})

describe('手动模式（autoDerive=false）与手动条目', () => {
  const reqB = mkReq({ id: 'rB', name: '需求B', project: 'icare-forms' })

  it('手动条目日：只用手动条目（多条各带时长），跳过待办/区间推导，来源标 manual', () => {
    const todos = [mkTodo({ id: 't1', requirementId: 'rA', completedAt: '2026-12-01T10:00:00' })]
    const ov = {
      ...EMPTY_OVERRIDES,
      manualEntries: {
        '2026-12-01': [
          { reqId: 'rB', label: '需求B', hours: 5 },
          { reqId: 'rA', label: '需求A', hours: 3 },
        ],
      },
    }
    const { days } = buildMonthTimesheet(todos, [reqA, reqB], 2026, 12, ov, TS_TODAY)
    const day = days.find((d) => d.date === '2026-12-01')!
    expect(day.entries).toHaveLength(2)
    expect(day.entries.map((e) => e.label)).toEqual(['需求B', '需求A'])
    expect(day.entries.every((e) => e.source === 'manual')).toBe(true)
    expect(day.smart).toBeUndefined()
  })

  it('自由文本条目（无 reqId）：label 直接作为事项名；空占位行不产出条目', () => {
    const ov = {
      ...EMPTY_OVERRIDES,
      manualEntries: {
        '2026-12-02': [
          { label: '环境排查', hours: 2 },
          { label: '', hours: 8 }, // 占位行，未填名
        ],
      },
    }
    const { days, rows } = buildMonthTimesheet([], [reqA], 2026, 12, ov, TS_TODAY)
    const day = days.find((d) => d.date === '2026-12-02')!
    expect(day.entries).toHaveLength(1)
    expect(day.entries[0].label).toBe('环境排查')
    expect(rows.map((r) => r.label)).toContain('环境排查')
  })

  it('手动条目不受时点限制：未来日期也可录入', () => {
    const ov = { ...EMPTY_OVERRIDES, manualEntries: { '2026-12-30': [{ label: '规划会', hours: 1 }] } }
    const { days } = buildMonthTimesheet([], [reqA], 2026, 12, ov, '2026-12-15')
    const day = days.find((d) => d.date === '2026-12-30')!
    expect(day.entries).toHaveLength(1)
    expect(day.entries[0].label).toBe('规划会')
  })

  it('手动条目日休半天：手动时长原样保留 + 追加 4h 休假', () => {
    const ov = {
      ...EMPTY_OVERRIDES,
      vacationHalf: { '2026-12-02': true },
      manualEntries: { '2026-12-02': [{ label: '开会', hours: 3 }] },
    }
    const { days } = buildMonthTimesheet([], [reqA], 2026, 12, ov, TS_TODAY)
    const day = days.find((d) => d.date === '2026-12-02')!
    expect(day.entries.map((e) => `${e.label}:${e.hours}`)).toEqual(['开会:3', '休假:4'])
  })

  it('手动条目日休全天：8h 休假覆盖手动条目', () => {
    const ov = {
      ...EMPTY_OVERRIDES,
      vacation: { '2026-12-02': true },
      manualEntries: { '2026-12-02': [{ label: '开会', hours: 3 }] },
    }
    const { days } = buildMonthTimesheet([], [reqA], 2026, 12, ov, TS_TODAY)
    const day = days.find((d) => d.date === '2026-12-02')!
    expect(day.entries).toHaveLength(1)
    expect(day.entries[0]).toMatchObject({ label: '休假', hours: 8 })
  })

  it('autoDerive=false：待办/区间/智能全部不跑，无手动条目日留空进空白清单；归属指定仍生效', () => {
    const todos = [mkTodo({ id: 't1', requirementId: 'rA', completedAt: '2026-12-01T10:00:00' })]
    const withRange = mkReq({ id: 'rC', name: '需求C', devStartTime: '2026-12-01T00:00:00', devEndTime: '2026-12-31T00:00:00' })
    const attr = { ...EMPTY_OVERRIDES, attributions: { '2026-12-03': 'rA' } }
    const { days, emptyWorkdays } = buildMonthTimesheet(todos, [reqA, withRange], 2026, 12, attr, TS_TODAY, false)
    const d1 = days.find((d) => d.date === '2026-12-01')! // 有待办但不推导 → 空
    const d2 = days.find((d) => d.date === '2026-12-02')! // 区间内但不推导 → 空
    const d3 = days.find((d) => d.date === '2026-12-03')! // 归属指定仍生效
    expect(d1.entries).toHaveLength(0)
    expect(d2.entries).toHaveLength(0)
    expect(d3.entries).toHaveLength(1)
    expect(d3.entries[0]).toMatchObject({ label: '需求A', source: 'manual', hours: 8 })
    expect(emptyWorkdays).toContain('2026-12-01')
    expect(emptyWorkdays).not.toContain('2026-12-03')
  })

  it('autoDerive=true（默认）下无手动条目日不受影响：照常推导', () => {
    const todos = [mkTodo({ id: 't1', requirementId: 'rA', completedAt: '2026-12-01T10:00:00' })]
    const { days } = buildMonthTimesheet(todos, [reqA], 2026, 12, EMPTY_OVERRIDES, TS_TODAY)
    const day = days.find((d) => d.date === '2026-12-01')!
    expect(day.entries[0]).toMatchObject({ label: '需求A', source: 'todo' })
  })
})

describe('手动条目半休缩放（scaleManualEntries）与展示一致', () => {
  const list = (hours: number[]) => hours.map((h, i) => ({ label: `事项${i + 1}`, hours: h }))

  it('4+4 超过 4h 额度 → 按比例压成 2/2', () => {
    expect(scaleManualEntries(list([4, 4]), 4).map((m) => m.hours)).toEqual([2, 2])
  })

  it('1+3 未超 4h 额度 → 原样保留', () => {
    expect(scaleManualEntries(list([1, 3]), 4).map((m) => m.hours)).toEqual([1, 3])
  })

  it('5+3 压缩：0.5h 粒度舍入 2.5/1.5，总量恰为 4', () => {
    const scaled = scaleManualEntries(list([5, 3]), 4)
    expect(scaled.map((m) => m.hours)).toEqual([2.5, 1.5])
    expect(scaled.reduce((s, m) => s + m.hours, 0)).toBe(4)
  })

  it('未填名的占位行不参与缩放、保持原样', () => {
    const scaled = scaleManualEntries([{ label: '甲', hours: 4 }, { label: '', hours: 4 }], 4)
    expect(scaled.map((m) => m.hours)).toEqual([4, 4])
  })

  it('build 按存储时长展示（不再二次压缩）：半休日原样输出条目 + 追加休假 4h', () => {
    const ov = {
      ...EMPTY_OVERRIDES,
      vacationHalf: { '2026-12-02': true },
      manualEntries: { '2026-12-02': list([2, 2]) },
    }
    const day = buildMonthTimesheet([], [], 2026, 12, ov, TS_TODAY).days.find((d) => d.date === '2026-12-02')!
    expect(day.entries.map((e) => `${e.label}:${e.hours}`)).toEqual(['事项1:2', '事项2:2', '休假:4'])
  })
})

describe('scaleManualEntries 补足到 8h（无快照旧数据退半休）', () => {
  const list = (hours: number[]) => hours.map((h, i) => ({ label: `事项${i + 1}`, hours: h }))

  it('单条 4h → 8h', () => {
    expect(scaleManualEntries(list([4]), 8).map((m) => m.hours)).toEqual([8])
  })

  it('2+2 → 4+4（等比放大，尾差给最后一条）', () => {
    expect(scaleManualEntries(list([2, 2]), 8).map((m) => m.hours)).toEqual([4, 4])
  })

  it('2.5+1.5（合 4）→ 5+3（合 8，比例保留）', () => {
    expect(scaleManualEntries(list([2.5, 1.5]), 8).map((m) => m.hours)).toEqual([5, 3])
  })
})

describe('每日提醒口径：isDayFilled / listRestDays', () => {
  const day = (labels: string[]) => ({ date: '2026-12-02', dayType: 'workday' as const, holidayName: null, entries: labels.map((l) => ({ label: l, source: 'manual' as const, hours: 1 })) })
  const restOnly = { date: '2026-12-02', dayType: 'workday' as const, holidayName: null, entries: [{ label: '休假', source: 'rest' as const, hours: 4 }] }

  it('有任意工作条目 → 已填；不看自动推导开关', () => {
    expect(isDayFilled(day(['需求A']), false)).toBe(true)
    expect(isDayFilled(day(['需求A', '需求B']), false)).toBe(true)
  })

  it('休全天 → 已填；只有休半天（仅休假条目）→ 未填', () => {
    expect(isDayFilled(restOnly, true)).toBe(true)
    expect(isDayFilled({ ...restOnly, entries: [] }, true)).toBe(true)
    expect(isDayFilled(restOnly, false)).toBe(false)
  })

  it('完全没数据 → 未填', () => {
    expect(isDayFilled(undefined, false)).toBe(false)
    expect(isDayFilled(day([]), false)).toBe(false)
  })

  it('listRestDays：含周末与法定节假日，调休上班日不算', () => {
    // 2027 元旦：1/1(五)-1/3(日) 放假；窗口 12-28(一)~01-10(日)
    const rest = listRestDays('2026-12-28', 14)
    expect(rest).toEqual(['2027-01-01', '2027-01-02', '2027-01-03', '2027-01-09', '2027-01-10'])
    expect(rest).not.toContain('2026-12-31') // 周四工作日
  })
})

describe('工时code 绑定与复制整行', () => {
  const row = (
    label: string,
    p: { reqId?: string; project?: string; perDay?: Record<string, number>; kind?: TimesheetRow['kind'] } = {},
  ): TimesheetRow => ({
    id: p.kind === 'rest' || label === REST_LABEL ? 'rest' : p.reqId ? `req:${p.reqId}` : `label:${label}`,
    kind: p.kind ?? (label === REST_LABEL ? 'rest' : 'work'),
    label,
    reqId: p.reqId,
    project: p.project,
    perDay: p.perDay ?? { '2026-12-01': 8 },
    total: 8,
  })
  const reqs = [
    mkReq({ id: 'rA', name: '需求A', timesheetCode: 'C2025-X-173快手福利平台' }),
    mkReq({ id: 'rB', name: '需求B' }), // 未绑定
  ]
  it('resolveRowTimesheetCode：需求绑定 > 空串（项目级默认已按用户要求移除）', () => {
    expect(resolveRowTimesheetCode(row('需求A', { reqId: 'rA', project: 'ks' }), reqs)).toBe('C2025-X-173快手福利平台')
    expect(resolveRowTimesheetCode(row('需求B', { reqId: 'rB', project: 'ks' }), reqs)).toBe('')
  })

  it('未关联行按行名精确匹配回退：手输名称条目也能带出/绑定 code（用户实测「快手-27年优化项」不可点）', () => {
    // 无 reqId 的自由文本条目，行名与需求名精确相同 → 匹配到需求
    expect(findRowRequirement(row('需求A'), reqs)?.id).toBe('rA')
    expect(resolveRowTimesheetCode(row('需求A'), reqs)).toBe('C2025-X-173快手福利平台')
    // reqId 优先于名字回退
    expect(findRowRequirement(row('需求A', { reqId: 'rB' }), reqs)?.id).toBe('rB')
  })

  it('行级 code 覆盖（overrides.rowCodes）：无需求手工行也能选 code（2026-12-03 用户要求放开，不强依赖需求体系）', () => {
    // 行名匹配不到需求 → 落行级覆盖
    expect(resolveRowTimesheetCode(row('环境排查'), reqs, { '环境排查': 'I2022-D-B01核心系统项目' })).toBe('I2022-D-B01核心系统项目')
    // 无覆盖 → 空串（UI 显示 ⚠ 未绑定 占位，仍可点选）
    expect(resolveRowTimesheetCode(row('环境排查'), reqs)).toBe('')
    // 需求绑定优先于行级覆盖
    expect(resolveRowTimesheetCode(row('需求A'), reqs, { '需求A': 'I2022-D-B01核心系统项目' })).toBe('C2025-X-173快手福利平台')
    // 休假行固定，无视覆盖
    expect(resolveRowTimesheetCode(row('休假'), reqs, { '休假': 'X' })).toBe('休假')
  })

  it('休假行固定 code=休假，无视需求绑定', () => {
    expect(resolveRowTimesheetCode(row('休假'), reqs)).toBe('休假')
  })

  it('toInfoTsv：5 列 = 事项/code/项目类型/空工作类型/空姓名（不含日格与 F 汇总列）', () => {
    const tsv = toInfoTsv(
      [row('需求A', { reqId: 'rA' }), row('休假', { perDay: { '2026-12-05': 8 } })],
      (r) => resolveRowTimesheetCode(r, reqs),
    )
    const lines = tsv.split('\n')
    expect(lines).toHaveLength(2)
    // 工作类型/姓名列留空占位（单选字段贴文本成纯标签还得手改，索性留空对齐列位）
    expect(lines[0].split('\t')).toEqual(['需求A', 'C2025-X-173快手福利平台', '福利项目', '', ''])
    // 休假行项目类型固定「休假」（表内口径）
    expect(lines[1].split('\t')).toEqual(['休假', '休假', '休假', '', ''])
  })

  it('字典：项目类型由 code 查表确定', () => {
    expect(projectTypeOf('I2022-D-B01核心系统项目')).toBe('公共工时')
    expect(projectTypeOf('休假')).toBe('公共项目') // 字典口径；信息列里休假行单独固定「休假」
    expect(projectTypeOf('不存在的code')).toBeUndefined()
    // 字典完整性：44 条，code 全串唯一
    const codes = TIMESHEET_CODES.map((d) => d.code)
    expect(codes).toHaveLength(44)
    expect(new Set(codes).size).toBe(44)
  })
})

describe('需求创建日之前的推导隔离', () => {
  it('12-01 创建的需求不参与 11 月的区间/智能推导（用户实测：三方券码展码修复被推到 11-27/30）', () => {
    const late = mkReq({
      id: 'rLate',
      name: '三方券码展码修复',
      createdAt: '2026-12-01T00:00:00',
      devStartTime: '2026-11-20T00:00:00',
      devEndTime: '2026-12-10T00:00:00',
    })
    const { days } = buildMonthTimesheet([], [late], 2026, 11, EMPTY_OVERRIDES, TS_TODAY)
    const d27 = days.find((d) => d.date === '2026-11-27')!
    const d30 = days.find((d) => d.date === '2026-11-30')!
    expect(d27.entries).toHaveLength(0)
    expect(d30.entries).toHaveLength(0)
    expect(d27.smart).toBeFalsy()
  })

  it('创建日之后（需求存续期内）推导不受影响', () => {
    const early = mkReq({ id: 'rE', name: '早期需求', devStartTime: '2026-11-20T00:00:00', devEndTime: '2026-12-10T00:00:00' })
    const { days } = buildMonthTimesheet([], [early], 2026, 11, EMPTY_OVERRIDES, TS_TODAY)
    const d27 = days.find((d) => d.date === '2026-11-27')!
    expect(d27.entries[0]).toMatchObject({ label: '早期需求' })
  })
})

describe('删除手动条目后剩余条目补足', () => {
  const list = (hours: number[]) => hours.map((h, i) => ({ label: `事项${i + 1}`, hours: h }))

  it('两条 4+4 删一条 → 剩余 4 补足到 8（用户实测场景）', () => {
    expect(scaleManualEntries(list([4]), 8).map((m) => m.hours)).toEqual([8])
  })

  it('2+2+4 删掉 4 → 剩余 2+2 等比补足到 4+4，比例保留', () => {
    expect(scaleManualEntries(list([2, 2]), 8).map((m) => m.hours)).toEqual([4, 4])
  })

  it('删到空 → 空列表（当天无条目）', () => {
    expect(scaleManualEntries([], 8)).toEqual([])
  })

  it('半休下删除 → 补足到 4h 额度', () => {
    expect(scaleManualEntries(list([2]), 4).map((m) => m.hours)).toEqual([4])
  })
})

describe('汇总行身份（id/kind）与显示文案解耦', () => {
  it('休假行的 id=rest、kind=rest，不依赖 label 文本判断', () => {
    const ov = { ...EMPTY_OVERRIDES, vacation: { '2026-12-02': true } }
    const { rows } = buildMonthTimesheet([], [], 2026, 12, ov, TS_TODAY)
    const rest = rows.find((r) => r.kind === 'rest')!
    expect(rest).toBeTruthy()
    expect(rest.id).toBe('rest')
    expect(rest.label).toBe(REST_LABEL)
  })

  it('需求行 id 带 req 前缀；手工事项行 id 带 label 前缀；两者 kind 均为 work', () => {
    const req = mkReq({ id: 'rX', name: '需求X' })
    const ov = {
      ...EMPTY_OVERRIDES,
      manualEntries: { '2026-12-02': [{ label: '环境排查', hours: 8 }] },
    }
    const { rows } = buildMonthTimesheet([], [req], 2026, 12, ov, TS_TODAY)
    // 需求行来自区间/智能推导（12-02 早于 today，落入推导范围）
    expect(rows.every((r) => r.kind === 'work')).toBe(true)
    expect(rows.find((r) => r.label === '环境排查')?.id).toBe('label:环境排查')
    const reqRow = rows.find((r) => r.reqId === 'rX')
    if (reqRow) expect(reqRow.id).toBe('req:rX')
  })

  it('未关联待办兜底行：kind=unlinked、id=unlinked、label 用固定常量', () => {
    // 有未关联待办（无 reqId），且需求池为空 → 走兜底标签
    const todos = [mkTodo({ id: 't1', completedAt: '2026-12-02T10:00:00' })]
    const { rows } = buildMonthTimesheet(todos, [], 2026, 12, EMPTY_OVERRIDES, TS_TODAY)
    const u = rows.find((r) => r.kind === 'unlinked')
    expect(u?.id).toBe('unlinked')
    expect(u?.label).toBe(UNLINKED_LABEL)
  })

  it('导出恒中文：英文界面下 toInfoTsv/复制内容仍是「休假」', () => {
    const ov = { ...EMPTY_OVERRIDES, vacation: { '2026-12-02': true } }
    const { rows } = buildMonthTimesheet([], [], 2026, 12, ov, TS_TODAY)
    const tsv = toInfoTsv(rows, (r) => resolveRowTimesheetCode(r, []))
    // 第一列事项名、第三列项目类型都固定中文，与界面语言无关
    expect(tsv.split('\t')[0]).toBe(REST_LABEL)
    expect(tsv.split('\t')[2]).toBe(REST_LABEL)
  })
})

describe('周末/节假日加班（overtime 标记 + 手动条目）', () => {
  it('周六加班一天：按加班条目产出（source=overtime），计入汇总与合计，不算漏记', () => {
    const ov = {
      ...EMPTY_OVERRIDES,
      overtime: {
        '2026-12-05': {
          mode: 'full' as const,
          entries: [
            { reqId: 'rA', label: '需求A', hours: 5 },
            { label: '上线值守', hours: 3 },
          ],
        },
      },
    }
    const { days, rows, totalHours, emptyWorkdays } = buildMonthTimesheet([], [reqA], 2026, 12, ov, TS_TODAY)
    const d5 = days.find((d) => d.date === '2026-12-05')!
    expect(d5.dayType).toBe('weekend')
    expect(d5.entries).toEqual([
      { label: '需求A', reqId: 'rA', project: 'ks', source: 'overtime', hours: 5 },
      { label: '上线值守', source: 'overtime', hours: 3 },
    ])
    expect(rows.find((r) => r.label === '需求A')!.perDay['2026-12-05']).toBe(5)
    expect(rows.find((r) => r.label === '上线值守')!.total).toBe(3)
    // 12 月 23 个工作日自动推导各 8h（184）+ 周六加班 8h
    expect(totalHours).toBe(184 + 8)
    expect(emptyWorkdays).not.toContain('2026-12-05')
    expect(isDayFilled(d5, false)).toBe(true)
  })

  it('周日加班半天：照条目录入，未填事项的空占位条目不产出', () => {
    const ov = {
      ...EMPTY_OVERRIDES,
      overtime: {
        '2026-12-06': {
          mode: 'half' as const,
          entries: [
            { label: '', hours: 4 },
            { label: '值班', hours: 4 },
          ],
        },
      },
    }
    const { days, totalHours } = buildMonthTimesheet([], [reqA], 2026, 12, ov, TS_TODAY)
    const d6 = days.find((d) => d.date === '2026-12-06')!
    expect(d6.entries).toEqual([{ label: '值班', source: 'overtime', hours: 4 }])
    expect(totalHours).toBe(184 + 4)
  })

  it('法定节假日（非周末）同样支持加班', () => {
    const ov = {
      ...EMPTY_OVERRIDES,
      overtime: { '2026-10-01': { mode: 'full' as const, entries: [{ label: '国庆值班', hours: 8 }] } },
    }
    const { days, rows } = buildMonthTimesheet([], [reqA], 2026, 10, ov, TS_TODAY)
    const d1 = days.find((d) => d.date === '2026-10-01')!
    expect(d1.dayType).toBe('holiday')
    expect(d1.entries).toEqual([{ label: '国庆值班', source: 'overtime', hours: 8 }])
    expect(rows.find((r) => r.label === '国庆值班')!.total).toBe(8)
  })

  it('工作日/调休上班日的 overtime 标记不生效（只认 weekend/holiday）', () => {
    const ov = {
      ...EMPTY_OVERRIDES,
      overtime: {
        '2026-12-02': { mode: 'full' as const, entries: [{ label: '误标加班', hours: 8 }] }, // 周三
        '2026-02-14': { mode: 'full' as const, entries: [{ label: '调休误标', hours: 8 }] }, // 调休上班周六
      },
    }
    const dec = buildMonthTimesheet([], [], 2026, 12, ov, TS_TODAY)
    expect(dec.days.find((d) => d.date === '2026-12-02')!.entries).toEqual([])
    const feb = buildMonthTimesheet([], [], 2026, 2, ov, TS_TODAY)
    expect(feb.days.find((d) => d.date === '2026-02-14')!.dayType).toBe('makeup')
    expect(feb.days.find((d) => d.date === '2026-02-14')!.entries).toEqual([])
  })

  it('手动模式（autoDerive=false）下加班照常产出，不受自动推导开关影响', () => {
    const ov = {
      ...EMPTY_OVERRIDES,
      overtime: { '2026-12-05': { mode: 'full' as const, entries: [{ label: '发版', hours: 8 }] } },
    }
    const { days } = buildMonthTimesheet([], [reqA], 2026, 12, ov, TS_TODAY, false)
    expect(days.find((d) => d.date === '2026-12-05')!.entries).toEqual([
      { label: '发版', source: 'overtime', hours: 8 },
    ])
  })
})
