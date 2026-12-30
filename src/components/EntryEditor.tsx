import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import type { ManualEntry } from '../lib/timesheet'
import type { useI18n } from '../i18n'
import { TaskField, type RecentTask } from './TaskField'
import type { WbSelectOption } from './WbSelect'

interface EntryEditorProps {
  title: string
  list: ManualEntry[]
  /** 当天额度（正常 8h / 半休 4h / 加班 4h·8h） */
  cap: number
  addLabel: string
  /** 追加一条（时长由编辑器按剩余额度给，不动已有行） */
  onAdd: (entry: ManualEntry) => void
  onUpdate: (idx: number, patch: Partial<ManualEntry>) => void
  onRemove: (idx: number) => void
  /** 按额度把各行等分（想回到「自动平摊」时点一下） */
  onEvenSplit: () => void
  reqOptions: WbSelectOption[]
  recent: RecentTask[]
  t: ReturnType<typeof useI18n>['t']
}

/** 有效条目：关联了需求或填了事项名（空占位行不进合计、不产出工时） */
function isValidEntry(m: ManualEntry): boolean {
  return !!m.reqId || m.label.trim() !== ''
}

/**
 * 当天任务编辑器（工作日手动录入与周末加班共用）
 *
 * 一行 = 一个任务输入框（选需求 or 自己输入，二合一）+ 0.5h 步进时长 + 删除：
 *  - 增删行时其余行自动平分额度，手动改过时长的那行锁定不动
 *  - 回车连续录入：新行挂载即聚焦；输入框为空时回车 = 加下一条
 *  - 顶部额度进度条：还差 / 已满 / 超出三态一眼可见，多行时可一键均分
 *  - 空态才显示「快速添加」胶囊（最近用过的任务）；有行之后不再占位，弹层里仍常驻
 */
