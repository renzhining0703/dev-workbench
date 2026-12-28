import { useEffect, useMemo, useState } from 'react'
import { format } from 'date-fns'
import type { Requirement, RequirementStatus, RequirementType } from '../types'
import { useStore } from '../store/StoreContext'
import { isVisible } from '../lib/fields'
import { defaultVisibleStatuses, visibleStatusOptions } from '../lib/statuses'
import { defaultStatusForNewRequirement } from '../lib/rolePresets'
import { Modal, ProjectPublishedChip } from './ui'
import { Select } from './Select'
import { WbSelect } from './WbSelect'
import { codeSelectOptions } from '../lib/timesheetCodes'
import { useI18n, statusKey, type I18nKey } from '../i18n'

export type RequirementDraft = Omit<Requirement, 'id' | 'updatedAt'>

/** 新建需求时的分支前缀：`feature/YYYYMMDD/REQ-`，日期按当时动态计算 */
const newRequirementBranchPrefix = (): string =>
  `feature/${format(new Date(), 'yyyyMMdd')}/REQ-`

const emptyDraft = (status: RequirementStatus, branch: string): RequirementDraft => ({
  name: '',
  project: '',
  projects: [],
  branch,
  prdUrl: '',
  publishModule: '',
  status,
  type: 'normal',
  createdAt: new Date().toISOString(),
  devStartTime: null,
  devEndTime: null,
  testTime: null,
  publishTime: null,
  remark: '',
  timesheetCode: '',
})

/** 需求类型下拉选项：工单/样式/bug/文案为无 PRD 类型，机器人不跟踪 PRD（显示名走 i18n） */
const requirementTypeOptions: Array<{ value: RequirementType; labelKey: I18nKey }> = [
  { value: 'normal', labelKey: 'req.type.normal' },
  { value: 'ticket', labelKey: 'req.type.ticket' },
  { value: 'style', labelKey: 'req.type.style' },
  { value: 'bug', labelKey: 'req.type.bug' },
  { value: 'copy', labelKey: 'req.type.copy' },
]

/** 时间字段：ISO -> yyyy-MM-dd，供 input[type=date] 使用 */
function toDateInput(iso: string | null): string {
  if (!iso) return ''
  return iso.slice(0, 10)
}

/** 点击输入框任意位置即唤起原生日期选择器（Firefox 等浏览器默认只有点日历 icon 才打开） */
function openDatePicker(e: React.MouseEvent<HTMLInputElement>) {
  const input = e.currentTarget
  if (typeof input.showPicker === 'function') {
    try {
      input.showPicker()
    } catch {
      /* 浏览器不支持或选择器已打开：忽略 */
    }
  }
}

