import { useMemo, useState } from 'react'
import { useStore } from '../store/StoreContext'
import { TIMESHEET_CODES, type TimesheetCodeDef } from '../lib/timesheetCodes'
import { Modal } from './ui'

/**
 * 工时code 管理弹窗：内置字典（随部署更新，只读）+ 用户自定义项（页面增删，随账号跨设备同步）。
 * 自定义项与内置项在全量下拉里合并展示；code 全串重复时内置项胜出，新增时即行拦截。
 */
export function CodeManagerModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { userCodes, setUserCodes } = useStore()

  const [newCode, setNewCode] = useState('')
  const [newType, setNewType] = useState('')
  const [msg, setMsg] = useState('')

  // 项目类型候选：内置字典出现过的全部类型 + 已有自定义项的类型（去重），供新增时快速点选
  const typeCandidates = useMemo(() => {
    const set = new Set<string>()
    for (const d of TIMESHEET_CODES) if (d.type) set.add(d.type)
    for (const d of userCodes) if (d.type) set.add(d.type)
    return [...set].sort()
  }, [userCodes])

  if (!open) return null

  const flash = (text: string) => {    setMsg(text)
    window.setTimeout(() => setMsg(''), 2500)
  }

  const builtInSet = new Set(TIMESHEET_CODES.map((d) => d.code))

  const addCode = () => {
    const code = newCode.trim()
    if (!code) {
      flash('code 不能为空')
      return
    }
    if (builtInSet.has(code) || userCodes.some((d) => d.code === code)) {
      flash('该 code 已存在（内置或已添加）')
      return
    }
    setUserCodes([...userCodes, { code, type: newType.trim() }])
    setNewCode('')
    setNewType('')
    flash('已添加，下拉里立即可用')
  }

  const removeCode = (code: string) => {
    setUserCodes(userCodes.filter((d) => d.code !== code))
    flash('已删除')
  }

  return (
    <Modal open={open} onClose={onClose} title="工时 code 管理" width="max-w-xl">
      {/* 新增表单 */}
      <div className="flex items-end gap-2 mb-4">
        <div className="flex-1 min-w-0">
          <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--wb-ink-2)' }}>
            code（全串，如 C2026-X-XXX项目名）
          </label>
          <input
            className="wb-input"
            value={newCode}
            placeholder="输入新 code"
            onChange={(e) => setNewCode(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && addCode()}
          />
        </div>
        <div className="flex-1 min-w-0">
          <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--wb-ink-2)' }}>
            项目类型（可留空）
          </label>
          <input
            className="wb-input"
            value={newType}
            placeholder="如：福利项目"
            onChange={(e) => setNewType(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && addCode()}
          />
        </div>
        <button className="wb-btn-soft shrink-0" onClick={addCode}>
          添加
        </button>
      </div>
      {/* 常见类型快速填充 */}
      <div className="flex flex-wrap items-center gap-1.5 mb-4">
        <span className="text-xs" style={{ color: 'var(--wb-ink-3)' }}>
          常用类型：
        </span>
        {typeCandidates.map((t) => (
          <button
            key={t}
            className="wb-btn-ghost"
            style={{ padding: '2px 8px', fontSize: 11 }}
            onClick={() => setNewType(t)}
          >
            {t}
          </button>
        ))}
      </div>
      {msg && (
        <p className="mb-3 text-xs" style={{ color: 'var(--wb-brand-400)' }} role="status">
          {msg}
        </p>
      )}

      {/* 自定义项列表（可删） */}
      {userCodes.length > 0 && (
        <div className="mb-4">
          <p className="mb-1.5 text-xs font-medium" style={{ color: 'var(--wb-ink-2)' }}>
            自定义（{userCodes.length}）· 随账号跨设备同步
          </p>
          <ul className="flex flex-col gap-1">
            {userCodes.map((d) => (
              <li
                className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5"
                style={{ border: '1px solid var(--wb-line)' }}
              >
                <div className="min-w-0">
                  <span className="block truncate text-xs font-medium">{d.code}</span>
                  {d.type && (
                    <span className="block text-[10px]" style={{ color: 'var(--wb-ink-3)' }}>
                      {d.type}
                    </span>
                  )}
                </div>
                <button
                  className="wb-btn-ghost shrink-0 px-2 py-0.5 text-xs hover:text-red-500"
                  onClick={() => removeCode(d.code)}
                  aria-label={`删除 ${d.code}`}
                >
                  删除
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* 内置字典（只读） */}
      <div>
        <p className="mb-1.5 text-xs font-medium" style={{ color: 'var(--wb-ink-2)' }}>
          内置字典（{TIMESHEET_CODES.length}）· 随部署更新，只读
        </p>
        <ul className="flex flex-col gap-0.5 max-h-56 overflow-y-auto">
          {TIMESHEET_CODES.map((d: TimesheetCodeDef) => (
            <li key={d.code} className="flex items-center justify-between gap-2 px-2.5 py-1 rounded-lg" style={{ background: 'var(--wb-surface-2)' }}>
              <span className="min-w-0 truncate text-xs" style={{ color: 'var(--wb-ink-2)' }}>
                {d.code}
              </span>
              <span className="shrink-0 text-[10px]" style={{ color: 'var(--wb-ink-3)' }}>
                {d.type}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </Modal>
  )
}
