/**
 * 工时每日提醒（17:30，台小二企微私聊）
 *
 * 用法：node --no-warnings scripts/timesheet-remind.mjs [--dry-run] [--date yyyy-MM-dd] [--only username] [--force]
 *       --dry-run         只打印名单与文案，不发送、不记已提醒
 *       --date            指定「今天」（测试用，缺省本地当天）
 *       --only            只处理这一个用户（测试用）
 *       --force           忽略「今天已提醒过」（测试用）
 * 定时：pm2 按 ecosystem.config.cjs 的 cron 每天 17:30 触发（autorestart:false，跑完即退）。
 *       触发窗口守卫（2026-12-02）：只接受本地时间 17:20~17:40 的启动，窗口外直接跳过——
 *       防 pm2 重启把 cron app 立即执行一次造成误发（12-02 00:33 重复发送事故的修复）；
 *       手动补跑用 --force 跳过守卫（--force 原本就是测试语义，不与 17:30 自动触发冲突）。
 *
 * 口径（2026-12-01 用户定）：
 *   - 只提醒已开通「每日提醒」的用户；每天最多 1 次
 *   - 当天已上报「已填」（有任意工时条目或休全天）→ 不提醒
 *   - 周末 / 法定节假日不提醒（休息日清单由前端上报，状态过期时按周末兜底）
 *   - 当天没打开过工作台（状态过期）→ 照样提醒
 *   - 自动推导开关状态不参与判定
 * 投递：工作台账号 → 企微 id 走台小二的 config/sender-map.tsv，直调 openclaw CLI
 *       （与 deliver-report.sh 同通道，不经模型之手）。未登记映射的用户跳过并列在日志里。
 */
import { readFileSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { loadServerEnv, loadConfig } from '../config.mjs'
import { openDatabase } from '../db.mjs'
import { TimesheetReminderStore } from '../store/timesheet-reminders.mjs'
import { localDateStr, localHumanDate } from '../lib/push-digest.mjs'

const args = process.argv.slice(2)
const DRY_RUN = args.includes('--dry-run')
const FORCE = args.includes('--force')
const argVal = (flag) => {
  const i = args.indexOf(flag)
  return i !== -1 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : undefined
}
const today = argVal('--date') ?? localDateStr(new Date())
const only = argVal('--only')

/** 触发窗口守卫：pm2 cron app 在进程重启时会被立刻执行一次，窗口外一律跳过（exit 0）。手动补跑传 --force。 */
function assertTriggerWindow() {
  const now = new Date()
  const h = now.getHours()
  const m = now.getMinutes()
  if (h === 17 && m >= 20 && m <= 40) return
  console.log(
    `[timesheet-remind] 触发窗口守卫：当前本地时间 ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}，` +
      `不在 17:20~17:40 触发窗口内，跳过执行（pm2 重启误触发防护；手动补跑请加 --force）`,
  )
  process.exit(0)
}
if (!FORCE) assertTriggerWindow()

const cfg = loadConfig(loadServerEnv())
const SENDER_MAP_FILE = process.env.WB_SENDER_MAP ?? '/root/.openclaw/workspace/config/sender-map.tsv'
const OPENCLAW = process.env.OPENCLAW_BIN ?? '/usr/local/bin/openclaw'

const db = openDatabase(cfg.dbFile)
const store = new TimesheetReminderStore(db)

/** 读台小二的账号映射：工作台账号 → 企微全量 id（文件缺失视为空映射，只告警不报错） */
function loadSenderMap() {
  const map = new Map()
  if (!existsSync(SENDER_MAP_FILE)) {
    console.log(`[timesheet-remind] 映射文件不存在：${SENDER_MAP_FILE}（无人可发）`)
    return map
  }
  for (const line of readFileSync(SENDER_MAP_FILE, 'utf8').split('\n')) {
    const raw = line.trim()
    if (!raw || raw.startsWith('#')) continue
    const [sid, username] = raw.split('\t')
    if (sid && username) map.set(username, sid)
  }
  return map
}

/** 今天是否休息日（不提醒） */
function isRestDay(row, date) {
  if (row.restDays.includes(date)) return true
  // 前端当天上报过 → 以它的工作日判定为准（含调休口径）
  if (row.statusDate === date) return !row.isWorkday
  // 状态过期且休息日清单不含今天：按周末兜底
  const wd = new Date(`${date}T00:00:00`).getDay()
  return wd === 0 || wd === 6
}

/** 直调 openclaw CLI 发企微私聊（与 deliver-report.sh 同通道） */
function sendWecom(sid, text) {
  return execFileSync(OPENCLAW, ['message', 'send', '--channel', 'wecom', '--target', sid, '-m', text], {
    encoding: 'utf8',
    timeout: 60_000,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

const senderMap = loadSenderMap()
const stat = { enabled: 0, rest: 0, filled: 0, notified: 0, noMap: [], sent: 0, failed: 0 }

for (const row of store.listEnabled()) {
  stat.enabled += 1
  if (only && row.username !== only) continue
  if (isRestDay(row, today)) {
    stat.rest += 1
    console.log(`[timesheet-remind] ${row.username}: 今天休息日，跳过`)
    continue
  }
  if (row.statusDate === today && row.filled) {
    stat.filled += 1
    console.log(`[timesheet-remind] ${row.username}: 今天已录入，跳过`)
    continue
  }
  if (row.lastNotifiedDate === today && !FORCE) {
    stat.notified += 1
    console.log(`[timesheet-remind] ${row.username}: 今天已提醒过，跳过`)
    continue
  }
  const sid = senderMap.get(row.username)
  if (!sid) {
    stat.noMap.push(row.username)
    console.log(`[timesheet-remind] ${row.username}: 未登记企微映射，无法私聊，跳过`)
    continue
  }

  const text =
    `${row.nickname || row.username}，今天（${localHumanDate(new Date(`${today}T00:00:00`))}）的工时还没录入，` +
    `记得去工作台「工时」页补一下。\n不想再收到提醒：工时页关掉「每日提醒」即可。`
  if (DRY_RUN) {
    console.log(`[timesheet-remind] [dry-run] → ${row.username}(${sid.slice(0, 12)}…): ${text.replace(/\n/g, ' / ')}`)
    continue
  }
  try {
    sendWecom(sid, text)
    store.markNotified(row.username, today)
    stat.sent += 1
    console.log(`[timesheet-remind] ✓ 已发送 ${row.username}`)
  } catch (err) {
    stat.failed += 1
    console.log(`[timesheet-remind] ✗ 发送失败 ${row.username}: ${err.message}`)
  }
}

db.close()
console.log(
  `[timesheet-remind] 完成 ${today}${DRY_RUN ? '（dry-run 未实际发送）' : ''}：开通 ${stat.enabled} · 休息日跳过 ${stat.rest}` +
    ` · 已录入跳过 ${stat.filled} · 已提醒跳过 ${stat.notified} · 发送 ${stat.sent} · 失败 ${stat.failed}` +
    (stat.noMap.length ? ` · 无企微映射 ${stat.noMap.length}（${stat.noMap.join(', ')}）` : ''),
)
process.exit(stat.failed > 0 ? 1 : 0)