/** 时间字段以 yyyy-MM-dd 存储（无时区问题，便于导出/判断） */
export function RequirementFormModal({
  open,
  initial,
  prefill,
  onClose,
  onSave,
}: {
  open: boolean
  initial: Requirement | null
  /** 克隆模式：以某个需求为模板新建；时间字段清空、状态重置 pending */
  prefill?: Requirement | null
  onClose: () => void
  onSave: (draft: RequirementDraft) => void
}) {
  const [draft, setDraft] = useState<RequirementDraft>(() =>
    emptyDraft(defaultStatusForNewRequirement(defaultVisibleStatuses()), newRequirementBranchPrefix()),
  )
  // 「+ 添加项目」下拉的开关
  const [addingProject, setAddingProject] = useState(false)

  const { projects, visibleFields, visibleStatuses, userCodes } = useStore()
  const { t } = useI18n()

  /**
   * 新建 / 克隆的默认状态：跟随当前使用视角
   * （产品视角 = 未开始，其余口径 = 待开发）。
   */
  const defaultStatus = useMemo(
    () => defaultStatusForNewRequirement(visibleStatuses),
    [visibleStatuses],
  )

  /** 分支字段被隐藏时（如产品视角）不再预填分支前缀，避免产生看不见的脏数据 */
  const defaultBranch = useMemo(
    () => (isVisible(visibleFields, 'branch') ? newRequirementBranchPrefix() : ''),
    [visibleFields],
  )

  /** 项目名 → 是否支持分模块发布（同名可能因历史种子有多条记录，任一条带标记即视为支持） */
  const moduleBasedMap = useMemo(() => {
    const map = new Map<string, boolean>()
    for (const p of projects) {
      if (p.moduleBased) map.set(p.name, true)
      else if (!map.has(p.name)) map.set(p.name, false)
    }
    return map
  }, [projects])

  /** 项目下拉选项（来自项目库，排除已选中的） */
  const projectOptions = useMemo(
    () =>
      projects
        .filter((p) => !draft.projects.some((x) => x.project === p.name))
        .map((p) => ({ value: p.name, label: p.name })),
    [projects, draft.projects],
  )

  useEffect(() => {
    if (!open) return
    if (initial) {
      // 编辑模式：所有字段原样回填
      setDraft({
        name: initial.name,
        project: initial.project,
        projects: initial.projects ?? [],
        branch: initial.branch,
        prdUrl: initial.prdUrl ?? '',
        publishModule: initial.publishModule,
        status: initial.status,
        type: initial.type ?? 'normal',
        createdAt: initial.createdAt,
        devStartTime: initial.devStartTime,
        devEndTime: initial.devEndTime,
        testTime: initial.testTime,
        publishTime: initial.publishTime,
        remark: initial.remark,
        timesheetCode: initial.timesheetCode ?? '',
      })
    } else if (prefill) {
      // 克隆模式：复制模板字段，时间清空、状态回落到当前视角默认、分支用今日新前缀
      setDraft({
        name: prefill.name ? `${prefill.name}${t('req.form.cloneSuffix')}` : '',
        project: prefill.project ?? '',
        projects: (prefill.projects ?? []).map((p) => ({ ...p })),
        branch: defaultBranch,
        // 克隆复制 PRD 链接：副本通常指向同一份需求文档
        prdUrl: prefill.prdUrl ?? '',
        publishModule: prefill.publishModule ?? '',
        status: defaultStatus,
        type: prefill.type ?? 'normal',
        createdAt: new Date().toISOString(),
        devStartTime: null,
        devEndTime: null,
        testTime: null,
        publishTime: null,
        remark: prefill.remark ?? '',
        timesheetCode: prefill.timesheetCode ?? '',
      })
    } else {
      // 新建模式
      setDraft(emptyDraft(defaultStatus, defaultBranch))
    }
    setAddingProject(false)
    // defaultStatus / defaultBranch 仅在「打开弹窗」这一刻取值，故不进依赖：
    // 避免编辑中途改偏好把表单已填内容重置
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initial, prefill])

  const set = <K extends keyof RequirementDraft>(key: K, value: RequirementDraft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }))

  const valid = draft.name.trim().length > 0

  /** 项目关联行操作 */
  const addProjectRef = (name: string) => {
    setDraft((d) => ({
      ...d,
      projects: [...d.projects, { project: name, publishModule: '' }],
    }))
    setAddingProject(false)
  }
  const removeProjectRef = (name: string) => {
    setDraft((d) => ({ ...d, projects: d.projects.filter((x) => x.project !== name) }))
  }
  const setProjectModule = (name: string, module: string) => {
    setDraft((d) => ({
      ...d,
      projects: d.projects.map((x) => (x.project === name ? { ...x, publishModule: module } : x)),
    }))
  }
  /** 切换某个项目的上线状态：未上线 → 记当前时间；已上线 → 清空（分批上线场景） */
  const toggleProjectPublished = (name: string) => {
    setDraft((d) => ({
      ...d,
      projects: d.projects.map((x) =>
        x.project === name ? { ...x, publishedAt: x.publishedAt ? null : new Date().toISOString() } : x,
      ),
    }))
  }

  const submit = () => {
    if (!valid) return
    // 兼容字段与结构化字段保持一致（旧版本前端/导出/同步兜底）
    const primary = draft.projects[0]
    onSave({
      ...draft,
      name: draft.name.trim(),
      project: primary?.project ?? '',
      publishModule: primary?.publishModule ?? '',
      projects: draft.projects.map((p) => ({
        project: p.project.trim(),
        publishModule: p.publishModule.trim(),
        // 项目维度上线时间：未上线统一写 null（同步/旧版本兼容）
        publishedAt: p.publishedAt ?? null,
      })),
      branch: draft.branch.trim(),
      prdUrl: (draft.prdUrl ?? '').trim() || undefined,
      type: draft.type ?? 'normal',
      timesheetCode: draft.timesheetCode?.trim() || undefined,
      remark: draft.remark.trim(),
    })
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={initial ? t('req.form.editTitle') : prefill ? t('req.form.cloneTitle') : t('req.form.createTitle')}
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label className="mb-1.5 block text-xs font-medium" style={{ color: 'var(--wb-ink-2)' }}>{t('req.form.name')} *</label>
          <input
            className="wb-input"
            placeholder={t('req.form.namePlaceholder')}
            value={draft.name}
            onChange={(e) => set('name', e.target.value)}
            autoFocus
          />
        </div>

        {isVisible(visibleFields, 'project') && (
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-xs font-medium" style={{ color: 'var(--wb-ink-2)' }}>
              {t('req.form.projects')}
              <span className="ml-1 text-xs" style={{ color: 'var(--wb-ink-3)' }}>
                {t('req.form.projectsHint')}
              </span>
            </label>
            <div className="space-y-2">
              {draft.projects.map((ref) => {
                const moduleBased = moduleBasedMap.get(ref.project) ?? false
                return (
                  <div
                    key={ref.project}
                    className="flex items-center gap-2 rounded-lg border border-[var(--wb-line)] px-2.5 py-1.5"
                  >
                    <span className="shrink-0 rounded-md bg-[var(--wb-surface-2)] px-2 py-0.5 text-xs font-medium" style={{ color: 'var(--wb-ink-2)' }}>
                      {ref.project}
                    </span>
                    {/* 已有模块值的项目始终显示输入框（存量数据可见可编辑），
                        否则仅项目库勾选了「支持分模块发布」才显示 */}
                    {isVisible(visibleFields, 'module') && (moduleBased || !!ref.publishModule.trim()) ? (
                      <input
                        className="wb-input h-8 flex-1 py-1 text-xs"
                        placeholder={t('req.form.modulePlaceholder')}
                        value={ref.publishModule}
                        onChange={(e) => setProjectModule(ref.project, e.target.value)}
                      />
                    ) : (
                      <span className="flex-1 text-xs" style={{ color: 'var(--wb-ink-3)' }}>
                        {t('req.module.fullPublish')}
                      </span>
                    )}
                    {/* 项目维度上线标记：各项目可分批上线，点一下切换 */}
                    <ProjectPublishedChip
                      project={ref.project}
                      publishedAt={ref.publishedAt}
                      onToggle={() => toggleProjectPublished(ref.project)}
                    />
                    <button
                      type="button"
                      className="shrink-0 rounded-md p-1 transition hover:bg-[var(--wb-surface-2)] hover:text-[var(--wb-danger)]"
                      style={{ color: 'var(--wb-ink-3)' }}
                      title={t('req.form.removeProject')}
                      onClick={() => removeProjectRef(ref.project)}
                    >
                      <svg className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                        <path d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22Z" />
                      </svg>
                    </button>
                  </div>
                )
              })}
              {addingProject ? (
                <Select
                  value={null}
                  onChange={(p) => p && addProjectRef(p)}
                  options={projectOptions}
                  placeholder={t('req.form.projectPlaceholder')}
                  clearable
                  onClear={() => setAddingProject(false)}
                />
              ) : (
                <button
                  type="button"
                  className="w-full rounded-lg border border-dashed border-[var(--wb-line-2)] px-3 py-1.5 text-xs transition hover:border-[var(--wb-brand-400)] hover:text-[var(--wb-brand-500)]"
                  style={{ color: 'var(--wb-ink-2)' }}
                  disabled={projectOptions.length === 0}
                  onClick={() => setAddingProject(true)}
                >
                  + {t('req.form.addProject')}
                  {projectOptions.length === 0 && t('req.form.allProjectsSelected')}
                </button>
              )}
            </div>
            <p className="mt-1 text-xs" style={{ color: 'var(--wb-ink-3)' }}>
              {t('req.form.projectSourceHint')}
            </p>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--wb-ink-3)' }}>
              {t('req.form.publishToggleHint')}
            </p>
          </div>
        )}

        {isVisible(visibleFields, 'branch') && (
          <div>
            <label className="mb-1.5 block text-xs font-medium" style={{ color: 'var(--wb-ink-2)' }}>{t('req.form.branch')}</label>
            <input
              className="wb-input"
              placeholder={t('req.form.branchPlaceholder')}
              value={draft.branch}
              onChange={(e) => set('branch', e.target.value)}
            />
            <p className="mt-1 text-xs" style={{ color: 'var(--wb-ink-3)' }}>
              {t('req.form.branchHint')}
            </p>
          </div>
        )}

        <div>
          <label className="mb-1.5 block text-xs font-medium" style={{ color: 'var(--wb-ink-2)' }}>{t('req.form.type')}</label>
          <Select
            value={draft.type ?? 'normal'}
            onChange={(v) => set('type', v)}
            options={requirementTypeOptions.map((o) => ({ value: o.value, label: t(o.labelKey) }))}
          />
          <p className="mt-1 text-xs" style={{ color: 'var(--wb-ink-3)' }}>
            {t('req.form.typeHint')}
          </p>
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-medium" style={{ color: 'var(--wb-ink-2)' }}>
            {t('req.form.code')}
            <span className="ml-1 text-xs" style={{ color: 'var(--wb-ink-3)' }}>({t('common.optional')})</span>
          </label>
          <WbSelect
            value={draft.timesheetCode ?? ''}
            onChange={(v) => set('timesheetCode', v)}
            options={codeSelectOptions(userCodes)}
            placeholder={t('req.form.codePlaceholder')}
            clearable
            ariaLabel={t('req.form.code')}
          />
          <p className="mt-1 text-xs" style={{ color: 'var(--wb-ink-3)' }}>
            {t('req.form.codeHint')}
          </p>
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-medium" style={{ color: 'var(--wb-ink-2)' }}>{t('req.form.prd')}</label>
          <input
            className="wb-input"
            placeholder={t('req.form.prdPlaceholder')}
            value={draft.prdUrl ?? ''}
            onChange={(e) => set('prdUrl', e.target.value)}
          />
          <p className="mt-1 text-xs" style={{ color: 'var(--wb-ink-3)' }}>
            {t('req.form.prdHint')}
          </p>
        </div>

        {isVisible(visibleFields, 'status') && (
          <div>
            <label className="mb-1.5 block text-xs font-medium" style={{ color: 'var(--wb-ink-2)' }}>{t('req.form.status')}</label>
            <Select
              value={draft.status}
              onChange={(s) => set('status', s)}
              options={visibleStatusOptions(visibleStatuses, draft.status, (sv) => t(statusKey(sv)))}
            />
          </div>
        )}

        {isVisible(visibleFields, 'createdAt') && (
          <div>
            <label className="mb-1.5 block text-xs font-medium" style={{ color: 'var(--wb-ink-2)' }}>{t('req.form.createdAt')}</label>
            <input
              type="date"
              className="wb-input"
              value={toDateInput(draft.createdAt)}
              onChange={(e) => { if (e.target.value) set('createdAt', e.target.value) }}
              onClick={openDatePicker}
            />
          </div>
        )}

        {isVisible(visibleFields, 'devStartTime') && (
          <div>
            <label className="mb-1.5 block text-xs font-medium" style={{ color: 'var(--wb-ink-2)' }}>{t('req.form.devStartTime')}</label>
            <input
              type="date"
              className="wb-input"
              value={toDateInput(draft.devStartTime)}
              onChange={(e) => set("devStartTime", e.target.value || null)}
              onClick={openDatePicker}
            />
          </div>
        )}

        {isVisible(visibleFields, 'devEndTime') && (
          <div>
            <label className="mb-1.5 block text-xs font-medium" style={{ color: 'var(--wb-ink-2)' }}>{t('req.form.devEndTime')}</label>
            <input
              type="date"
              className="wb-input"
              value={toDateInput(draft.devEndTime)}
              onChange={(e) => set("devEndTime", e.target.value || null)}
              onClick={openDatePicker}
            />
          </div>
        )}

        {isVisible(visibleFields, 'testTime') && (
          <div>
            <label className="mb-1.5 block text-xs font-medium" style={{ color: 'var(--wb-ink-2)' }}>{t('req.form.testTime')}</label>
            <input
              type="date"
              className="wb-input"
              value={toDateInput(draft.testTime)}
              onChange={(e) => set("testTime", e.target.value || null)}
              onClick={openDatePicker}
            />
          </div>
        )}

        {isVisible(visibleFields, 'publishTime') && (
          <div>
            <label className="mb-1.5 block text-xs font-medium" style={{ color: 'var(--wb-ink-2)' }}>{t('req.form.publishTime')}</label>
            <input
              type="date"
              className="wb-input"
              value={toDateInput(draft.publishTime)}
              onChange={(e) => set("publishTime", e.target.value || null)}
              onClick={openDatePicker}
            />
          </div>
        )}

        {isVisible(visibleFields, 'remark') && (
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-xs font-medium" style={{ color: 'var(--wb-ink-2)' }}>{t('req.form.remark')}</label>
            <textarea
              className="wb-input min-h-[72px] resize-y"
              placeholder={t('req.form.remarkPlaceholder')}
              value={draft.remark}
              onChange={(e) => set('remark', e.target.value)}
            />
          </div>
        )}
      </div>

      <div className="mt-6 flex justify-end gap-2">
        <button className="wb-btn-ghost" onClick={onClose}>{t('common.cancel')}</button>
        <button className="wb-btn-primary" disabled={!valid} onClick={submit}>
          {initial ? t('req.form.submitSave') : t('req.form.submitCreate')}
        </button>
      </div>
    </Modal>
  )
}
