/**
 * SQLite 每日自动备份（保留最近 N 份，超期自动清理）
 *
 * 用法：node --no-warnings scripts/backup-db.mjs
 * 定时：pm2 按 ecosystem.config.cjs 的 cron 每天 03:17 触发
 *       （autorestart:false —— 跑完即退，pm2 不重启，到点再起一次）。
 *       触发窗口守卫（2026-12-02）：只接受本地时间 03:07~03:27 的启动，窗口外直接跳过——
 *       防 pm2 重启把 cron app 立即执行一次造成误备份（12-02 00:33 误跑事故的修复）；
 *       手动补跑设环境变量 BACKUP_FORCE_RUN=1 跳过守卫（不与 03:17 自动触发冲突）。
 * 手动：ssh 上服务器后 `cd /var/www/dev-workbench-sync && node scripts/backup-db.mjs`
 *
 * 备份方式：VACUUM INTO —— 生成一份事务一致的全量快照（含 WAL 中已提交数据），
 *           不需要额外 checkpoint，也不会长时间锁住主连接的写操作；
 *           目标文件必须不存在（脚本用 时间戳 命名，天然不冲突）。
 *
 * 保留策略：保留最近 RETENTION_DAYS 份（变量名沿用 RETENTION_DAYS，实现按份数而非天数）。
 *           只清理本脚本产生的 sync-*.db 文件，不碰其它。
 *
 * 环境变量（均可选，缺省走 config.mjs）：
 *   BACKUP_DIR             备份目录（默认 <dataDir>/backups/）
 *   BACKUP_RETENTION_DAYS  保留份数（默认 7；名称沿用旧配置键，实现按份数清理）
 *   DATA_DIR / DB_FILE     见 server/config.mjs
 */
import { DatabaseSync } from 'node:sqlite'
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { loadServerEnv, loadConfig } from '../config.mjs'

/** 触发窗口守卫：pm2 cron app 在进程重启时会被立刻执行一次，窗口外一律跳过（exit 0）。手动补跑设 BACKUP_FORCE_RUN=1。 */
function assertTriggerWindow() {
  if (process.env.BACKUP_FORCE_RUN === '1') return
  const now = new Date()
  const h = now.getHours()
  const m = now.getMinutes()
  if (h === 3 && m >= 7 && m <= 27) return
  console.log(
    `[backup] 触发窗口守卫：当前本地时间 ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}，` +
      `不在 03:07~03:27 触发窗口内，跳过执行（pm2 重启误触发防护；手动补跑请设 BACKUP_FORCE_RUN=1）`,
  )
  process.exit(0)
}
assertTriggerWindow()

const env = loadServerEnv()
const cfg = loadConfig(env)

const RETENTION_DAYS = (() => {
  const n = Number(env.BACKUP_RETENTION_DAYS ?? 7)
  return Number.isFinite(n) && n > 0 ? n : 7
})()

const BACKUP_DIR = env.BACKUP_DIR && env.BACKUP_DIR.length > 0
  ? env.BACKUP_DIR
  : join(dirname(cfg.dbFile), 'backups')

const SRC_DB = cfg.dbFile

/** 本地时区的 时间戳 文件名段：YYYYMMDD-HHMMSS */
function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  return (
    d.getFullYear() +
    p(d.getMonth() + 1) +
    p(d.getDate()) +
    '-' +
    p(d.getHours()) +
    p(d.getMinutes()) +
    p(d.getSeconds())
  )
}

/** SQL 字符串字面量转义：单引号翻倍 */
function sqlQuote(s) {
  return "'" + String(s).replace(/'/g, "''") + "'"
}

/** 清理超期备份（仅匹配 sync-*.db），保留最近 RETENTION_DAYS 份 */
function pruneOldBackups(dir, keep) {
  if (!existsSync(dir)) return { kept: 0, removed: 0 }
  const re = /^sync-\d{8}-\d{6}\.db$/
  const files = readdirSync(dir).filter((f) => re.test(f)).sort().reverse()
  const toRemove = files.slice(keep)
  for (const f of toRemove) {
    try {
      unlinkSync(join(dir, f))
    } catch {
      /* 单个清理失败不阻断整体 */
    }
  }
  return { kept: files.length - toRemove.length, removed: toRemove.length }
}

/** OpenClaw 核心配置文件（openclaw.json 含插件明文密钥，secrets.json 为密钥库） */
const OPENCLAW_FILES = [
  '/root/.openclaw/openclaw.json',
  '/root/.openclaw/secrets/secrets.json',
]

/** 备份 OpenClaw 配置文件到 openclaw/ 子目录，滚动保留 RETENTION_DAYS 份；文件不存在则跳过 */
function backupOpenclawConfigs() {
  if (!OPENCLAW_FILES.some((f) => existsSync(f))) return null
  const dir = join(BACKUP_DIR, 'openclaw')
  mkdirSync(dir, { recursive: true })
  const ts = stamp()
  for (const src of OPENCLAW_FILES) {
    if (!existsSync(src)) continue
    const base = src.split('/').pop()
    const dot = base.lastIndexOf('.')
    const name = dot > 0 ? `${base.slice(0, dot)}-${ts}${base.slice(dot)}` : `${base}-${ts}`
    copyFileSync(src, join(dir, name))
  }
  // 只清理本脚本产生的带时间戳文件
  const prefixes = OPENCLAW_FILES.map((f) => f.split('/').pop().split('.')[0])
  const re = new RegExp(`^(${prefixes.join('|')})-\\d{8}-\\d{6}\\.`)
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => re.test(f)).sort().reverse() : []
  for (const f of files.slice(RETENTION_DAYS)) {
    try {
      unlinkSync(join(dir, f))
    } catch {
      /* 单个清理失败不阻断整体 */
    }
  }
  return { dir, kept: files.length, copied: OPENCLAW_FILES.filter((f) => existsSync(f)).length }
}

function main() {
  if (!existsSync(SRC_DB)) {
    console.error(`[backup] 数据库文件不存在: ${SRC_DB}（服务可能尚未首次启动），跳过`)
    process.exit(0)
  }
  mkdirSync(BACKUP_DIR, { recursive: true })

  const dest = join(BACKUP_DIR, `sync-${stamp()}.db`)
  // VACUUM INTO 要求目标不存在；理论上 时间戳 唯一，兜底清一下
  if (existsSync(dest)) unlinkSync(dest)

  // 用独立的只读意图连接做备份，避免和主服务连接耦合
  const db = new DatabaseSync(SRC_DB, { readOnly: true })
  try {
    db.exec(`VACUUM INTO ${sqlQuote(dest)}`)
  } finally {
    db.close()
  }

  if (!existsSync(dest)) {
    console.error(`[backup] VACUUM INTO 未生成文件: ${dest}`)
    process.exit(1)
  }

  const { kept, removed } = pruneOldBackups(BACKUP_DIR, RETENTION_DAYS)
  const sizeKb = Math.max(1, Math.round((statSync(dest).size || 1) / 1024))
  console.log(
    `[backup] ✓ ${dest} (${sizeKb}KB) | 保留 ${kept} 份 | 清理 ${removed} 份 | 阈值 ${RETENTION_DAYS} 份`,
  )

  const oc = backupOpenclawConfigs()
  if (oc) console.log(`[backup] ✓ openclaw 配置 ${oc.copied} 个 → ${oc.dir} | 保留 ${oc.kept} 份`)
}

main()
