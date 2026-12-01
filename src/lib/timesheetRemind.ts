/**
 * 工时每日提醒（服务端接口客户端）：开关 + 「今天是否已录」状态上报
 *
 * 服务端只存轻量状态（不进同步协议），17:30 由服务器脚本经台小二企微私聊提醒未录的人。
 * 401 处理：与 sync / push 层一致，触发 AuthContext 的登录框。
 */
import { SYNC_API } from './syncConfig'
import { emitUnauthorized } from '../store/AuthContext'

/** 上报给服务端的「某日工时状态」 */
export interface TimesheetStatusReport {
  date: string
  filled: boolean
  isWorkday: boolean
  /** 未来一段时间的休息日（服务端没有节假日数据，由前端带过去） */
  restDays: string[]
}

/** 带 token 请求 JSON 接口；失败返回 null（401 顺带触发登录框） */
async function request<T>(token: string, method: 'GET' | 'POST', path: string, body?: unknown): Promise<T | null> {
  try {
    const res = await fetch(`${SYNC_API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'omit',
    })
    if (res.status === 401) {
      emitUnauthorized('')
      return null
    }
    if (!res.ok) return null
    const data = (await res.json()) as { ok?: boolean; data?: T } | null
    return data?.ok ? (data.data ?? null) : null
  } catch {
    return null
  }
}

/** 当前用户是否开通「每日提醒」（拿不到按未开通） */
export async function fetchReminderEnabled(token: string): Promise<boolean> {
  const data = await request<{ enabled: boolean }>(token, 'GET', '/timesheet/reminder')
  return data?.enabled === true
}

/** 开 / 关「每日提醒」 */
export async function setReminderEnabled(token: string, enabled: boolean): Promise<boolean> {
  const data = await request<{ enabled: boolean }>(token, 'POST', '/timesheet/reminder', { enabled })
  return data?.enabled === enabled
}

/** 上报某日工时状态（失败静默，下次状态变化会再报） */
export async function reportTimesheetStatus(token: string, report: TimesheetStatusReport): Promise<boolean> {
  const data = await request<{ date: string }>(token, 'POST', '/timesheet/status', report)
  return data?.date === report.date
}
