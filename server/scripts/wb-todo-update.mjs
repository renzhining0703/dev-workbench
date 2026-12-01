// wb-todo-update.mjs —— 待办状态翻转（标完成 / 取消完成）
// 用法：node --no-warnings scripts/wb-todo-update.mjs --user <用户名> (--id <uuid> | --task <文本> [--date YYYY-MM-DD]) [--undone] [--dry-run]
//   --id      精确指定待办 uuid
//   --task    文本子串匹配（在活跃未完成待办里找，唯一命中才执行；零/多命中列候选退出）
//   --date    配合 --task 限定日期（可选）
//   --undone  取消完成（默认动作是标完成）
//   --dry-run 只报告不落库
// 退出码：0 成功（含 dry-run）/ 1 失败或匹配歧义 / 2 缺 --user
import { loadServerEnv, loadConfig } from '../config.mjs'
import { openDatabase } from '../db.mjs'
import { SnapshotStore } from '../store/snapshots.mjs'

const args = process.argv.slice(2)
function getFlag(name) {
  const i = args.indexOf(`--${name}`)
  return i !== -1 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : null
}
const dryRun = args.includes('--dry-run')
const undone = args.includes('--undone')

function fail(msg, code = 1) {
  console.error(msg)
  process.exit(code)
}

const env = loadServerEnv()
const cfg = loadConfig(env)
const db = openDatabase(cfg.dbFile)
const store = new SnapshotStore(db)

const userFlag = getFlag('user')
if (!userFlag || !userFlag.trim()) {
  db.close()
  fail('ERR: --user required（必须显式指定用户名，禁止默认写入）', 2)
}
const username = userFlag.trim()

// 用户存在性校验：不存在不允许写入（避免 update 静默建孤儿快照）
const userRow = db.prepare('SELECT username FROM users WHERE username = ?').get(username)
if (!userRow) {
  db.close()
  fail(`用户不存在：${username}（先查 users 表，未注册的用户不允许写入）`)
}

const idFlag = getFlag('id')
const taskFlag = getFlag('task')
const dateFlag = getFlag('date')
if (!idFlag && !taskFlag) {
  db.close()
  fail('ERR: 需要 --id <uuid> 或 --task <文本> 指定目标待办')
}
if (idFlag && taskFlag) {
  db.close()
  fail('ERR: --id 与 --task 二选一，不要同时传')
}
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
if (dateFlag && !DATE_RE.test(dateFlag)) {
  db.close()
  fail(`date 格式非法：${dateFlag}（需 YYYY-MM-DD）`)
}

const nowIso = new Date().toISOString()
let target = null

// 目标解析：--id 精确 / --task 唯一命中
const remote = store.get(username) || {}
const todos = Array.isArray(remote.todos) ? remote.todos : []
const active = todos.filter((t) => !t.deletedAt)

if (idFlag) {
  target = active.find((t) => t.id === idFlag) || null
  if (!target) {
    db.close()
    fail(`未找到活跃待办 id=${idFlag}（user=${username}）`)
  }
} else {
  const hits = active.filter(
    (t) => (!dateFlag || t.date === dateFlag) && String(t.content || '').includes(taskFlag)
  )
  // 取消完成时目标可以是已完成条目；标完成时目标必须是未完成
  const pool = undone ? hits : hits.filter((t) => !t.done)
  if (pool.length === 0) {
    db.close()
    fail(`零命中：没有${undone ? '已完成' : '未完成'}待办匹配「${taskFlag}」${dateFlag ? `（date=${dateFlag}）` : ''}（user=${username}）`)
  }
  if (pool.length > 1) {
    db.close()
    fail(`歧义：${pool.length} 条命中「${taskFlag}」，请用 --id 精确指定：\n` +
      pool.map((t) => `  ${t.id} | ${t.date} | ${t.done ? '已' : '未'}完成 | ${t.content}`).join('\n'))
  }
  target = pool[0]
}

const action = undone ? '取消完成' : '标完成'
const brief = `${target.date} | ${String(target.content).slice(0, 40)}`

if (dryRun) {
  db.close()
  console.log(`DRY-RUN 将${action}：${brief}（user=${username}）`)
  process.exit(0)
}

store.update(username, (r) => {
  const list = Array.isArray(r.todos) ? r.todos : []
  const out = list.map((t) => {
    if (t.id !== target.id) return t
    return undone
      ? { ...t, done: false, completedAt: null, updatedAt: nowIso }
      : { ...t, done: true, completedAt: nowIso, updatedAt: nowIso }
  })
  return { ...r, todos: out }
})
db.close()
console.log(`已${action} 1 条：${brief}（user=${username}）`)
