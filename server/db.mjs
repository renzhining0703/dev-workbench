/**
 * SQLite 数据库初始化（node:sqlite，Node ≥ 22.5 内置，零原生编译）
 *
 * - WAL 模式：读写并发安全，pm2 reload 不丢事务
 * - 外键约束开启
 * - PRAGMA user_version 做 schema 版本迁移（未来加表只需 bump SCHEMA_VERSION）
 *
 * 全部数据库访问都经由本模块创建的连接；
 * 若 node:sqlite 实验性 API 出问题，替换为 better-sqlite3 只需改本文件。
 */
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

export const SCHEMA_VERSION = 6

const SCHEMA_V1 = `
CREATE TABLE IF NOT EXISTS users (
  username   TEXT PRIMARY KEY,
  pw_hash    TEXT NOT NULL,
  salt       TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,          -- 存 token 的 SHA-256，不存明文
  username   TEXT NOT NULL REFERENCES users(username) ON DELETE CASCADE,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_username ON sessions(username);

CREATE TABLE IF NOT EXISTS snapshots (
  username TEXT PRIMARY KEY REFERENCES users(username) ON DELETE CASCADE,
  data     TEXT NOT NULL                 -- 快照整包 JSON（LWW 合并逻辑与 v1 完全一致）
);
`

/**
 * v2：users 增加昵称列。
 * - 旧用户回填 nickname = username（与注册默认行为一致，保证列非空）
 * - ALTER TABLE ADD COLUMN 不支持 IF NOT EXISTS，必须由 migrate() 按版本号门控执行
 */
const SCHEMA_V2 = `
ALTER TABLE users ADD COLUMN nickname TEXT;
UPDATE users SET nickname = username WHERE nickname IS NULL;
`

/**
 * v3：Web Push 订阅表。
 * - 复合主键 (username, endpoint)：同一浏览器多账号登录各自成行；
 *   同账号同设备重复注册走 upsert 覆盖（见 store）
 * - keys 存 subscription.getKey('p256dh') / getKey('auth') 的 base64url（web-push 可直接用）
 * - last_error：投递失败原因（404/410 等），供运维排查；成功推送后清空
 * - user_agent：订阅时浏览器的 UA，方便识别同一账号下不同设备
 */
const SCHEMA_V3 = `
CREATE TABLE IF NOT EXISTS push_subscriptions (
  username   TEXT NOT NULL REFERENCES users(username) ON DELETE CASCADE,
  endpoint   TEXT NOT NULL,
  keys       TEXT NOT NULL,             -- JSON: { p256dh, auth }
  user_agent TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_error TEXT,
  PRIMARY KEY (username, endpoint)
);
CREATE INDEX IF NOT EXISTS idx_push_subs_username ON push_subscriptions(username);
`

/**
 * v4：AI 面板上下文表。
 * - id 为签名上下文标识（ctx-<32hex>），HMAC 签名存 signature 列，agent 凭 id 换取
 * - payload 为最小化上下文 JSON（服务端裁剪字段，不透传原始对象）
 * - fetched_at 记录 agent 最近一次取回时间（诊断用，可重复读取）
 * - 过期超过 24h 的行由创建时惰性 GC 清理
 */
const SCHEMA_V4 = `
CREATE TABLE IF NOT EXISTS ai_contexts (
  id         TEXT PRIMARY KEY,
  username   TEXT NOT NULL REFERENCES users(username) ON DELETE CASCADE,
  payload    TEXT NOT NULL,
  signature  TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  fetched_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_ai_contexts_username ON ai_contexts(username);
`

/**
 * v5：AI 面板聊天历史（跨端同步）
 * - 每用户一行，messages 为最近 20 条消息 JSON，updated_at 为服务端写入时间（LWW 依据）
 * - 整体覆盖式保存：最近活跃设备的列表胜出，另一端打开面板时自动拉取
 */
const SCHEMA_V5 = `
CREATE TABLE IF NOT EXISTS ai_chat_history (
  username   TEXT PRIMARY KEY REFERENCES users(username) ON DELETE CASCADE,
  messages   TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`

/**
 * v6：工时每日提醒（前端轻量状态上报，不进同步协议）。
 * - 每用户一行：enabled 为自愿开通开关；status_date/filled/is_workday 为前端最近一次
 *   上报的「某日是否已录工时」（过期即视为未录，由提醒脚本判定）
 * - rest_days：前端上报的未来休息日（周末+法定节假日，含调休口径）JSON 数组，
 *   供脚本在用户当天没开过工作台时也能跳过节假日
 * - last_notified_date：当天已提醒过则不重复
 */
const SCHEMA_V6 = `
CREATE TABLE IF NOT EXISTS timesheet_reminders (
  username           TEXT PRIMARY KEY REFERENCES users(username) ON DELETE CASCADE,
  enabled            INTEGER NOT NULL DEFAULT 0,
  status_date        TEXT,
  filled             INTEGER,
  is_workday         INTEGER,
  rest_days          TEXT NOT NULL DEFAULT '[]',
  updated_at         TEXT NOT NULL,
  last_notified_date TEXT
);
`

/**
 * 打开（或创建）数据库并应用 schema。
 * @param {string} file 数据库文件路径
 * @returns {import('node:sqlite').DatabaseSync}
 */
export function openDatabase(file) {
  mkdirSync(dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  // busy_timeout 必须最先设置：push-daily / backup 等脚本会开第二个连接写库，
  // WAL 下仍是单写者，默认 busy_timeout=0 时撞上主服务写入会立刻抛 SQLITE_BUSY
  db.exec('PRAGMA busy_timeout = 5000')
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA foreign_keys = ON')
  migrate(db)
  return db
}

/** 每个版本一步：{ 版本号, 该步的 DDL } */
const MIGRATION_STEPS = [
  { version: 1, sql: SCHEMA_V1 },
  { version: 2, sql: SCHEMA_V2 },
  { version: 3, sql: SCHEMA_V3 },
  { version: 4, sql: SCHEMA_V4 },
  { version: 5, sql: SCHEMA_V5 },
  { version: 6, sql: SCHEMA_V6 },
]

function migrate(db) {
  const current = db.prepare('PRAGMA user_version').get().user_version
  if (current >= SCHEMA_VERSION) return
  if (current > SCHEMA_VERSION) {
    throw new Error(`数据库 schema 版本 ${current} 比本程序支持的更高，请升级程序`)
  }
  // 顺序升级：每个版本独立事务，且在事务内立即推进 user_version。
  // 不能攒到最后统一写版本号 —— 否则进程在「DDL 已执行、版本号未写」时中断
  //（掉电/kill），重启会重跑非幂等 DDL（如 v2 的 ALTER TABLE ADD COLUMN）
  // 抛 duplicate column，服务永久起不来。SQLite 的 DDL 可回滚，事务内执行是安全的。
  for (const step of MIGRATION_STEPS) {
    if (current >= step.version) continue
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec(step.sql)
      db.exec(`PRAGMA user_version = ${step.version}`)
      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
  }
}
