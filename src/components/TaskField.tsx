import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { fuzzyMatch, type WbSelectOption } from './WbSelect'

/** 条目值：关联需求（reqId + 需求名）或纯自由文本（label） */
export interface TaskValue {
  reqId?: string
  label: string
}

/** 「最近使用」候选（点击直接补一条） */
export interface RecentTask {
  reqId?: string
  label: string
}

type Item =
  | { kind: 'opt'; opt: WbSelectOption; key: string }
  | { kind: 'recent'; task: RecentTask; key: string }
  | { kind: 'custom'; label: string; key: string }

interface TaskFieldProps {
  value: TaskValue
  options: WbSelectOption[]
  /** 最近用过的任务，弹层顶部直选 */
  recent?: RecentTask[]
  onChange: (next: TaskValue) => void
  placeholder?: string
  ariaLabel?: string
  /** 挂载即聚焦并展开（新加的行用，省一次点击） */
  autoFocus?: boolean
  disabled?: boolean
  /** 回车且输入框为空 → 加下一条（连续录入） */
  onEnter?: () => void
  /** 文案：最近使用 / 自定义标记 / 自定义行前缀 / 底部提示 */
  labels?: { recent: string; custom: string; useCustom: string; foot: string }
}

/**
 * 任务输入框：一个输入框同时承担「选需求」和「自己输入」两件事
 *
 * - 打字 → 模糊过滤需求；没有同名需求时弹层底部出现「用『xxx』作为自定义事项」
 * - 回车 → 选中高亮项（没打字时 = 加下一条）；点弹层外面 → 打过字就按自定义事项提交
 * - 已关联需求显示品牌圆点，纯文本显示「自」标记，一眼分清两种来源
 */
