import { useEffect, useMemo, useRef, useState } from 'react'

export interface WbSelectOption {
  value: string
  /** 主文案（需求名），超宽 truncate + title */
  label: string
  /** 右侧弱化说明（所属项目 / 待办数） */
  desc?: string
  /** 分组名，按出现顺序聚合显示 */
  group?: string
}

interface WbSelectProps {
  value: string
  options: WbSelectOption[]
  /** 传 '' 表示清除 */
  onChange: (value: string) => void
  placeholder?: string
  /** 需求列表场景开：弹层顶部搜索框 */
  searchable?: boolean
  /** 弹层底部出现「清除选择」项 */
  clearable?: boolean
  disabled?: boolean
  ariaLabel?: string
  /** 弹层最小宽，默认 240 */
  popMinWidth?: number
}

/** 全站唯一下拉组件：触发器 + 弹层（搜索/分组/键盘导航/清除），wb-* 设计语言 */
export function WbSelect({
  value,
  options,
  onChange,
  placeholder = '请选择…',
  searchable = false,
  clearable = false,
  disabled = false,
  ariaLabel,
  popMinWidth = 240,
}: WbSelectProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [hl, setHl] = useState(-1)
  const wrapRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  const selected = options.find((o) => o.value === value)

  // 搜索过滤：匹配主文案或弱化说明
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return options
    return options.filter(
      (o) => o.label.toLowerCase().includes(q) || (o.desc ?? '').toLowerCase().includes(q),
    )
  }, [options, query])

  // 分组渲染：按 options 出现顺序聚合，无组名的排最前
  const groups = useMemo(() => {
    const list: { name: string | null; items: { opt: WbSelectOption; index: number }[] }[] = []
    filtered.forEach((opt, index) => {
      const name = opt.group ?? null
      const g = list.find((x) => x.name === name)
      if (g) g.items.push({ opt, index })
      else list.push({ name, items: [{ opt, index }] })
    })
    return list
  }, [filtered])

  // 点击外部 / Esc 关闭
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  // 打开时：聚焦搜索框、高亮当前选中项
  useEffect(() => {
    if (!open) return
    setQuery('')
    const idx = filtered.findIndex((o) => o.value === value)
    setHl(idx)
    if (searchable) searchRef.current?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // 高亮项滚动到可视区
  useEffect(() => {
    if (!open || hl < 0) return
    wrapRef.current?.querySelector('[data-hl="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [open, hl])

  const flat = useMemo(() => groups.flatMap((g) => g.items), [groups])

  const pick = (opt: WbSelectOption) => {
    onChange(opt.value)
    setOpen(false)
  }

  const onTriggerKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return
    if (!open) {
      if (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === ' ') {
        e.preventDefault()
        setOpen(true)
      }
      return
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setHl((h) => Math.min(h + 1, flat.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setHl((h) => Math.max(h - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const item = flat[hl]
      if (item) pick(item.opt)
    }
  }

  const onPopKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setHl((h) => Math.min(h + 1, flat.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setHl((h) => Math.max(h - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const item = flat[hl]
      if (item) pick(item.opt)
    }
  }

  return (
    <div className="wb-select" ref={wrapRef} onKeyDown={onPopKeyDown}>
      <button
        type="button"
        className={`wb-select-trigger ${open ? 'open' : ''} ${selected ? 'has-val' : ''}`}
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={onTriggerKeyDown}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
      >
        {selected && <span className="dot" />}
        <span className={`txt ${selected ? '' : 'ph'}`} title={selected?.label}>
          {selected ? selected.label : placeholder}
        </span>
        <span className="chev">▾</span>
      </button>

      {open && (
        <div className="wb-select-pop" role="listbox" style={{ minWidth: popMinWidth }}>
          {searchable && (
            <div className="wb-select-search">
              <span aria-hidden="true" style={{ fontSize: 11, color: 'var(--wb-ink-3)' }}>🔍</span>
              <input
                ref={searchRef}
                value={query}
                placeholder="搜索需求名或项目…"
                onChange={(e) => {
                  setQuery(e.target.value)
                  setHl(0)
                }}
                onKeyDown={(e) => {
                  // 搜索框内 ↑↓/Enter 走列表导航，避免触发触发器逻辑
                  if (['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) onPopKeyDown(e)
                }}
                aria-label="搜索选项"
              />
            </div>
          )}
          {flat.length === 0 ? (
            <div className="wb-select-empty">没有匹配的需求</div>
          ) : (
            groups.map((g, gi) => (
              <div key={g.name ?? `__nogroup_${gi}`}>
                {g.name && <div className="wb-select-group">{g.name}</div>}
                {g.items.map(({ opt, index }) => {
                  const isSel = opt.value === value
                  const isHl = index === hl
                  return (
                    <button
                      type="button"
                      key={opt.value}
                      role="option"
                      aria-selected={isSel}
                      data-hl={isHl || undefined}
                      className={`wb-select-item ${isSel ? 'sel' : ''} ${isHl ? 'hl' : ''}`}
                      onMouseEnter={() => setHl(index)}
                      onClick={() => pick(opt)}
                      title={opt.label}
                    >
                      <span className="name">{opt.label}</span>
                      {opt.desc && <span className="desc">{opt.desc}</span>}
                      {isSel && <span className="ck">✓</span>}
                    </button>
                  )
                })}
              </div>
            ))
          )}
          {clearable && (
            <button
              type="button"
              className="wb-select-item clear"
              style={{ width: '100%' }}
              onClick={() => {
                onChange('')
                setOpen(false)
              }}
            >
              ✕ 清除选择
            </button>
          )}
        </div>
      )}
    </div>
  )
}
