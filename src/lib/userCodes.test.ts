import { describe, expect, it } from 'vitest'
import { mergeUserCodes } from './userCodes'
import { codeSelectOptions, projectTypeOf, TIMESHEET_CODES } from './timesheetCodes'

describe('自定义工时code（页面维护，settings.timesheetCodes 通道同步）', () => {
  const valid = { updatedAt: '2026-12-04T10:00:00', codes: [{ code: 'C2026-X-999新项目', type: '福利项目' }] }

  it('mergeUserCodes：合法结构原样通过', () => {
    expect(mergeUserCodes(valid)).toEqual(valid)
  })

  it('mergeUserCodes：非法结构拒绝 / 脏项过滤 / type 缺省为空串', () => {
    expect(mergeUserCodes(null)).toBeNull()
    expect(mergeUserCodes('x')).toBeNull()
    expect(mergeUserCodes({ updatedAt: 'x' })).toBeNull() // codes 非数组
    expect(mergeUserCodes({ updatedAt: '', codes: [{ code: '  ' }, '脏项', { code: '合法', type: 5 }] })).toEqual({
      updatedAt: '1970-01-01T00:00:00.000Z',
      codes: [{ code: '合法', type: '' }],
    })
  })

  it('codeSelectOptions：自定义与内置合并，重复 code 内置胜出，无 type 归「自定义」分组', () => {
    const opts = codeSelectOptions([
      { code: TIMESHEET_CODES[0].code, type: '重复项应被丢弃' },
      { code: 'C2026-X-888新增', type: '' },
    ])
    const values = opts.map((o) => o.value)
    expect(values).toContain('C2026-X-888新增')
    expect(values.filter((v) => v === TIMESHEET_CODES[0].code)).toHaveLength(1) // 不重复
    const custom = opts.find((o) => o.value === 'C2026-X-888新增')!
    expect(custom.group).toBe('自定义')
    expect(opts).toHaveLength(TIMESHEET_CODES.length + 1)
  })

  it('projectTypeOf：自定义项的 type 可查（无 type 回退 undefined，不影响内置查表）', () => {
    expect(projectTypeOf('C2026-X-999新项目', [{ code: 'C2026-X-999新项目', type: '众安项目组' }])).toBe('众安项目组')
    expect(projectTypeOf('C2026-X-999新项目', [{ code: 'C2026-X-999新项目', type: '' }])).toBeUndefined()
    expect(projectTypeOf('C2026-X-999新项目')).toBeUndefined() // 不传自定义列表时未知
    expect(projectTypeOf(TIMESHEET_CODES[0].code, [{ code: TIMESHEET_CODES[0].code, type: 'X' }])).toBe(
      TIMESHEET_CODES[0].type,
    ) // 内置优先
  })
})
