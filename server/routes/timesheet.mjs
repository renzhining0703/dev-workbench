/**
 * 工时提醒路由（均需登录；状态存服务端，不进同步协议）：
 *   GET  /api/timesheet/reminder → { enabled } 当前用户是否开通「每日 17:30 提醒」
 *   POST /api/timesheet/reminder { enabled } 开 / 关
 *   POST /api/timesheet/status   { date, filled, isWorkday, restDays? } 上报某日工时状态
 *
 * 口径（2026-12-01 用户定）：提醒脚本 17:30 跑，只对开通者；当天「已填」= 有任意
 * 工时条目或休全天；周末/节假日不提醒；当天没上报过照样提醒（状态过期 = 视为未填）。
 */
import { Router } from 'express'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export function createTimesheetRouter({ reminderStore, requireAuth }) {
  const router = Router()

  /** 当前用户的提醒开关 */
  router.get('/reminder', requireAuth, (req, res) => {
    const row = reminderStore.get(req.user.username)
    res.status(200).json({ ok: true, data: { enabled: row?.enabled ?? false } })
  })

  /** 开 / 关提醒 */
  router.post('/reminder', requireAuth, (req, res) => {
    const { enabled } = req.body ?? {}
    if (typeof enabled !== 'boolean') {
      return res.status(400).json({ ok: false, error: 'enabled (boolean) required' })
    }
    const row = reminderStore.setEnabled(req.user.username, enabled)
    res.status(200).json({ ok: true, data: { enabled: row.enabled } })
  })

  /** 上报某日工时状态（前端在打开页面 / 当天数据变化时调用） */
  router.post('/status', requireAuth, (req, res) => {
    const { date, filled, isWorkday, restDays } = req.body ?? {}
    if (typeof date !== 'string' || !DATE_RE.test(date)) {
      return res.status(400).json({ ok: false, error: 'date (yyyy-MM-dd) required' })
    }
    if (typeof filled !== 'boolean' || typeof isWorkday !== 'boolean') {
      return res.status(400).json({ ok: false, error: 'filled / isWorkday (boolean) required' })
    }
    if (restDays !== undefined && (!Array.isArray(restDays) || restDays.some((d) => typeof d !== 'string' || !DATE_RE.test(d)))) {
      return res.status(400).json({ ok: false, error: 'restDays must be yyyy-MM-dd strings' })
    }
    const row = reminderStore.reportStatus(req.user.username, {
      date,
      filled,
      isWorkday,
      restDays: (restDays ?? []).slice(0, 120),
    })
    res.status(200).json({ ok: true, data: { date: row.statusDate, filled: row.filled } })
  })

  return router
}
