import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Requirement, RequirementStatus } from '../types'
import { STATUS_FLOW, statusMeta, REQUIREMENT_TYPE_META } from '../types'
import { copyToClipboard, exportCsv, fmtDate, fmtDateShort, isDateToday, toDateStr } from '../lib/utils'
import { highlight } from '../lib/highlight'
import {
  requirementModuleDisplay,
  requirementProjectDisplay,
  requirementProjectModules,
  requirementProjectNames,
  formatProjectModuleLine,
} from '../lib/projects'
import { useStore } from '../store/StoreContext'
import {
  isVisible,
  orderedFieldBlocks,
  type FieldBlockId,
  type VisibleFields,
  type TimeFieldKey,
} from '../lib/fields'
import { isStatusVisible, visibleStatusOptions } from '../lib/statuses'
import { ConfirmDialog, EmptyState, ProjectPublishedDot, SkeletonRows } from './ui'
import { WbSelect } from './WbSelect'
import { Segmented } from './Segmented'
import { RequirementDrawer } from './RequirementDrawer'
import { AddTodoIconButton } from './AddTodoModal'
import { canAddTodo } from '../lib/todos'
import { useI18n, statusKey, type I18nKey } from '../i18n'

type StatusFilter = 'all' | RequirementStatus

/** 移动端高频 Tab：活跃工作流状态（4 开发 + 4 通用），保持一屏内可达 */
const HIGH_FREQ_STATUSES: RequirementStatus[] = [
  'pending', 'developing', 'testing', 'ready',
  'notStarted', 'inProgress', 'toConfirm', 'done',
]
/** 移动端低频状态：藏在"更多"下拉里；桌面端仍直接展示 */
const LOW_FREQ_STATUSES: RequirementStatus[] = ['paused', 'published', 'archived']
/** 项目数量超过此阈值时显示 "(等N个)" 后缀，点击弹层展示全部 */
const PROJECT_OVERFLOW_THRESHOLD = 2

/** 项目溢出 popover 的尺寸常量（与渲染面板保持一致） */
const OVERFLOW_PANEL_W = 320
const OVERFLOW_PANEL_EST_H = 280
const OVERFLOW_PADDING = 8

/**
 * 由触发按钮的视口位置算出 popover 落点：默认贴按钮下方，超出右/下方则翻转。
 * 同时在 click 时同步算出初始坐标（避免 useEffect 跑完前闪到 0,0），并供 effect 复用。
 */
function computeOverflowPos(btn: DOMRect): { top: number; left: number } {
  const vw = window.innerWidth
  const vh = window.innerHeight
  let left = btn.left
  if (left + OVERFLOW_PANEL_W > vw - OVERFLOW_PADDING) {
    left = Math.max(OVERFLOW_PADDING, vw - OVERFLOW_PANEL_W - OVERFLOW_PADDING)
  }
  const spaceBelow = vh - btn.bottom - OVERFLOW_PADDING
  const top =
    spaceBelow >= OVERFLOW_PANEL_EST_H
      ? btn.bottom + 4
      : Math.max(OVERFLOW_PADDING, btn.top - OVERFLOW_PANEL_EST_H - 4)
  return { top, left }
}

/** 排序方向 */
type SortDir = 'asc' | 'desc'

/** 可排序字段 */
type SortField = 'createdAt' | 'publishTime' | 'status' | 'name'

/** URL 参数读取工具 */
function readUrlParam(key: string, fallback: string): string {
  try {
    const params = new URLSearchParams(window.location.search)
    return params.get(key) || fallback
  } catch {
    return fallback
  }
}

const VALID_STATUSES: StatusFilter[] = ['all', ...STATUS_FLOW]
const VALID_SORT_FIELDS: SortField[] = ['createdAt', 'publishTime', 'status', 'name']
const VALID_SORT_DIRS: SortDir[] = ['asc', 'desc']

/** NOVA 品牌色（选中行/悬停面板等场景的半透明底） */
const BRAND_SOFT = 'rgba(42,112,86,.1)'

interface Props {
  requirements: Requirement[]
  onEdit: (r: Requirement) => void
  /** 克隆：以源需求为模板打开新建表单 */
  onClone?: (r: Requirement) => void
  onDelete: (id: string) => void
  onBatchDelete?: (ids: string[]) => void
  onStatusChange: (id: string, status: RequirementStatus) => void
  /**
   * 切换某个「需求-项目」的上线状态（分批上线：一个需求多个项目各自上线）。
   * 未传时列表里的上线圆点只读、不可点击。
   */
  onToggleProjectPublished?: (id: string, project: string) => void
  /** 生成待办：仅「待开发 / 开发中」的需求展示入口；未传则整体隐藏 */
  onAddTodo?: (r: Requirement) => void
  /** requirementId → 已有关联待办条数（按钮角标） */
  todoCounts?: Map<string, number>
  /** 搜索框 ref，供全局快捷键 / 聚焦 */
  searchInputRef?: React.Ref<HTMLInputElement>
  /** 外部请求打开某个需求的抽屉（如待办关联需求跳转）；变化时触发 */
  externalOpenId?: string | null
  /** externalOpenId 消费后回调（供外层清除状态） */
  onExternalOpened?: () => void
}

/** 时间列展示顺序：创建 / 开始 / 完成 / 提测 / 上线（显示名走 i18n） */
const TIME_FIELDS: { key: TimeFieldKey; labelKey: I18nKey }[] = [
  { key: 'createdAt', labelKey: 'req.timeShort.created' },
  { key: 'devStartTime', labelKey: 'req.timeShort.devStart' },
  { key: 'devEndTime', labelKey: 'req.timeShort.devEnd' },
  { key: 'testTime', labelKey: 'req.timeShort.test' },
  { key: 'publishTime', labelKey: 'req.timeShort.publish' },
]

/**
 * 各列固定宽度（px，含单元格左右内边距）。
 * 表格用 table-layout: fixed，列宽只认这张表 —— 不同状态 tab 下每列宽度完全一致，
 * 不会因为某个 tab 里内容长短不同而忽宽忽窄。
 * 时间列按「5 个时间点一行」实测（396px + 内边距）给到 420px。
 */
const COL_W: Record<'name' | 'action' | 'select' | FieldBlockId, number> = {
  name: 240,
  action: 128,
  select: 40,
  projectBranch: 240,
  module: 160,
  status: 134,
  time: 420,
  remark: 0,
}

/**
 * 需求名下方徽标行：类型（工单/样式/bug/文案）+ 今日提测/超期 + 今日上线。
 *
 * 全部合并到同一行、按需换行 —— 之前类型 tag 内联跟在需求名后（名字一长就被挤成独占一行），
 * 提测徽标又是独立一行，两个徽标各占一行看着很乱。
 * 提测与上线都是今天时两枚徽标同时出现。
 */
