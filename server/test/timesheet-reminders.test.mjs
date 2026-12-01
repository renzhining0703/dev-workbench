/**
 * 工时每日提醒：store + /api/timesheet/* 路由
 * 覆盖：开关 upsert 不动上报状态、上报不动开关、参数校验、鉴权、listEnabled 带昵称
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../db.mjs'
import { UserStore } from '../store/users.mjs'
import { SessionStore } from '../store/sessions.mjs'
import { SnapshotStore } from '../store/snapshots.mjs'
import { TimesheetReminderStore } from '../store/timesheet-reminders.mjs'
import { createApp } from '../app.mjs'

/** 起临时库 + app，建两个用户并签 token */
function setup() {
  const tmp = mkdtempSync(join(tmpdir(), 'ts-remind-test-'))
  const db = openDatabase(join(tmp, 'test.db'))
  const userStore = new UserStore(db)
  const sessionStore = new SessionStore(db)
  const snapshotStore = new SnapshotStore(db)
  const reminderStore = new TimesheetReminderStore(db)
  for (const u of ['alice', 'bob']) {
    userStore.create({ username: u, nickname: u === 'alice' ? '爱丽丝' : undefined, pwHashHex: 'h', saltHex: 's' })
  }
  const tokens = { alice: sessionStore.issue('alice'), bob: sessionStore.issue('bob') }
  const server = createApp({
    config: { allowedOrigins: [], inviteCode: '', rateLimitPerMin: 100 },
    userStore,
    sessionStore,
    snapshotStore,
    reminderStore,
  }).listen(0)
  const base = `http://127.0.0.1:${server.address().port}`
  const auth = (t) => ({ Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' })
  const cleanup = async () => {
    await new Promise((r) => server.close(r))
    db.close()
    rmSync(tmp, { recursive: true, force: true })
  }
  return { base, tokens, reminderStore, auth, cleanup }
}

test('store：开关 upsert 与状态上报互不覆盖；listEnabled 带昵称', () => {
  const { reminderStore, cleanup } = setup()
  try {
    assert.equal(reminderStore.get('alice'), null, '未开通过 → null')
    const r1 = reminderStore.setEnabled('alice', true)
    assert.equal(r1.enabled, true)

    // 先上报再关开关：状态保留
    reminderStore.reportStatus('alice', { date: '2026-12-02', filled: true, isWorkday: true, restDays: ['2026-12-05'] })
    const r2 = reminderStore.setEnabled('alice', false)
    assert.equal(r2.enabled, false)
    assert.equal(r2.statusDate, '2026-12-02')
    assert.equal(r2.filled, true)

    // 再上报不把开关翻回来
    reminderStore.setEnabled('alice', true)
    reminderStore.reportStatus('alice', { date: '2026-12-03', filled: false, isWorkday: true })
    const r3 = reminderStore.get('alice')
    assert.equal(r3.enabled, true)
    assert.equal(r3.filled, false)
    assert.equal(r3.isWorkday, true)
    assert.deepEqual(r3.restDays, [])

    // bob 只上报未开通 → 不进 listEnabled，但 get 有行且 enabled=false
    reminderStore.reportStatus('bob', { date: '2026-12-03', filled: false, isWorkday: true })
    assert.equal(reminderStore.get('bob').enabled, false)
    const list = reminderStore.listEnabled()
    assert.equal(list.length, 1)
    assert.equal(list[0].username, 'alice')
    assert.equal(list[0].nickname, '爱丽丝')
    assert.equal(reminderStore.countEnabled(), 1)

    reminderStore.markNotified('alice', '2026-12-03')
    assert.equal(reminderStore.get('alice').lastNotifiedDate, '2026-12-03')
  } finally {
    cleanup()
  }
})

test('路由：未登录 401；reminder 开关往返；status 参数校验', async () => {
  const { base, tokens, auth, reminderStore, cleanup } = setup()
  try {
    const anon = await fetch(`${base}/api/timesheet/reminder`)
    assert.equal(anon.status, 401)
    const anon2 = await fetch(`${base}/api/timesheet/status`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
    })
    assert.equal(anon2.status, 401)

    const g0 = await (await fetch(`${base}/api/timesheet/reminder`, { headers: auth(tokens.alice) })).json()
    assert.deepEqual(g0, { ok: true, data: { enabled: false } })

    const bad = await fetch(`${base}/api/timesheet/reminder`, {
      method: 'POST', headers: auth(tokens.alice), body: JSON.stringify({ enabled: 'yes' }),
    })
    assert.equal(bad.status, 400)

    const on = await (await fetch(`${base}/api/timesheet/reminder`, {
      method: 'POST', headers: auth(tokens.alice), body: JSON.stringify({ enabled: true }),
    })).json()
    assert.deepEqual(on, { ok: true, data: { enabled: true } })
    assert.equal(reminderStore.get('alice').enabled, true)

    const badDate = await fetch(`${base}/api/timesheet/status`, {
      method: 'POST', headers: auth(tokens.alice), body: JSON.stringify({ date: '2026/12/02', filled: true, isWorkday: true }),
    })
    assert.equal(badDate.status, 400)
    const badRest = await fetch(`${base}/api/timesheet/status`, {
      method: 'POST', headers: auth(tokens.alice),
      body: JSON.stringify({ date: '2026-12-02', filled: true, isWorkday: true, restDays: ['x'] }),
    })
    assert.equal(badRest.status, 400)

    const st = await (await fetch(`${base}/api/timesheet/status`, {
      method: 'POST', headers: auth(tokens.alice),
      body: JSON.stringify({ date: '2026-12-02', filled: false, isWorkday: true, restDays: ['2026-12-05', '2026-12-06'] }),
    })).json()
    assert.deepEqual(st, { ok: true, data: { date: '2026-12-02', filled: false } })
    const row = reminderStore.get('alice')
    assert.equal(row.enabled, true, '上报不动开关')
    assert.deepEqual(row.restDays, ['2026-12-05', '2026-12-06'])

    // 只能改自己的：bob 的行不受 alice 操作影响
    assert.equal(reminderStore.get('bob'), null)
  } finally {
    cleanup()
  }
})
