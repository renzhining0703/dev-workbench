/**
 * 工时每日提醒访问（SQLite）
 *
 * 一人一行：enabled 是用户自愿开通的开关；status_* 是前端最近一次上报的
 * 「某日是否已录工时」。提醒脚本只看「今天是否已填」，状态日期不是今天就当未填。
 */
export class TimesheetReminderStore {
  /** @param {import('node:sqlite').DatabaseSync} db */
  constructor(db) {
    this.db = db
    this._get = db.prepare(
      'SELECT username, enabled, status_date, filled, is_workday, rest_days, updated_at, last_notified_date FROM timesheet_reminders WHERE username = ?',
    )
    // 开关 upsert：没行就建，有行只改开关（不动上报状态）
    this._setEnabled = db.prepare(`
      INSERT INTO timesheet_reminders (username, enabled, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(username) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at
    `)
    this._report = db.prepare(`
      INSERT INTO timesheet_reminders (username, enabled, status_date, filled, is_workday, rest_days, updated_at)
      VALUES (?, 0, ?, ?, ?, ?, ?)
      ON CONFLICT(username) DO UPDATE SET
        status_date = excluded.status_date,
        filled      = excluded.filled,
        is_workday  = excluded.is_workday,
        rest_days   = excluded.rest_days,
        updated_at  = excluded.updated_at
    `)
    this._listEnabled = db.prepare(`
      SELECT r.username, r.status_date, r.filled, r.is_workday, r.rest_days, r.last_notified_date, u.nickname
      FROM timesheet_reminders r JOIN users u ON u.username = r.username
      WHERE r.enabled = 1 ORDER BY r.username
    `)
    this._markNotified = db.prepare(
      'UPDATE timesheet_reminders SET last_notified_date = ? WHERE username = ?',
    )
    this._countEnabled = db.prepare('SELECT COUNT(*) AS n FROM timesheet_reminders WHERE enabled = 1')
  }

  /** 行 → 纯对象；没行返回 null（= 未开通） */
  _row(row) {
    if (!row) return null
    return {
      username: row.username,
      enabled: row.enabled === 1,
      statusDate: row.status_date,
      filled: row.filled === null ? null : row.filled === 1,
      isWorkday: row.is_workday === null ? null : row.is_workday === 1,
      restDays: JSON.parse(row.rest_days || '[]'),
      updatedAt: row.updated_at,
      lastNotifiedDate: row.last_notified_date,
    }
  }

  /** 某用户的提醒设置（没开通过返回 null） */
  get(username) {
    return this._row(this._get.get(username))
  }

  /** 开 / 关提醒（没行则建） */
  setEnabled(username, enabled) {
    this._setEnabled.run(username, enabled ? 1 : 0, new Date().toISOString())
    return this._row(this._get.get(username))
  }

  /** 前端上报「某日工时状态」（不带开关字段，不改变 enabled） */
  reportStatus(username, { date, filled, isWorkday, restDays = [] }) {
    this._report.run(
      username,
      date,
      filled ? 1 : 0,
      isWorkday ? 1 : 0,
      JSON.stringify(restDays),
      new Date().toISOString(),
    )
    return this._row(this._get.get(username))
  }

  /** 已开通提醒的全部用户（含昵称，供提醒脚本拼文案） */
  listEnabled() {
    return this._listEnabled.all().map((r) => ({ ...this._row(r), nickname: r.nickname }))
  }

  /** 记录当天已提醒 */
  markNotified(username, date) {
    this._markNotified.run(date, username)
  }

  countEnabled() {
    return this._countEnabled.get().n
  }
}
