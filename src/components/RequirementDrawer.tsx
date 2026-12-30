import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { Requirement, RequirementStatus } from '../types'
import { STATUS_FLOW, statusMeta } from '../types'
import { fmtDate, isDateToday, copyToClipboard } from '../lib/utils'
import {
  requirementModuleDisplay,
  requirementProjectDisplay,
  requirementProjectModules,
  formatProjectModuleLine,
} from '../lib/projects'
import { isVisible, type TimeFieldKey } from '../lib/fields'
import { isStatusVisible, visibleStatusOptions } from '../lib/statuses'
import { useStore } from '../store/StoreContext'
import { setAiFocusRequirement } from '../lib/aiFocus'
import { ProjectPublishedChip, usePresence } from './ui'
import { useI18n, statusKey, type I18nKey } from '../i18n'
import { Select } from './Select'

interface Props {
  requirement: Requirement | null
  onClose: () => void
  onEdit: (r: Requirement) => void
  onStatusChange: (id: string, status: RequirementStatus) => void
  /** 切换某个「需求-项目」的上线状态（分批上线）；未传时上线标记只读 */
  onToggleProjectPublished?: (id: string, project: string) => void
  /** 生成待办：仅「待开发 / 开发中」的需求展示入口；未传则隐藏 */
  onAddTodo?: (r: Requirement) => void
  /** 已有关联待办条数（按钮文案用） */
  todoCount?: number
}

/** 时间线展示顺序（显示名走 i18n） */
const TIMELINE: { key: TimeFieldKey; labelKey: I18nKey }[] = [
  { key: 'createdAt', labelKey: 'field.createdAt' },
  { key: 'devStartTime', labelKey: 'field.devStartTime' },
  { key: 'devEndTime', labelKey: 'field.devEndTime' },
  { key: 'testTime', labelKey: 'field.testTime' },
  { key: 'publishTime', labelKey: 'field.publishTime' },
]

/** 区块标题（NOVA 风格小字标签） */
function FieldLabel({ children }: { children: ReactNode }) {
  return (
    <p className="mb-1.5 block text-xs font-medium" style={{ color: 'var(--wb-ink-2)' }}>
      {children}
    </p>
  )
}