export function TaskField({
  value,
  options,
  recent = [],
  onChange,
  placeholder = '',
  ariaLabel,
  autoFocus = false,
  disabled = false,
  onEnter,
  labels,
}: TaskFieldProps) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [hl, setHl] = useState(-1)
  const [popPos, setPopPos] = useState<{ top: number; left: number; width: number } | null>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const popRef = useRef<HTMLDivElement>(null)

  const q = draft.trim()

  /** 模糊过滤：子串（label/desc/group）或 label 子序列命中 */
  const filtered = useMemo(() => {
    if (!q) return options
    const lower = q.toLowerCase()
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(lower) ||
        (o.desc ?? '').toLowerCase().includes(lower) ||
        (o.group ?? '').toLowerCase().includes(lower) ||
        fuzzyMatch(o.label.toLowerCase(), lower),
    )
  }, [options, q])

  /** 弹层条目：最近使用（仅未打字时）→ 需求分组 → 自定义兜底 */
  const items = useMemo(() => {
    const list: Item[] = []
    if (!q) for (const r of recent) list.push({ kind: 'recent', task: r, key: `r:${r.reqId ?? r.label}` })
    for (const o of filtered) list.push({ kind: 'opt', opt: o, key: `o:${o.value}` })
    if (q && !options.some((o) => o.label.toLowerCase() === q.toLowerCase())) {
      list.push({ kind: 'custom', label: q, key: `c:${q}` })
    }
    return list
  }, [q, recent, filtered, options])

  /** 选项分组：按 options 出现顺序聚合，无组名的排最前 */
  const groups = useMemo(() => {
    const list: { name: string | null; items: { item: Item; index: number }[] }[] = []
    items.forEach((item, index) => {
      if (item.kind !== 'opt') return
      const name = item.opt.group ?? null
      const g = list.find((x) => x.name === name)
      if (g) g.items.push({ item, index })
      else list.push({ name, items: [{ item, index }] })
    })
    return list
  }, [items])

  const placePop = useCallback(() => {
    const r = triggerRef.current?.getBoundingClientRect()
    if (!r) return
    setPopPos({ top: r.bottom + 4, left: r.left, width: r.width })
  }, [])

  /** 打过字但没选 → 按自定义事项提交；空输入一律不动已有值（避免误清空） */
  const commitDraft = useCallback(() => {
    const text = draft.trim()
    if (!text || text === value.label) return false
    onChange({ reqId: undefined, label: text })
    return true
  }, [draft, value.label, onChange])

  const close = useCallback(
    (commit: boolean) => {
      if (commit) commitDraft()
      setOpen(false)
      setDraft('')
      setHl(-1)
    },
    [commitDraft],
  )

  const pick = (item: Item) => {
    if (item.kind === 'opt') onChange({ reqId: item.opt.value, label: item.opt.label })
    else if (item.kind === 'recent') onChange({ reqId: item.task.reqId, label: item.task.label })
    else onChange({ reqId: undefined, label: item.label })
    setOpen(false)
    setDraft('')
    setHl(-1)
  }

  // 点击外部关闭并提交草稿（弹层 portal 到 body，点弹层不算外部）
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (wrapRef.current?.contains(t) || popRef.current?.contains(t)) return
      close(true)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open, close])

  // 打开时定位弹层；滚动/缩放跟随（fixed 定位不随页面滚动）
  useEffect(() => {
    if (!open) return
    placePop()
    const onMove = () => placePop()
    window.addEventListener('scroll', onMove, true)
    window.addEventListener('resize', onMove)
    return () => {
      window.removeEventListener('scroll', onMove, true)
      window.removeEventListener('resize', onMove)
    }
  }, [open, placePop])

  // 弹层渲染后测高：下方空间不足时翻转到触发器上方
  useEffect(() => {
    if (!open || !popPos) return
    const h = popRef.current?.offsetHeight
    if (!h || h <= 0) return
    if (popPos.top + h > window.innerHeight - 8) {
      const r = triggerRef.current?.getBoundingClientRect()
      if (!r) return
      const top = Math.max(8, r.top - h - 4)
      if (top !== popPos.top) setPopPos({ ...popPos, top })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, popPos])

  // 高亮项滚动到可视区
  useEffect(() => {
    if (!open || hl < 0) return
    popRef.current?.querySelector('[data-hl="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [open, hl])

  // 新行挂载：只聚焦，不自动展开下拉（展开会挡住刚加的行，显眼又打扰）
  useEffect(() => {
    if (!autoFocus || disabled) return
    inputRef.current?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (!open) setOpen(true)
      else setHl((h) => Math.min(h + 1, items.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (open) setHl((h) => Math.max(h - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      // 打过字：有高亮选高亮（没匹配项时高亮的就是自定义行），否则按自定义提交
      if (open && q && items[Math.max(hl, 0)]) {
        pick(items[Math.max(hl, 0)])
        return
      }
      if (q) {
        onChange({ reqId: undefined, label: q })
        setOpen(false)
        setDraft('')
        setHl(-1)
        return
      }
      // 没打字：不去重选当前值，直接加下一条
      setOpen(false)
      onEnter?.()
    } else if (e.key === 'Escape') {
      if (open) {
        e.preventDefault()
        close(false)
      }
    }
  }

  const recentItems = items.map((item, index) => ({ item, index })).filter((x) => x.item.kind === 'recent')
  const customItem = items.findIndex((i) => i.kind === 'custom')

  return (
    <div className="wb-select wb-task-field" ref={wrapRef}>
      <div
        ref={triggerRef}
        className={`wb-select-trigger ${open ? 'open' : ''} ${value.label ? 'has-val' : ''}`}
        onClick={() => {
          if (!open) setOpen(true)
          inputRef.current?.focus()
        }}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        {value.reqId ? (
          <span className="dot" />
        ) : value.label ? (
          <span className="tagx" title={labels?.custom}>{labels?.custom ?? '自'}</span>
        ) : null}
        <input
          ref={inputRef}
          className={`txt ${!open && value.label ? '' : 'ph'}`}
          value={open ? draft : value.label}
          placeholder={open ? value.label || placeholder : placeholder}
          title={value.label || undefined}
          disabled={disabled}
          aria-label={ariaLabel}
          onChange={(e) => {
            setDraft(e.target.value)
            setOpen(true)
            setHl(0)
          }}
          onKeyDown={onKeyDown}
          onBlur={(e) => {
            // Tab 走开：草稿按自定义提交（点弹层选项走 mousedown preventDefault，不会先失焦）
            const next = e.relatedTarget as Node | null
            if (next && (wrapRef.current?.contains(next) || popRef.current?.contains(next))) return
            if (open) close(true)
          }}
        />
        <span className="chev">▾</span>
      </div>

      {open && popPos &&
        createPortal(
          <div
            ref={popRef}
            className="wb-select-pop"
            role="listbox"
            style={{
              position: 'fixed',
              top: popPos.top,
              left: popPos.left,
              width: Math.max(popPos.width, 280),
              minWidth: 280,
            }}
            onMouseDown={(e) => e.preventDefault()}
          >
            {recentItems.length > 0 && (
              <div>
                <div className="wb-select-group">{labels?.recent ?? '最近使用'}</div>
                {recentItems.map(({ item, index }) => (
                  <button
                    type="button"
                    key={item.key}
                    role="option"
                    aria-selected={false}
                    data-hl={index === hl || undefined}
                    className={`wb-select-item ${index === hl ? 'hl' : ''}`}
                    onMouseEnter={() => setHl(index)}
                    onClick={() => pick(item)}
                    title={item.kind === 'recent' ? item.task.label : undefined}
                  >
                    <span className="name">{item.kind === 'recent' ? item.task.label : ''}</span>
                  </button>
                ))}
              </div>
            )}
            {groups.map((g, gi) => (
              <div key={g.name ?? `__nogroup_${gi}`}>
                {g.name && <div className="wb-select-group">{g.name}</div>}
                {g.items.map(({ item, index }) => {
                  if (item.kind !== 'opt') return null
                  const isSel = item.opt.value === value.reqId
                  return (
                    <button
                      type="button"
                      key={item.key}
                      role="option"
                      aria-selected={isSel}
                      data-hl={index === hl || undefined}
                      className={`wb-select-item ${isSel ? 'sel' : ''} ${index === hl ? 'hl' : ''}`}
                      onMouseEnter={() => setHl(index)}
                      onClick={() => pick(item)}
                      title={item.opt.label}
                    >
                      <span className="name">{item.opt.label}</span>
                      {item.opt.desc && <span className="desc">{item.opt.desc}</span>}
                      {isSel && <span className="ck">✓</span>}
                    </button>
                  )
                })}
              </div>
            ))}
            {customItem >= 0 && (
              <button
                type="button"
                key={items[customItem].key}
                role="option"
                aria-selected={false}
                data-hl={customItem === hl || undefined}
                className={`wb-select-item wb-select-custom ${customItem === hl ? 'hl' : ''}`}
                onMouseEnter={() => setHl(customItem)}
                onClick={() => pick(items[customItem])}
              >
                <span className="name">
                  {labels?.useCustom ?? '自定义事项'}「{q}」
                </span>
                <span className="desc">↵</span>
              </button>
            )}
            {items.length === 0 && <div className="wb-select-empty">—</div>}
            <div className="wb-select-foot">{labels?.foot ?? '打字可搜需求；没有匹配就直接当作自定义事项'}</div>
          </div>,
          document.body,
        )}
    </div>
  )
}