export function EntryEditor({
  title,
  list,
  cap,
  addLabel,
  onAdd,
  onUpdate,
  onRemove,
  onEvenSplit,
  reqOptions,
  recent,
  t,
}: EntryEditorProps) {
  // 退出中的行：删除后数据立即移除，这行保留 260ms 播收起动画
  const [ghosts, setGhosts] = useState<{ key: number; entry: ManualEntry; index: number }[]>([])
  const timers = useRef<number[]>([])
  /** 新加的行挂载时自动聚焦（省一次点击） */
  const [focusIdx, setFocusIdx] = useState<number | null>(null)

  useEffect(
    () => () => {
      timers.current.forEach((id) => window.clearTimeout(id))
      timers.current = []
    },
    [],
  )

  // 挂载时若末行是空占位（如「自动推导日 → 转为手动」带进来的新行），直接聚焦它
  useEffect(() => {
    const last = list[list.length - 1]
    if (last && !isValidEntry(last)) setFocusIdx(list.length - 1)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const done = useMemo(
    () => Math.round(list.filter(isValidEntry).reduce((s, m) => s + m.hours, 0) * 10) / 10,
    [list],
  )
  const remaining = Math.max(0, Math.round((cap - done) * 10) / 10)
  const over = Math.max(0, Math.round((done - cap) * 10) / 10)
  const state = over > 0 ? 'over' : remaining === 0 && cap > 0 ? 'full' : 'part'
  const pct = cap > 0 ? Math.min(100, Math.round((done / cap) * 100)) : done > 0 ? 100 : 0

  const addRow = (preset?: RecentTask) => {
    onAdd({ reqId: preset?.reqId, label: preset?.label ?? '', hours: remaining })
    setFocusIdx(list.length)
  }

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

  const stepHours = (i: number, cur: number, delta: number, ghost: boolean) => {
    if (ghost) return
    const next = Math.min(24, Math.max(0, Math.round((cur + delta) * 10) / 10))
    onUpdate(i, { hours: next })
  }

  /** 行内容：正常行与退出中的 ghost 共用同一结构，保证高度一致、收起时后续行平滑上移 */
  const renderEntry = (m: ManualEntry, i: number, ghost: boolean) => (
    <>
      <div className="wb-ts-entry-main">
        <TaskField
          value={{ reqId: m.reqId, label: m.label }}
          options={reqOptions}
          recent={recent}
          onChange={(v) => {
            if (ghost) return
            onUpdate(i, { reqId: v.reqId, label: v.label })
          }}
          placeholder={t('ts.entry.placeholder')}
          ariaLabel={t('ts.entry.linkAria')}
          autoFocus={!ghost && focusIdx === i}
          disabled={ghost}
          onEnter={() => addRow()}
          labels={{
            recent: t('ts.entry.recent'),
            custom: t('ts.entry.customTag'),
            useCustom: t('ts.entry.useCustom'),
            foot: t('ts.entry.fieldHint'),
          }}
        />
      </div>
      <div className="wb-ts-entry-hours">
        {/* 时长胶囊：− 数值 ＋ 合成一个浅底小组件，避免一行里套好几个框 */}
        <div
          className={`wb-ts-hours-pill ${m.fixed ? 'is-fixed' : ''}`}
          title={m.fixed ? t('ts.entry.fixedHint') : undefined}
        >
          <button
            type="button"
            className="wb-ts-step"
            onClick={() => stepHours(i, m.hours, -0.5, ghost)}
            aria-label={t('ts.entry.decAria')}
            disabled={ghost || m.hours <= 0}
          >
            −
          </button>
          <HoursInput
            value={m.hours}
            onChange={(h) => {
              if (!ghost) onUpdate(i, { hours: h })
            }}
            ariaLabel={t('ts.entry.hoursAria')}
            disabled={ghost}
          />
          <button
            type="button"
            className="wb-ts-step"
            onClick={() => stepHours(i, m.hours, 0.5, ghost)}
            aria-label={t('ts.entry.incAria')}
            disabled={ghost || m.hours >= 24}
          >
            ＋
          </button>
        </div>
        <span>h</span>
        <button
          type="button"
          className="wb-ts-del"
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
    <div className="wb-ts-edit">
      <div className="wb-ts-edit-head">
        <span className="title">{title}</span>
        <div className="wb-ts-quota">
          <div className="bar">
            <i className={state} style={{ width: `${pct}%` }} />
          </div>
          <b className={state} key={state}>
            {t('ts.entry.total', { done, cap })}
          </b>
          <span className="hint">
            {over > 0
              ? t('ts.entry.over', { n: over })
              : remaining > 0
                ? t('ts.entry.left', { n: remaining })
                : t('ts.entry.full')}
          </span>
          {list.length > 1 && (
            <button type="button" className="wb-ts-mini" onClick={onEvenSplit} title={t('ts.entry.evenHint')}>
              {t('ts.entry.even')}
            </button>
          )}
        </div>
      </div>

      {list.length > 0 || ghosts.length > 0 ? (
        <ul className="wb-ts-entries">
          {slots.map((i) => {
            const ghostsAt = ghosts.filter((g) => Math.max(0, Math.min(g.index, list.length)) === i)
            return (
              <Fragment key={`slot-${i}`}>
                {ghostsAt.map((g) => (
                  <li key={`x-${g.key}`} className="wb-ts-entry is-edit wb-row-exit" aria-hidden="true">
                    {renderEntry(g.entry, g.index, true)}
                  </li>
                ))}
                {i < list.length && (
                  <li key={i} className="wb-ts-entry is-edit">
                    {renderEntry(list[i], i, false)}
                  </li>
                )}
              </Fragment>
            )
          })}
        </ul>
      ) : null}

      {/* 空态才给「快速添加」：有任务之后这一排胶囊就是纯噪音，弹层里仍能选到最近任务 */}
      {list.length === 0 && recent.length > 0 && (
        <div className="wb-ts-recent">
          <span className="lbl">{t('ts.entry.quickAdd')}</span>
          {recent.slice(0, 4).map((r) => (
            <button
              type="button"
              key={r.reqId ?? `l:${r.label}`}
              className="wb-ts-chip"
              onClick={() => addRow(r)}
              title={t('ts.entry.recentHint', { label: r.label })}
            >
              + {r.label}
            </button>
          ))}
        </div>
      )}

      <button type="button" className="wb-ts-add-row" onClick={() => addRow()}>
        <span className="plus">＋</span>
        {addLabel}
        <kbd>Enter</kbd>
      </button>
    </div>
  )
}

interface HoursInputProps {
  value: number
  onChange: (hours: number) => void
  ariaLabel?: string
  disabled?: boolean
}

/** 时长输入：文本态可自由敲（0.5 / 1.5 / 8），失焦或回车归一为 0–24 的一位小数 */
function HoursInput({ value, onChange, ariaLabel, disabled }: HoursInputProps) {
  const [draft, setDraft] = useState(String(value))
  useEffect(() => setDraft(String(value)), [value])

  const commit = () => {
    const n = Number(draft)
    if (draft.trim() === '' || Number.isNaN(n)) {
      setDraft(String(value))
      return
    }
    const v = Math.min(24, Math.max(0, Math.round(n * 10) / 10))
    setDraft(String(v))
    // 值没变就不回写，避免无谓的落盘
    if (v !== value) onChange(v)
  }

  return (
    <input
      type="text"
      inputMode="decimal"
      value={draft}
      disabled={disabled}
      aria-label={ariaLabel}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          commit()
          e.currentTarget.blur()
        }
      }}
    />
  )
}