function RequirementBadges({ r }: { r: Requirement }) {
  const { t } = useI18n()
  const today = toDateStr(new Date())
  const testDate = fmtDate(r.testTime)
  const publishDate = fmtDate(r.publishTime)

  const badges: { key: string; label: string; cls?: string; bg?: string; color?: string }[] = []

  // 类型 tag（仅工单/样式/bug/文案显示，常规需求不出）
  if (r.type && r.type !== 'normal') {
    badges.push({ key: 'type', label: REQUIREMENT_TYPE_META[r.type].label, cls: `wb-req-type ${r.type}` })
  }

  // 提测：今天 → 今日提测（任何状态都提示）；已过提测日且还没进测试 → 超期提醒
  if (testDate !== '—' && testDate === today) {
    badges.push({
      key: 'test',
      label: `⏰ ${t('req.test.today')}`,
      bg: 'var(--wb-warn-soft)',
      color: 'var(--wb-warn)',
    })
  } else if (testDate !== '—' && testDate < today && (r.status === 'pending' || r.status === 'developing')) {
    const days = Math.max(1, Math.round((Date.parse(today) - Date.parse(testDate)) / 86400000))
    badges.push({
      key: 'test',
      label: `⏰ ${t('req.test.overdue', { n: days })}`,
      bg: 'var(--wb-danger-soft)',
      color: 'var(--wb-danger)',
    })
  }

  // 上线：今天（未归档）→ 今日上线，与今日提测可同时出现
  if (publishDate !== '—' && publishDate === today && r.status !== 'archived') {
    badges.push({
      key: 'publish',
      label: `🚀 ${t('req.publish.today')}`,
      bg: 'var(--wb-success-soft)',
      color: 'var(--wb-success)',
    })
  }

  if (badges.length === 0) return null

  return (
    <div className="wb-req-badges">
      {badges.map((b) =>
        b.cls ? (
          <span key={b.key} className={b.cls}>{b.label}</span>
        ) : (
          <span key={b.key} className="wb-chip" style={{ background: b.bg, color: b.color }}>{b.label}</span>
        ),
      )}
    </div>
  )
}

/** 时间单元格：所有时间点合并为一列、一行内联展示（不换行）。
 * 空值自动跳过；全部为空时显示 —；今天的日期高亮。
 * wrap 为 true 时（移动端卡片）允许折行。
 * 只展示 visibleFields 里开启的时间字段。
 */
function TimeCell({ r, fields, wrap = false }: { r: Requirement; fields: VisibleFields; wrap?: boolean }) {
  const { t } = useI18n()
  const items = TIME_FIELDS.map(({ key, labelKey }) => {
    const label = t(labelKey)
    if (!isVisible(fields, key)) return null
    const iso = r[key] as string | null
    const date = fmtDateShort(iso)
    if (date === '—') return null
    return { key: String(key), label, date, today: isDateToday(iso) }
  }).filter(Boolean) as { key: string; label: string; date: string; today: boolean }[]

  if (items.length === 0) {
    return <span style={{ color: 'var(--wb-ink-3)', opacity: 0.6 }}>—</span>
  }

  return (
    <div className={`flex items-center gap-1.5 text-xs ${wrap ? 'flex-wrap' : 'whitespace-nowrap'}`}>
      {items.map((it, i) => (
        <span key={it.key} className={`wb-time-tag ${it.today ? 'hot' : ''}`}>
          {i > 0 && wrap && <span style={{ opacity: 0.4 }}>·</span>}
          <span style={{ opacity: 0.75 }}>{it.label}</span>
          <span className={it.today ? '' : 'tabular-nums'}>{it.date}</span>
        </span>
      ))}
    </div>
  )
}