export function RequirementDrawer({
  requirement,
  onClose,
  onEdit,
  onStatusChange,
  onToggleProjectPublished,
  onAddTodo,
  todoCount = 0,
}: Props) {
  const { t } = useI18n()
  const { visibleFields, visibleStatuses } = useStore()
  const [copiedField, setCopiedField] = useState<string | null>(null)
  const { rendered, closing } = usePresence(!!requirement, 280)
  const lastRef = useRef<Requirement | null>(null)
  if (requirement) lastRef.current = requirement

  // 时间线只保留可见时间字段（全部隐藏时整个区块消失）
  const visibleTimeline = TIMELINE.filter(({ key }) => isVisible(visibleFields, key))

  useEffect(() => {
    if (!requirement) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [requirement, onClose])

  // 抽屉打开 → 上报 AI 面板焦点需求；关闭不清空（保留「最近查看的需求」供面板携带）
  useEffect(() => {
    if (requirement) setAiFocusRequirement(requirement)
  }, [requirement])

  const r = requirement ?? lastRef.current
  if (!rendered || !r) return null
  const meta = statusMeta(r.status)
  /** 每个项目的「项目: 模块 + 上线状态」；分批上线场景（>1 个项目）才单列展示 */
  const projectItems = requirementProjectModules(r)
  // 状态流转只展示可见状态；当前状态即使被隐藏也保底展示（保持 active 标记不丢）
  const visibleFlow = STATUS_FLOW.filter((s) => isStatusVisible(visibleStatuses, s) || s === r.status)

  function copyField(field: string, text: string) {
    if (!text) return
    copyToClipboard(text).then((ok) => {
      if (ok) {
        setCopiedField(field)
        setTimeout(() => setCopiedField(null), 1500)
      }
    })
  }

  return (
    <>
      {/* 遮罩 */}
      <div
        className={`fixed inset-0 z-50 bg-black/40 backdrop-blur-sm ${closing ? 'wb-overlay-out' : 'wb-overlay-in'}`}
        onClick={onClose}
      />
      {/* 抽屉面板 */}
      <div
        className={`fixed right-0 top-0 z-50 h-full w-full max-w-md overflow-y-auto shadow-2xl ${closing ? 'wb-drawer-out' : 'wb-drawer-in'}`}
        style={{ background: 'var(--wb-surface)' }}
      >
        {/* 头部 */}
        <div
          className="sticky top-0 z-10 px-5 py-4 backdrop-blur"
          style={{ borderBottom: '1px solid var(--wb-line)', background: 'var(--wb-surface)' }}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <h3 className="text-base font-semibold leading-snug" style={{ color: 'var(--wb-ink)' }}>
                {r.name}
              </h3>
              <div className="mt-1.5 flex items-center gap-2">
                <span className={`wb-chip st-${r.status}`}>
                  <span className="dot" />
                  {meta.label}
                </span>
                {isVisible(visibleFields, 'createdAt') && (
                  <span className="text-xs" style={{ color: 'var(--wb-ink-3)' }}>
                    {t('req.drawer.createdAt', { date: fmtDate(r.createdAt) })}
                  </span>
                )}
              </div>
            </div>
            <button
              onClick={onClose}
              className="shrink-0 rounded-lg p-1.5 transition"
              style={{ color: 'var(--wb-ink-3)' }}
              aria-label={t('req.drawer.close')}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        {/* 内容 */}
        <div className="space-y-5 px-5 py-5">
          {/* 状态切换 */}
          {isVisible(visibleFields, 'status') && (
            <div>
              <FieldLabel>{t('req.drawer.status')}</FieldLabel>
              <Select
                value={r.status}
                onChange={(s) => onStatusChange(r.id, s)}
                options={visibleStatusOptions(visibleStatuses, r.status, (sv) => t(statusKey(sv)))}
              />
            </div>
          )}

          {/* 关键字段 */}
          {(isVisible(visibleFields, 'project') || isVisible(visibleFields, 'branch') || isVisible(visibleFields, 'module')) && (
            <div className="space-y-3">
              {isVisible(visibleFields, 'project') && (
                <DrawerField label={t('req.drawer.projects')} value={requirementProjectDisplay(r)} />
              )}
              {isVisible(visibleFields, 'branch') && (
                <DrawerField
                  label={t('req.drawer.branch')}
                  value={r.branch}
                  copyable
                  copied={copiedField === 'branch'}
                  onCopy={() => copyField('branch', r.branch)}
                />
              )}
              {isVisible(visibleFields, 'module') && (
                <DrawerField
                  label={t('req.drawer.module')}
                  value={requirementModuleDisplay(r)}
                  copyable
                  copied={copiedField === 'module'}
                  onCopy={() => copyField('module', requirementModuleDisplay(r))}
                />
              )}
            </div>
          )}

          {/* 各项目上线状态：多项目分批上线时逐项标记（单项目时上方字段已足够，不再重复） */}
          {projectItems.length > 1 && (
            <div>
              <FieldLabel>{t('req.drawer.publishStatus')}</FieldLabel>
              <div className="space-y-1.5">
                {projectItems.map(({ project, module, publishedAt }) => (
                  <div key={project} className="flex items-center gap-2">
                    <span
                      className="min-w-0 flex-1 truncate text-xs"
                      style={{ color: 'var(--wb-ink)' }}
                      title={formatProjectModuleLine(project, module)}
                    >
                      {formatProjectModuleLine(project, module)}
                    </span>
                    <ProjectPublishedChip
                      project={project}
                      publishedAt={publishedAt}
                      onToggle={
                        onToggleProjectPublished
                          ? () => onToggleProjectPublished(r.id, project)
                          : undefined
                      }
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 时间线 */}
          {visibleTimeline.length > 0 && (
          <div>
            <FieldLabel>{t('req.drawer.timeline')}</FieldLabel>
            <div className="relative space-y-3 pl-4">
              <div
                className="absolute bottom-2 left-[5px] top-2 w-px"
                style={{ background: 'var(--wb-line)' }}
              />
              {visibleTimeline.map(({ key, labelKey }) => {
                const label = t(labelKey)
                const iso = r[key] as string | null
                const date = fmtDate(iso)
                const today = isDateToday(iso)
                const hasValue = date !== '—'
                return (
                  <div key={String(key)} className="relative flex items-center gap-2">
                    <span
                      className="absolute -left-4 h-2.5 w-2.5 rounded-full ring-2"
                      style={{
                        background: hasValue ? (today ? 'var(--wb-danger)' : 'var(--wb-brand-500)') : 'var(--wb-ink-3)',
                        boxShadow: `0 0 0 2px var(--wb-surface)`,
                        opacity: hasValue ? 1 : 0.5,
                      }}
                    />
                    <span className="w-20 shrink-0 text-xs" style={{ color: 'var(--wb-ink-3)' }}>{label}</span>
                    <span
                      className="text-sm"
                      style={{
                        color: hasValue ? (today ? 'var(--wb-danger)' : 'var(--wb-ink)') : 'var(--wb-ink-3)',
                        fontWeight: today ? 600 : 400,
                      }}
                    >
                      {date}
                      {today && (
                        <span
                          className="ml-1.5 rounded px-1 py-0.5 text-[10px] font-semibold"
                          style={{ background: 'var(--wb-danger-soft)', color: 'var(--wb-danger)' }}
                        >
                          {t('req.drawer.today')}
                        </span>
                      )}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>
          )}

          {/* 备注 */}
          {isVisible(visibleFields, 'remark') && r.remark && (
            <div>
              <FieldLabel>{t('req.drawer.remark')}</FieldLabel>
              <div
                className="whitespace-pre-wrap rounded-lg border p-3 text-sm"
                style={{ borderColor: 'var(--wb-line)', background: 'var(--wb-surface-2)', color: 'var(--wb-ink-2)' }}
              >
                {r.remark}
              </div>
            </div>
          )}

          {/* 状态流转 */}
          <div>
            <FieldLabel>{t('req.drawer.statusFlow')}</FieldLabel>
            <div className="flex flex-wrap items-center gap-1">
              {visibleFlow.map((s, i) => {
                const active = s === r.status
                const passed = visibleFlow.indexOf(r.status) > i
                return (
                  <div key={s} className="flex items-center gap-1">
                    <span
                      className="rounded px-1.5 py-0.5 text-[11px]"
                      style={
                        active
                          ? { background: 'var(--wb-brand-600)', color: '#F6EFDF', fontWeight: 600 }
                          : passed
                            ? { color: 'var(--wb-success)' }
                            : { color: 'var(--wb-ink-3)' }
                      }
                    >
                      {statusMeta(s).label}
                    </span>
                    {i < visibleFlow.length - 1 && (
                      <span style={{ color: 'var(--wb-ink-3)', opacity: 0.6 }}>→</span>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        </div>

        {/* 底部操作栏 */}
        <div
          className="sticky bottom-0 px-5 py-3 backdrop-blur"
          style={{ borderTop: '1px solid var(--wb-line)', background: 'var(--wb-surface)' }}
        >
          <button
            className="wb-btn-primary w-full"
            style={{ justifyContent: 'center' }}
            onClick={() => onEdit(r)}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M17 3a2.85 2.85 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
            </svg>
            {t('req.drawer.edit')}
          </button>
          {onAddTodo && (
            <button
              className="wb-btn-ghost mt-2 w-full"
              style={{ justifyContent: 'center' }}
              onClick={() => onAddTodo(r)}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 13V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h8" />
                <path d="M16 2v4M8 2v4M3 10h18" />
                <path d="M18 15v6M15 18h6" />
              </svg>
              {t('req.drawer.addTodo')}{todoCount > 0 ? t('req.drawer.addTodoCount', { n: todoCount }) : ''}
            </button>
          )}
        </div>
      </div>
    </>
  )
}

/** 字段行 */
function DrawerField({
  label,
  value,
  copyable,
  copied,
  onCopy,
}: {
  label: string
  value: string
  copyable?: boolean
  copied?: boolean
  onCopy?: () => void
}) {
  const { t } = useI18n()
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="shrink-0 text-xs" style={{ color: 'var(--wb-ink-3)' }}>{label}</span>
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="truncate text-sm" style={{ color: 'var(--wb-ink)' }}>
          {value || '—'}
        </span>
        {copyable && value && (
          <button
            onClick={onCopy}
            className="shrink-0 rounded p-1 transition"
            style={{ color: copied ? 'var(--wb-success)' : 'var(--wb-ink-3)' }}
            title={copied ? t('req.drawer.copied') : t('req.drawer.copy')}
          >
            {copied ? (
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M20 6 9 17l-5-5" />
              </svg>
            ) : (
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
              </svg>
            )}
          </button>
        )}
      </div>
    </div>
  )
}