export function RequirementTable({
  requirements,
  onEdit,
  onClone,
  onDelete,
  onBatchDelete,
  onStatusChange,
  onToggleProjectPublished,
  onAddTodo,
  todoCounts,
  searchInputRef,
  externalOpenId,
  onExternalOpened,
}: Props) {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(() => {
    const v = readUrlParam('status', 'all')
    return VALID_STATUSES.includes(v as StatusFilter) ? (v as StatusFilter) : 'all'
  })
  /** 搜索框本地引用（清除关键词后要还回焦点）；与外部传入的 ref 合并 */
  const searchElRef = useRef<HTMLInputElement | null>(null)
  const setSearchRef = useCallback(
    (el: HTMLInputElement | null) => {
      searchElRef.current = el
      if (typeof searchInputRef === 'function') searchInputRef(el)
      else if (searchInputRef) (searchInputRef as React.MutableRefObject<HTMLInputElement | null>).current = el
    },
    [searchInputRef],
  )
  const [moreOpen, setMoreOpen] = useState(false)
  const moreButtonRef = useRef<HTMLButtonElement>(null)
  const [morePos, setMorePos] = useState<{ top: number; right: number } | null>(null)
  const [keyword, setKeyword] = useState(() => readUrlParam('q', ''))
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [copiedBranch, setCopiedBranch] = useState<string | null>(null)
  const [copiedModule, setCopiedModule] = useState<string | null>(null)
  const [copiedName, setCopiedName] = useState<string | null>(null)
  /** 项目溢出 popover：超过阈值（见 PROJECT_OVERFLOW_THRESHOLD）时点击展示全部 */
  const [overflow, setOverflow] = useState<{
    r: Requirement
    /** 触发按钮的位置，用于 popover 锚定（视口坐标） */
    anchorTop: number
    anchorLeft: number
  } | null>(null)
  const overflowAnchorRef = useRef<HTMLButtonElement | null>(null)
  const [sortField, setSortField] = useState<SortField>(() => {
    const v = readUrlParam('sort', 'createdAt')
    return VALID_SORT_FIELDS.includes(v as SortField) ? (v as SortField) : 'createdAt'
  })
  const [sortDir, setSortDir] = useState<SortDir>(() => {
    const v = readUrlParam('dir', 'desc')
    return VALID_SORT_DIRS.includes(v as SortDir) ? (v as SortDir) : 'desc'
  })
  const [drawerId, setDrawerId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  // 外部请求打开抽屉（待办关联需求跳转）：externalOpenId 变化时消费
  useEffect(() => {
    if (!externalOpenId) return
    setDrawerId(externalOpenId)
    onExternalOpened?.()
  }, [externalOpenId, onExternalOpened])
  // 批量选择：默认关闭，点「批量」开关后才展示复选框
  const [selectMode, setSelectMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [batchDeleteIds, setBatchDeleteIds] = useState<string[] | null>(null)
  const copyTimer = useRef<number | null>(null)
  const revertRef = useRef<(() => void) | null>(null)

  /** 退出批量模式并清空选择 */
  const exitSelectMode = useCallback(() => {
    setSelectMode(false)
    setSelectedIds(new Set())
  }, [])

  // Esc 退出批量模式（有弹窗打开时不抢按键）
  useEffect(() => {
    if (!selectMode) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (document.querySelector('.fixed.inset-0.z-50')) return
      exitSelectMode()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selectMode, exitSelectMode])

  // Esc 关闭项目溢出 popover
  useEffect(() => {
    if (!overflow) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOverflow(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [overflow])

  // 首屏骨架屏：短暂显示骨架行，提升加载感知
  useEffect(() => {
    const t = window.setTimeout(() => setLoading(false), 120)
    return () => window.clearTimeout(t)
  }, [])

  // 筛选/搜索/排序状态 → URL 同步（刷新不丢，可分享链接）
  useEffect(() => {
    const params = new URLSearchParams()
    if (statusFilter !== 'all') params.set('status', statusFilter)
    if (keyword.trim()) params.set('q', keyword.trim())
    if (sortField !== 'createdAt') params.set('sort', sortField)
    if (sortDir !== 'desc') params.set('dir', sortDir)
    const qs = params.toString()
    const newUrl = window.location.pathname + (qs ? '?' + qs : '') + window.location.hash
    window.history.replaceState(null, '', newUrl)
  }, [statusFilter, keyword, sortField, sortDir])

  // "更多"下拉定位：Portal 到 document.body，避免父级 stacking context 与 overflow 干扰
  useEffect(() => {
    if (!moreOpen) {
      setMorePos(null)
      return
    }
    const DROPDOWN_W = 144 // w-36，与面板 className 保持一致
    const PADDING = 8
    const updatePos = () => {
      const btn = moreButtonRef.current
      if (!btn) return
      const r = btn.getBoundingClientRect()
      const vw = window.innerWidth
      const vh = window.innerHeight
      // 水平：默认对齐按钮右边缘；clamp 到视口内（避免左右溢出）
      const desiredRight = vw - r.right
      const right = Math.max(0, Math.min(desiredRight, vw - DROPDOWN_W - PADDING))
      // 垂直：默认在按钮下方；下方空间不足时翻转到上方
      const panelH = 120 // 3 行 × 36 + padding，预估
      const spaceBelow = vh - r.bottom - PADDING
      const top =
        spaceBelow >= panelH
          ? r.bottom + 4
          : Math.max(PADDING, r.top - panelH - 4)
      setMorePos({ top, right })
    }
    updatePos()
    window.addEventListener('resize', updatePos)
    window.addEventListener('scroll', updatePos, true)
    return () => {
      window.removeEventListener('resize', updatePos)
      window.removeEventListener('scroll', updatePos, true)
    }
  }, [moreOpen])

  // 项目溢出 popover 定位：与「更多」下拉同套定位策略（Portal + resize/scroll 同步）
  useEffect(() => {
    if (!overflow) return
    const updatePos = () => {
      const btn = overflowAnchorRef.current
      if (!btn) return
      const { top, left } = computeOverflowPos(btn.getBoundingClientRect())
      setOverflow((prev) => (prev ? { ...prev, anchorTop: top, anchorLeft: left } : prev))
    }
    updatePos()
    window.addEventListener('resize', updatePos)
    window.addEventListener('scroll', updatePos, true)
    return () => {
      window.removeEventListener('resize', updatePos)
      window.removeEventListener('scroll', updatePos, true)
    }
  }, [overflow])

  /** 点击复制到剪贴板，成功短暂显示「已复制」；新复制会先还原上一次的状态 */
  function copyWithFeedback(text: string, setCopied: (v: string | null) => void) {
    if (!text) return
    revertRef.current?.()
    const done = () => {
      setCopied(text)
      revertRef.current = () => setCopied(null)
      if (copyTimer.current) window.clearTimeout(copyTimer.current)
      copyTimer.current = window.setTimeout(() => {
        setCopied(null)
        revertRef.current = null
      }, 1500)
    }
    copyToClipboard(text).then((ok) => {
      if (ok) done()
    })
  }

  const { visibleFields, visibleStatuses, fieldOrder } = useStore()

  // 状态筛选 pill 按显隐配置过滤
  const visibleHighFreq = useMemo(
    () => HIGH_FREQ_STATUSES.filter((s) => isStatusVisible(visibleStatuses, s)),
    [visibleStatuses],
  )
  const visibleLowFreq = useMemo(
    () => LOW_FREQ_STATUSES.filter((s) => isStatusVisible(visibleStatuses, s)),
    [visibleStatuses],
  )

  // 字段级显隐（控制单元格内部渲染，与表单/抽屉/看板读同一份配置）
  const showProject = isVisible(visibleFields, 'project')
  const showBranch = isVisible(visibleFields, 'branch')
  const showRemark = isVisible(visibleFields, 'remark')

  /**
   * 中间列块顺序：由「设置 → 列表列顺序」决定（默认与历史行为一致）。
   * 需求名称列、备注（内联在名称列）与操作列是固定锚点，不参与排序，
   * 因此这里只取可排序的块，再按字段显隐过滤掉整块不可见的列。
   */
  const columnBlockIds = useMemo(() => {
    const blockVisible: Record<FieldBlockId, boolean> = {
      projectBranch: isVisible(visibleFields, 'project') || isVisible(visibleFields, 'branch'),
      module: isVisible(visibleFields, 'module'),
      status: isVisible(visibleFields, 'status'),
      time: isVisible(visibleFields, 'createdAt') ||
        isVisible(visibleFields, 'devStartTime') ||
        isVisible(visibleFields, 'devEndTime') ||
        isVisible(visibleFields, 'testTime') ||
        isVisible(visibleFields, 'publishTime'),
      // 备注内联在需求名称列下方，不是独立列
      remark: false,
    }
    return orderedFieldBlocks(fieldOrder)
      .filter((b) => blockVisible[b.id])
      .map((b) => b.id)
  }, [fieldOrder, visibleFields])

  const hasColumn = (id: FieldBlockId) => columnBlockIds.includes(id)
  const showProjectBranch = hasColumn('projectBranch')
  const showModule = hasColumn('module')
  const showStatus = hasColumn('status')
  const showTime = hasColumn('time')

  // 表格最小宽度 = 可见列固定宽度之和（列宽固定后，容器更宽时按比例放大，更窄时横向滚动）
  const tableMinWidth = useMemo(() => {
    let w = COL_W.name + COL_W.action
    if (selectMode) w += COL_W.select
    if (showProjectBranch) w += COL_W.projectBranch
    if (showModule) w += COL_W.module
    if (showStatus) w += COL_W.status
    if (showTime) w += COL_W.time
    return w
  }, [selectMode, showProjectBranch, showModule, showStatus, showTime])

  // 骨架屏列数：与可见列保持一致
  const skeletonCols =
    (selectMode ? 1 : 0) + 1 + (showProjectBranch ? 1 : 0) + (showModule ? 1 : 0) +
    (showStatus ? 1 : 0) + (showTime ? 1 : 0) + 1

  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase()
    const result = requirements.filter((r) => {
      if (statusFilter !== 'all') {
        if (r.status !== statusFilter) return false
      } else if (r.status === 'archived') {
        // 默认「全部」视图隐藏已归档：通过「更多 → 已归档」专门查看
        return false
      }
      if (kw) {
        const haystack = [
          r.name,
          r.branch,
          requirementProjectDisplay(r),
          requirementModuleDisplay(r),
          r.remark,
        ]
          .join(' ')
          .toLowerCase()
        if (!haystack.includes(kw)) return false
      }
      return true
    })

    // 排序
    const statusOrder = (s: RequirementStatus) => STATUS_FLOW.indexOf(s)
    const sorted = [...result].sort((a, b) => {
      let cmp = 0
      switch (sortField) {
        case 'createdAt':
          cmp = (a.createdAt || '').localeCompare(b.createdAt || '')
          break
        case 'publishTime':
          cmp = (a.publishTime || '').localeCompare(b.publishTime || '')
          break
        case 'status':
          cmp = statusOrder(a.status) - statusOrder(b.status)
          break
        case 'name':
          cmp = a.name.localeCompare(b.name)
          break
      }
      return sortDir === 'asc' ? cmp : -cmp
    })
    return sorted
  }, [requirements, statusFilter, keyword, sortField, sortDir])

  /** 切换排序：同字段切换方向，不同字段切换到该字段默认降序 */
  function toggleSort(field: SortField) {
    if (sortField === field) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortField(field)
      setSortDir('desc')
    }
  }

  /** 清除所有筛选条件 */
  function clearFilters() {
    setStatusFilter('all')
    setKeyword('')
  }

  const hasActiveFilter = statusFilter !== 'all' || keyword.trim() !== ''

  // 批量选择操作
  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  const allFilteredSelected = filtered.length > 0 && filtered.every((r) => selectedIds.has(r.id))
  const toggleSelectAll = () => {
    if (allFilteredSelected) {
      setSelectedIds((prev) => {
        const next = new Set(prev)
        filtered.forEach((r) => next.delete(r.id))
        return next
      })
    } else {
      setSelectedIds((prev) => {
        const next = new Set(prev)
        filtered.forEach((r) => next.add(r.id))
        return next
      })
    }
  }
  const clearSelection = () => setSelectedIds(new Set())

  const handleBatchExport = () => {
    const items = filtered.filter((r) => selectedIds.has(r.id))
    if (items.length === 0) return
    exportCsv(
      `需求清单_${new Date().toISOString().slice(0, 10)}.csv`,
      ['需求名称', '项目', '分支', '发布模块', '状态', '创建时间', '开始时间', '完成时间', '提测时间', '上线时间', '备注'],
      items.map((r) => [
        r.name, requirementProjectDisplay(r), r.branch, requirementModuleDisplay(r),
        statusMeta(r.status).label,
        fmtDate(r.createdAt), fmtDate(r.devStartTime), fmtDate(r.devEndTime),
        fmtDate(r.testTime), fmtDate(r.publishTime), r.remark,
      ]),
    )
  }

  const counts = useMemo(() => {
    const map: Record<string, number> = { all: requirements.length }
    for (const s of STATUS_FLOW) map[s] = 0
    for (const r of requirements) map[r.status] = (map[r.status] ?? 0) + 1
    return map
  }, [requirements])

  const deleting = requirements.find((r) => r.id === deleteId)
  const drawerReq = requirements.find((r) => r.id === drawerId)

  /** 行内复选框统一样式（accent 跟随 NOVA 品牌色） */
  const checkboxStyle = { accentColor: 'var(--wb-brand-500)' } as const
  const { t } = useI18n()

  return (
    <div>
      {/* 页面标题 */}
      <div className="wb-page-head">
        <div>
          <p className="wb-eyebrow">{t('req.page.eyebrow')}</p>
          <h2 className="wb-page-title">
            {t('req.page.titleHead')}
            <em>{t('req.page.titleEm')}</em>
          </h2>
          <p className="wb-page-sub">{t('req.page.sub')}</p>
        </div>
      </div>

      {/* 筛选工具栏：单行弹性布局（pills 伸缩，其余控件按序排，窄屏自动换行） */}
      <div className="wb-filter-bar">
        {/* 单行工具栏：状态 pills 弹性伸缩，其余控件按顺序排；窄屏放不下时自动换行，不再固定两行 */}
        <div className="wb-filter-row">
          {/* 状态筛选：移动端 wrap 让所有按钮完整可见，桌面端不 wrap（单行展示全部可见状态） */}
          <Segmented className="wb-pills">
            {/* 全部（单独处理，避免与 RequirementStatus 类型混用） */}
            <button
              onClick={() => setStatusFilter('all')}
              className={`wb-pill ${statusFilter === 'all' ? 'active' : ''} ${counts.all === 0 ? 'zero' : ''}`}
            >
              {t('common.all')}
              <span className="cnt">{counts.all}</span>
            </button>

            {/* 高频：桌面与移动都展示 */}
            {visibleHighFreq.map((s) => (
              <button
                key={s}
                onClick={() => setStatusFilter(statusFilter === s ? 'all' : s)}
                className={`wb-pill ${statusFilter === s ? 'active' : ''} ${counts[s] === 0 ? 'zero' : ''}`}
              >
                <span className={`sdot ${statusMeta(s).dot}`} />
                {t(statusKey(s))}
                <span className="cnt">{counts[s]}</span>
              </button>
            ))}

            {/* 低频：仅桌面直接展示（移动端藏在更多下拉里） */}
            {visibleLowFreq.map((s) => (
              <button
                key={s}
                onClick={() => setStatusFilter(statusFilter === s ? 'all' : s)}
                className={`wb-pill hidden md:inline-flex ${statusFilter === s ? 'active' : ''} ${counts[s] === 0 ? 'zero' : ''}`}
              >
                <span className={`sdot ${statusMeta(s).dot}`} />
                {t(statusKey(s))}
                <span className="cnt">{counts[s]}</span>
              </button>
            ))}

            {/* 更多下拉：仅移动端 */}
            <div className="relative md:hidden">
              <button
                ref={moreButtonRef}
                onClick={() => setMoreOpen((v) => !v)}
                className={`wb-pill ${
                  statusFilter !== 'all' && visibleLowFreq.includes(statusFilter as RequirementStatus)
                    ? 'active'
                    : ''
                }`}
                style={
                  statusFilter !== 'all' && visibleLowFreq.includes(statusFilter as RequirementStatus)
                    ? undefined
                    : moreOpen
                      ? { background: 'var(--wb-surface-2)', color: 'var(--wb-ink)' }
                      : undefined
                }
                title={t('req.filter.moreStatus')}
              >
                ⋯ {t('req.filter.more')}
              </button>
              {moreOpen &&
                morePos &&
                createPortal(
                  <>
                    {/* 外部点击关闭层：z-40，比 header 低、不抢弹窗 */}
                    <div
                      className="fixed inset-0 z-40"
                      onClick={() => setMoreOpen(false)}
                    />
                    {/* 下拉面板：z-50（在 backdrop 之上），fixed 定位脱离父级堆叠上下文 */}
                    <div
                      className="fixed z-50 w-36 overflow-hidden rounded-xl shadow-lg"
                      style={{ top: morePos.top, right: morePos.right, background: 'var(--wb-surface)', border: '1px solid var(--wb-line)' }}
                    >
                      {visibleLowFreq.map((s) => {
                        const selected = statusFilter === s
                        return (
                          <button
                            key={s}
                            onClick={() => {
                              setStatusFilter(statusFilter === s ? 'all' : s)
                              setMoreOpen(false)
                            }}
                            className="flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-xs transition"
                            style={{
                              color: 'var(--wb-ink-2)',
                              fontWeight: selected ? 600 : 500,
                              background: selected ? BRAND_SOFT : 'transparent',
                            }}
                            onMouseEnter={(e) => {
                              if (!selected) e.currentTarget.style.background = 'var(--wb-surface-2)'
                            }}
                            onMouseLeave={(e) => {
                              e.currentTarget.style.background = selected ? BRAND_SOFT : 'transparent'
                            }}
                          >
                            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusMeta(s).dot}`} />
                            {t(statusKey(s))}
                            <span style={{ marginLeft: 'auto', opacity: 0.7 }}>{counts[s]}</span>
                          </button>
                        )
                      })}
                    </div>
                  </>,
                  document.body,
                )}
            </div>
          </Segmented>

          {/* 搜索：紧跟状态 pills（窄屏时与批量/计数一起落到第二行） */}
          <div className="wb-search" style={{ width: 240 }}>
            <svg
              width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
            <input
              ref={setSearchRef}
              className="wb-input"
              style={{ width: '100%' }}
              placeholder={t('req.search.placeholder')}
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
            />
            {keyword === '' && <kbd className="hidden sm:block">/</kbd>}
            {keyword !== '' && (
              <button
                type="button"
                className="wb-search-clear"
                onClick={() => {
                  setKeyword('')
                  searchElRef.current?.focus()
                }}
                aria-label={t('req.search.clearAria')}
                title={t('req.search.clearAria')}
              >
                ✕
              </button>
            )}
          </div>

          {/* 移动端排序（小屏没有表头排序入口） */}
          <WbSelect
            className="w-full sm:w-36 md:hidden"
            ariaLabel={t('req.sort.aria')}
            value={`${sortField}:${sortDir}`}
            popMinWidth={170}
            onChange={(v) => {
              const [f, d] = (v || 'createdAt:desc').split(':')
              setSortField(f as SortField)
              setSortDir(d as SortDir)
            }}
            options={[
              { value: 'createdAt:desc', label: t('req.sort.createdDesc') },
              { value: 'createdAt:asc', label: t('req.sort.createdAsc') },
              { value: 'publishTime:desc', label: t('req.sort.publishDesc') },
              { value: 'publishTime:asc', label: t('req.sort.publishAsc') },
              { value: 'status:desc', label: t('req.sort.byStatus') },
              { value: 'name:asc', label: t('req.sort.nameAsc') },
              { value: 'name:desc', label: t('req.sort.nameDesc') },
            ]}
          />

          {/* 批量操作开关：开启后行首才出现复选框 */}
          <button
            onClick={() => (selectMode ? exitSelectMode() : setSelectMode(true))}
            className="wb-btn-ghost"
            style={
              selectMode
                ? { borderColor: 'var(--wb-brand-400)', color: 'var(--wb-brand-500)', background: BRAND_SOFT }
                : undefined
            }
            title={selectMode ? t('req.batch.exitHint') : t('req.batch.enterHint')}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="m3 7 2 2 4-4M3 17l2 2 4-4M13 6h8M13 12h8M13 18h8" />
            </svg>
            {selectMode ? t('req.batch.exit') : t('req.batch.enter')}
          </button>

          {/* 共 N 条：靠右（替代表格底部孤行）；重置筛选靠「再点一次已选状态」和搜索框 ✕ */}
          <div className="wb-filter-meta">
            <span style={{ fontSize: 12, color: 'var(--wb-ink-3)', whiteSpace: 'nowrap' }}>
              {t('req.count', { n: filtered.length })}
            </span>
          </div>

        </div>
      </div>

      {/* 批量操作工具栏：仅批量模式下展示 */}
      {selectMode && (
        <div
          className="wb-card"
          style={{
            display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10,
            padding: '10px 14px', marginBottom: 14, background: 'var(--wb-surface-2)',
          }}
        >
          <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--wb-ink)' }}>
            {selectedIds.size > 0 ? t('req.batch.selected', { n: selectedIds.size }) : t('req.batch.hint')}
          </span>
          <div style={{ marginLeft: 'auto', display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <WbSelect
              style={{ width: 128 }}
              placeholder={t('req.batch.statusPlaceholder')}
              value={''}
              popMinWidth={170}
              ariaLabel={t('req.batch.statusPlaceholder')}
              onChange={(v) => {
                if (v) {
                  selectedIds.forEach((id) => onStatusChange(id, v as RequirementStatus))
                  clearSelection()
                }
              }}
              options={visibleStatusOptions(visibleStatuses, undefined, (s) => t(statusKey(s)))}
            />
            <button className="wb-btn-ghost" onClick={handleBatchExport}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" />
              </svg>
              {t('req.batch.export')}
            </button>
            {onBatchDelete && (
              <button className="wb-btn-danger-soft" onClick={() => setBatchDeleteIds([...selectedIds])}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6h14Z" />
                </svg>
                {t('req.batch.delete')}
              </button>
            )}
            <button
              className="rounded-lg px-2 py-1.5 text-xs"
              style={{ color: 'var(--wb-ink-3)' }}
              onClick={exitSelectMode}
              title={t('req.batch.escHint')}
            >
              {t('req.batch.exit')}
            </button>
          </div>
        </div>
      )}

      {/* 列表区：桌面表格 / 移动端卡片 */}
      <div className="wb-card overflow-hidden">
        {loading ? (
          <>
            {/* 桌面骨架行 */}
            <div className="hidden overflow-x-auto md:block">
              <table className="wb-table wb-table-fixed" style={{ minWidth: tableMinWidth }}>
                <SkeletonRows rows={5} cols={skeletonCols} />
              </table>
            </div>
            {/* 移动端骨架卡片 */}
            <div className="space-y-3 p-4 md:hidden">
              {Array.from({ length: 4 }).map((_, i) => (
                <div
                  key={i}
                  className="animate-pulse space-y-2.5 rounded-xl p-4"
                  style={{ background: 'var(--wb-surface-2)' }}
                >
                  <div className="h-3.5 w-2/3 rounded" style={{ background: 'var(--wb-line)' }} />
                  <div className="h-3 w-1/2 rounded" style={{ background: 'var(--wb-line)' }} />
                  <div className="h-3 w-5/6 rounded" style={{ background: 'var(--wb-line)' }} />
                </div>
              ))}
            </div>
          </>
        ) : filtered.length === 0 ? (
          hasActiveFilter ? (
            <EmptyState
              icon={
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="11" cy="11" r="8" />
                  <path d="m21 21-4.3-4.3M8 11h6" />
                </svg>
              }
              title={t('req.empty.searchTitle')}
              subtitle={t('req.empty.searchSub')}
              action={
                <button className="wb-btn-ghost" onClick={clearFilters}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                    <path d="M3 3v5h5" />
                  </svg>
                  {t('req.filter.clear')}
                </button>
              }
            />
          ) : (
            <EmptyState
              icon={
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                  <path d="M14 2v6h6M12 18v-6M9 15h6" />
                </svg>
              }
              title={t('req.empty.title')}
              subtitle={t('req.empty.sub')}
            />
          )
        ) : (
          <>
            {/* 桌面表格 */}
            <div className="hidden overflow-x-auto md:block">
              <table className="wb-table wb-table-fixed" style={{ minWidth: tableMinWidth }}>
                <thead>
                  <tr>
                    {selectMode && (
                      /* 左右内边距收到 12px：勾选列实际宽度 = 16px 勾选框 + 24px = 40px（w-10），名称列的 left 按这个宽度对齐 */
                      <th className="w-10 wb-sticky-left" style={{ textAlign: 'center', paddingLeft: 12, paddingRight: 12 }}>
                        <input
                          type="checkbox"
                          checked={allFilteredSelected}
                          onChange={toggleSelectAll}
                          className="h-4 w-4 cursor-pointer rounded"
                          style={checkboxStyle}
                        />
                      </th>
                    )}
                    <th
                      className="cursor-pointer select-none transition wb-sticky-left"
                      style={{ left: selectMode ? '2.5rem' : 0, width: COL_W.name }}
                      onClick={() => toggleSort('name')}
                    >
                      <span className="inline-flex items-center gap-1">
                        {t('req.col.name')}
                        <SortIcon active={sortField === 'name'} dir={sortDir} />
                      </span>
                    </th>
                    {/* 中间列块：顺序由「设置 → 列表列顺序」决定 */}
                    {columnBlockIds.map((id) =>
                      id === 'status' ? (
                        <th
                          key={id}
                          className="cursor-pointer select-none"
                          style={{ width: COL_W.status }}
                          onClick={() => toggleSort('status')}
                        >
                          <span className="inline-flex items-center gap-1">
                            {t('req.col.status')}
                            <SortIcon active={sortField === 'status'} dir={sortDir} />
                          </span>
                        </th>
                      ) : (
                        <th key={id} style={{ width: COL_W[id] }}>
                          {id === 'projectBranch'
                            ? t('req.col.projectBranch')
                            : id === 'module'
                              ? t('req.col.module')
                              : t('req.col.time')}
                        </th>
                      ),
                    )}
                    <th className="sticky right-0 z-10" style={{ width: COL_W.action, textAlign: 'right', boxShadow: '-4px 0 8px -4px rgba(0,0,0,.06)' }}>
                      {t('req.col.actions')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((r) => {
                  return (
                    <tr
                      key={r.id}
                      onClick={() => setDrawerId(r.id)}
                      className="cursor-pointer"
                      style={selectedIds.has(r.id) ? { background: BRAND_SOFT } : undefined}
                    >
                      {selectMode && (
                        <td
                          className="wb-sticky-left"
                          style={{ textAlign: 'center', paddingLeft: 12, paddingRight: 12, ...(selectedIds.has(r.id) ? { background: BRAND_SOFT } : undefined) }}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            checked={selectedIds.has(r.id)}
                            onChange={() => toggleSelect(r.id)}
                            className="h-4 w-4 cursor-pointer rounded"
                            style={checkboxStyle}
                          />
                        </td>
                      )}
                      <td
                        className="wb-sticky-left"
                        style={{ left: selectMode ? '2.5rem' : 0, ...(selectedIds.has(r.id) ? { background: BRAND_SOFT } : undefined) }}
                      >
                        <div
                          className="wb-req-name"
                          onClick={(e) => {
                            e.stopPropagation()
                            copyWithFeedback(r.name, setCopiedName)
                          }}
                          title={t('req.copy.nameHint')}
                        >
                          {copiedName === r.name ? `✓ ${t('req.copy.copied')}` : (
                            <>{highlight(r.name, keyword)}</>
                          )}
                        </div>
                        {showRemark && r.remark && (
                          <div className="wb-remark">
                            {highlight(r.remark, keyword)}
                          </div>
                        )}
                        <RequirementBadges r={r} />
                      </td>
                      {/* 中间列块：顺序与表头保持一致 */}
                      {columnBlockIds.map((id) => {
                        switch (id) {
                          case 'projectBranch':
                            return (
                              <td key={id}>
                                <ProjectBranchCell
                                  r={r}
                                  keyword={keyword}
                                  showProject={showProject}
                                  showBranch={showBranch}
                                  copiedBranch={copiedBranch}
                                  onCopyBranch={(b) => copyWithFeedback(b, setCopiedBranch)}
                                  onOpenOverflow={(e) => {
                                    overflowAnchorRef.current = e.currentTarget
                                    // 同步算位置，避免 useEffect 跑完前闪到 (0,0)
                                    const { top, left } = computeOverflowPos(e.currentTarget.getBoundingClientRect())
                                    setOverflow({ r, anchorTop: top, anchorLeft: left })
                                  }}
                                />
                              </td>
                            )
                          case 'module':
                            return (
                              <td key={id}>
                                <ModuleLines
                                  r={r}
                                  keyword={keyword}
                                  copiedModule={copiedModule}
                                  onCopyModule={(m) => copyWithFeedback(m, setCopiedModule)}
                                  onTogglePublished={onToggleProjectPublished}
                                />
                              </td>
                            )
                          case 'status':
                            return (
                              <td key={id}>
                                <div onClick={(e) => e.stopPropagation()}>
                                  {/* 状态点内嵌触发器：点色点=筛选该状态（stopPropagation），点其余=开下拉改状态 */}
                                  <WbSelect
                                    size="sm"
                                    value={r.status}
                                    ariaLabel={t('req.status.changeAria', { name: r.name })}
                                    popMinWidth={150}
                                    prefixDot={
                                      <span
                                        className={`sdot ${statusMeta(r.status).dot}`}
                                        title={t('req.status.filterTitle', { label: t(statusKey(r.status)) })}
                                      />
                                    }
                                    onPrefixClick={() => setStatusFilter(r.status)}
                                    onChange={(s) => s && onStatusChange(r.id, s as RequirementStatus)}
                                    options={visibleStatusOptions(visibleStatuses, r.status, (sv) => t(statusKey(sv)))}
                                  />
                                </div>
                              </td>
                            )
                          case 'time':
                            return (
                              <td key={id} style={{ whiteSpace: 'nowrap' }}>
                                {/* 时间列固定 420px，5 个时间点一行放得下 */}
                                <TimeCell r={r} fields={visibleFields} />
                              </td>
                            )
                          default:
                            return null
                        }
                      })}
                      <td
                        className="sticky right-0 z-10"
                        style={{ background: 'var(--wb-surface)', boxShadow: '-4px 0 8px -4px rgba(0,0,0,.08)' }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="wb-row-actions">
                          <button
                            onClick={() => onEdit(r)}
                            className="wb-icon-sm"
                            title={t('req.action.edit')}
                          >
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M17 3a2.85 2.85 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
                            </svg>
                          </button>
                          {onAddTodo && canAddTodo(r) && (
                            <AddTodoIconButton
                              count={todoCounts?.get(r.id) ?? 0}
                              onClick={() => onAddTodo(r)}
                              className="wb-icon-sm ok always"
                            />
                          )}
                          {onClone && (
                            <button
                              onClick={() => onClone(r)}
                              className="wb-icon-sm"
                              title={t('req.action.cloneHint')}
                            >
                              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                              </svg>
                            </button>
                          )}
                          <button
                            onClick={() => setDeleteId(r.id)}
                            className="wb-icon-sm danger"
                            title={t('req.action.delete')}
                          >
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6h14Z" />
                            </svg>
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                  })}
                </tbody>
              </table>
            </div>

            {/* 移动端卡片列表 */}
            <div className="md:hidden">
              {filtered.map((r) => (
                <RequirementCard
                  key={r.id}
                  r={r}
                  visibleFields={visibleFields}
                  columnBlockIds={columnBlockIds}
                  keyword={keyword}
                  copiedBranch={copiedBranch}
                  copiedModule={copiedModule}
                  selectMode={selectMode}
                  selected={selectedIds.has(r.id)}
                  onToggleSelect={() => toggleSelect(r.id)}
                  onCopyBranch={(b) => copyWithFeedback(b, setCopiedBranch)}
                  onCopyModule={(m) => copyWithFeedback(m, setCopiedModule)}
                  onToggleProjectPublished={onToggleProjectPublished}
                  onOpenOverflow={(e) => {
                    overflowAnchorRef.current = e.currentTarget
                    // 同步算位置，避免 useEffect 跑完前闪到 (0,0)
                    const { top, left } = computeOverflowPos(e.currentTarget.getBoundingClientRect())
                    setOverflow({ r, anchorTop: top, anchorLeft: left })
                  }}
                  onOpen={() => setDrawerId(r.id)}
                  onEdit={() => onEdit(r)}
                  onClone={onClone ? () => onClone(r) : undefined}
                  onAddTodo={onAddTodo && canAddTodo(r) ? () => onAddTodo(r) : undefined}
                  todoCount={todoCounts?.get(r.id) ?? 0}
                  onDelete={() => setDeleteId(r.id)}
                  onFilterStatus={(s) => setStatusFilter(s)}
                />
              ))}
            </div>
          </>
        )}
      </div>

      <ConfirmDialog
        open={!!deleteId}
        title={t('req.delete.title')}
        message={t('req.delete.message', { name: deleting?.name ?? '' })}
        onCancel={() => setDeleteId(null)}
        onConfirm={() => {
          if (deleteId) onDelete(deleteId)
          setDeleteId(null)
        }}
      />

      {/* 批量删除确认 */}
      <ConfirmDialog
        open={!!batchDeleteIds}
        title={t('req.batchDelete.title')}
        message={t('req.batchDelete.message', { n: batchDeleteIds?.length ?? 0 })}
        onCancel={() => setBatchDeleteIds(null)}
        onConfirm={() => {
          if (batchDeleteIds && onBatchDelete) {
            onBatchDelete(batchDeleteIds)
          }
          setBatchDeleteIds(null)
          clearSelection()
        }}
      />

      <RequirementDrawer
        requirement={drawerReq ?? null}
        onClose={() => setDrawerId(null)}
        onEdit={(r) => { setDrawerId(null); onEdit(r) }}
        onStatusChange={onStatusChange}
        onToggleProjectPublished={onToggleProjectPublished}
        onAddTodo={onAddTodo ? (r) => { setDrawerId(null); onAddTodo(r) } : undefined}
        todoCount={drawerReq ? (todoCounts?.get(drawerReq.id) ?? 0) : 0}
      />

      {/* 项目溢出 popover：项目数 > 阈值时点击 (等N个) 展示全部 */}
      {overflow &&
        createPortal(
          <>
            {/* 外部点击关闭层：z-40 */}
            <div
              className="fixed inset-0 z-40"
              onClick={() => setOverflow(null)}
            />
            {/* 面板：z-50，固定定位 */}
            <div
              className="fixed z-50 overflow-auto rounded-xl shadow-lg"
              style={{
                top: overflow.anchorTop,
                left: overflow.anchorLeft,
                width: OVERFLOW_PANEL_W,
                maxHeight: 360,
                background: 'var(--wb-surface)',
                border: '1px solid var(--wb-line)',
              }}
            >
              <div
                className="px-3 py-2 text-xs font-semibold"
                style={{
                  color: 'var(--wb-ink-3)',
                  borderBottom: '1px solid var(--wb-line)',
                  background: 'var(--wb-surface-2)',
                }}
              >
                {t('req.project.allCount', { n: requirementProjectNames(overflow.r).length })}
              </div>
              <div className="py-1">
                {requirementProjectModules(overflow.r).map(({ project, module, publishedAt }) => (
                  <div
                    key={project}
                    className="flex items-center gap-2 px-3 py-1.5 text-xs"
                    style={{ color: 'var(--wb-ink-2)' }}
                  >
                    <ProjectPublishedDot
                      project={project}
                      publishedAt={publishedAt}
                      onToggle={
                        onToggleProjectPublished
                          ? () => onToggleProjectPublished(overflow.r.id, project)
                          : undefined
                      }
                    />
                    <span
                      className={`wb-pm-name min-w-0 flex-1 truncate ${publishedAt ? 'published' : ''}`}
                      title={project}
                    >
                      {project}
                    </span>
                    <span
                      className={`wb-code module ${publishedAt ? 'published' : ''}`}
                      style={{ maxWidth: 168 }}
                      title={module || t('req.module.fullPublish')}
                    >
                      {module || t('req.module.full')}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </>,
          document.body,
        )}
    </div>
  )
}

/**
 * 「项目 / 分支」单元格：两行布局
 * - 第一行：「项目: aaa、bbb、ccc(等N个)」
 *   项目数 > PROJECT_OVERFLOW_THRESHOLD 时显示 (等N个)，点击触发 onOpenOverflow 由父级渲染 popover
 * - 第二行：「分支: <wb-code>xxx</wb-code>」
 * 颜色沿用现有 wb-chip / wb-code 风格；项目名高亮复用 highlight()。
 */
function ProjectBranchCell({
  r,
  keyword,
  showProject,
  showBranch,
  copiedBranch,
  onCopyBranch,
  onOpenOverflow,
}: {
  r: Requirement
  keyword: string
  showProject: boolean
  showBranch: boolean
  copiedBranch: string | null
  onCopyBranch: (b: string) => void
  onOpenOverflow: (e: React.MouseEvent<HTMLButtonElement>) => void
}) {
  const { t } = useI18n()
  const items = requirementProjectModules(r)
  const names = items.map((i) => i.project)
  /** 项目名 → 是否已上线（用于项目列文字上色） */
  const publishedMap = new Map(items.map((i) => [i.project, !!i.publishedAt]))
  const overflow = names.length > PROJECT_OVERFLOW_THRESHOLD
  const shown = overflow ? names.slice(0, PROJECT_OVERFLOW_THRESHOLD) : names
  return (
    <div className="flex flex-col gap-1.5">
      {showProject && (
        <div className="wb-pb-line" title={names.length > 0 ? names.join('、') : undefined}>
          <span className="wb-pb-label">{t('req.label.project')}:</span>
          {names.length > 0 ? (
            <>
              <span className="wb-pb-value">
                {shown.map((n, i) => (
                  <span key={n}>
                    {i > 0 && <span style={{ opacity: 0.5 }}>、</span>}
                    <span className={`wb-pm-name ${publishedMap.get(n) ? 'published' : ''}`}>
                      {highlight(n, keyword)}
                    </span>
                  </span>
                ))}
              </span>
              {overflow && (
                <button
                  type="button"
                  className="wb-pb-overflow"
                  onClick={(e) => {
                    e.stopPropagation()
                    onOpenOverflow(e)
                  }}
                  title={t('req.project.moreHint', { n: names.length - shown.length })}
                >
                  {t('req.project.moreSuffix', { n: names.length })}
                </button>
              )}
            </>
          ) : (
            <span style={{ color: 'var(--wb-ink-3)' }}>—</span>
          )}
        </div>
      )}
      {showBranch && (
        <div className="wb-pb-line">
          <span className="wb-pb-label">{t('req.label.branch')}:</span>
          {r.branch ? (
            <code
              onClick={(e) => {
                e.stopPropagation()
                onCopyBranch(r.branch)
              }}
              className="wb-code branch"
              style={
                copiedBranch === r.branch
                  ? { background: 'var(--wb-success-soft)', color: 'var(--wb-success)', fontWeight: 600 }
                  : undefined
              }
              title={t('req.copy.branchHint')}
            >
              {copiedBranch === r.branch ? `✓ ${t('req.copy.copied')}` : highlight(r.branch, keyword)}
            </code>
          ) : (
            <span style={{ color: 'var(--wb-ink-3)' }}>—</span>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * 「发布模块」单元格：每个项目一行「project: module」（空 module → 全量）。
 * - 行首圆点 = 该项目上线状态（分批上线场景：同一需求各项目可不同），点击可切换
 * - 已上线：整行转 success 绿；未上线：沿用 accent 色（深浅主题各有一套变量）
 * - 点击行本体复制整行文本（"project: module"）
 */
function ModuleLines({
  r,
  keyword,
  copiedModule,
  onCopyModule,
  onTogglePublished,
}: {
  r: Requirement
  keyword: string
  copiedModule: string | null
  onCopyModule: (line: string) => void
  onTogglePublished?: (id: string, project: string) => void
}) {
  const { t } = useI18n()
  const items = requirementProjectModules(r)
  if (items.length === 0) {
    return <span style={{ color: 'var(--wb-ink-3)', opacity: 0.6 }}>—</span>
  }
  return (
    <div className="flex flex-col items-start gap-1">
      {items.map(({ project, module, publishedAt }) => {
        const lineLabel = formatProjectModuleLine(project, module)
        const isCopied = copiedModule === lineLabel
        const published = !!publishedAt
        return (
          <div key={project} className="wb-pm-row">
            <ProjectPublishedDot
              project={project}
              publishedAt={publishedAt}
              onToggle={onTogglePublished ? () => onTogglePublished(r.id, project) : undefined}
            />
            <code
              onClick={(e) => {
                e.stopPropagation()
                onCopyModule(lineLabel)
              }}
              className={`wb-code module ${published ? 'published' : ''}`}
              style={
                isCopied
                  ? // 复制反馈用品牌色（与「已上线」的 success 绿区分开，避免混淆）
                    { background: BRAND_SOFT, color: 'var(--wb-brand-500)', fontWeight: 600 }
                  : undefined
              }
              title={t('req.copy.moduleHint', { label: lineLabel })}
            >
              {isCopied ? (
                `✓ ${t('req.copy.copied')}`
              ) : (
                <>
                  {highlight(project, keyword)}:{' '}
                  <span style={{ opacity: module ? 1 : 0.75 }}>
                    {highlight(module || t('req.module.full'), keyword)}
                  </span>
                </>
              )}
            </code>
          </div>
        )
      })}
    </div>
  )
}

/** 排序方向图标 */
function SortIcon({ active, dir }: { active: boolean; dir: SortDir }) {
  if (!active) {
    return (
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ opacity: 0.3 }}>
        <path d="m7 15 5 5 5-5M7 9l5-5 5 5" />
      </svg>
    )
  }
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ color: 'var(--wb-brand-500)' }}>
      {dir === 'asc' ? <path d="m7 15 5-5 5 5" /> : <path d="m7 9 5 5 5-5" />}
    </svg>
  )
}

/**
 * 移动端需求卡片（< md 屏替代表格）。
 * 结构：状态 chip + 操作图标 / 需求名（点击开抽屉）/ 备注 / 项目·分支·模块 / 时间。
 */
function RequirementCard({
  r,
  visibleFields,
  columnBlockIds,
  keyword,
  copiedBranch,
  copiedModule,
  selectMode,
  selected,
  onToggleSelect,
  onCopyBranch,
  onCopyModule,
  onToggleProjectPublished,
  onOpenOverflow,
  onOpen,
  onEdit,
  onClone,
  onAddTodo,
  todoCount,
  onDelete,
  onFilterStatus,
}: {
  r: Requirement
  visibleFields: VisibleFields
  /** 可排序字段块的顺序（与桌面表格共用，含可见性过滤） */
  columnBlockIds: FieldBlockId[]
  keyword: string
  copiedBranch: string | null
  copiedModule: string | null
  selectMode: boolean
  selected: boolean
  onToggleSelect: () => void
  onCopyBranch: (b: string) => void
  onCopyModule: (m: string) => void
  onToggleProjectPublished?: (id: string, project: string) => void
  onOpenOverflow: (e: React.MouseEvent<HTMLButtonElement>) => void
  onOpen: () => void
  onEdit: () => void
  onClone?: () => void
  /** 生成待办；undefined = 该需求状态不支持或整体未启用 */
  onAddTodo?: () => void
  todoCount: number
  onDelete: () => void
  onFilterStatus: (s: RequirementStatus) => void
}) {
  const { t } = useI18n()
  const meta = statusMeta(r.status)
  const showProject = isVisible(visibleFields, 'project')
  const showBranch = isVisible(visibleFields, 'branch')
  const showRemark = isVisible(visibleFields, 'remark')
  return (
    <div
      className="space-y-2 px-4 py-3.5"
      style={{
        background: selected ? BRAND_SOFT : undefined,
        borderBottom: '1px solid var(--wb-line)',
      }}
    >
      {/* 首行：批量模式下的复选框 + 状态 chip + 操作 */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {selectMode && (
            <input
              type="checkbox"
              checked={selected}
              onChange={onToggleSelect}
              className="h-4 w-4 cursor-pointer rounded"
              style={{ accentColor: 'var(--wb-brand-500)' }}
            />
          )}
          <button
            onClick={() => onFilterStatus(r.status)}
            className={`wb-chip st-${r.status}`}
            title={t('req.status.filterTitle', { label: meta.label })}
          >
            <span className="dot" />
            {meta.label}
          </button>
        </div>
        <div className="flex gap-1">
          {onAddTodo && <AddTodoIconButton count={todoCount} onClick={onAddTodo} />}
          <button
            onClick={onEdit}
            className="wb-icon-sm"
            title={t('req.action.edit')}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M17 3a2.85 2.85 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
            </svg>
          </button>
          {onClone && (
            <button
              onClick={onClone}
              className="wb-icon-sm"
              title={t('req.action.clone')}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
              </svg>
            </button>
          )}
          <button
            onClick={onDelete}
            className="wb-icon-sm danger"
            title={t('req.action.delete')}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6h14Z" />
            </svg>
          </button>
        </div>
      </div>

      {/* 需求名 + 备注 */}
      <div
        className="cursor-pointer font-medium leading-snug transition"
        style={{ color: 'var(--wb-ink)' }}
        onClick={onOpen}
        title={t('req.action.viewDetail')}
      >
        {highlight(r.name, keyword)}
      </div>
      {showRemark && r.remark && (
        <div
          className="line-clamp-2 text-xs leading-relaxed"
          style={{ color: 'var(--wb-ink-3)' }}
        >
          {highlight(r.remark, keyword)}
        </div>
      )}
      <RequirementBadges r={r} />

      {/* 字段块：顺序与桌面表格一致（「设置 → 列表列顺序」） */}
      {columnBlockIds.map((id) => {
        if (id === 'projectBranch') {
          return (
            <div key={id} className="text-xs">
              <ProjectBranchCell
                r={r}
                keyword={keyword}
                showProject={showProject}
                showBranch={showBranch}
                copiedBranch={copiedBranch}
                onCopyBranch={onCopyBranch}
                onOpenOverflow={onOpenOverflow}
              />
            </div>
          )
        }
        if (id === 'module') {
          return (
            <div key={id} className="text-xs">
              <ModuleLines
                r={r}
                keyword={keyword}
                copiedModule={copiedModule}
                onCopyModule={onCopyModule}
                onTogglePublished={onToggleProjectPublished}
              />
            </div>
          )
        }
        if (id === 'time') {
          return <TimeCell key={id} r={r} fields={visibleFields} wrap />
        }
        return null
      })}
    </div>
  )
}
