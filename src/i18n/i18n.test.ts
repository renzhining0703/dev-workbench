import { describe, expect, it } from 'vitest'
import { interpolate, lookup, makeT } from './translate'
import { zh } from './zh'
import { en } from './en'
import { fmtDate, weekLabels } from './format'
import { statusKey } from './labels'

describe('i18n 翻译', () => {
  it('interpolate 替换 {name} 占位；缺参数保留占位不报错', () => {
    expect(interpolate('已添加到 {date}', { date: '12月14日' })).toBe('已添加到 12月14日')
    expect(interpolate('{a} 与 {b}', { a: 'X' })).toBe('X 与 {b}')
    expect(interpolate('无占位', { a: 1 })).toBe('无占位')
    expect(interpolate('{n}', undefined)).toBe('{n}')
  })

  it('makeT 按语言取值；未知 key 回退 key 本身（绝不渲染 undefined）', () => {
    expect(makeT('zh')('common.cancel')).toBe('取消')
    expect(makeT('en')('lang.label')).toBe('Language')
    // 绕过类型约束模拟脏 key：回退 key 本身而非 undefined
    expect(lookup('zh', 'not.exist' as never)).toBe('not.exist')
    expect(lookup('en', 'not.exist' as never)).toBe('not.exist')
  })

  it('字典完整性：en 的 key 集合与 zh 完全一致', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
  })

  it('所有 en 值非空字符串', () => {
    for (const [k, v] of Object.entries(en)) {
      expect(typeof v, k).toBe('string')
      expect(v.trim().length, k).toBeGreaterThan(0)
    }
  })
})

describe('枚举 key 映射', () => {
  it('statusKey 每个状态映射到自己的 key，未知状态回退 pending', () => {
    expect(makeT('en')(statusKey('pending'))).toBe('pending')
    expect(makeT('en')(statusKey('developing'))).toBe('developing')
    expect(makeT('zh')(statusKey('published'))).toBe('已上线')
    expect(statusKey('notAStatus')).toBe('status.pending')
  })
})

describe('i18n 日期格式', () => {
  const d = new Date(2026, 11, 14) // 2026-12-14 周一

  it('中文：M月d日；英文：MMM d', () => {
    expect(fmtDate(d, 'zh', 'monthDay')).toBe('12月14日')
    expect(fmtDate(d, 'en', 'monthDay')).toBe('Dec 14')
  })

  it('完整格式按语言切换（含星期）', () => {
    expect(fmtDate(d, 'zh', 'full')).toBe('2026年12月14日 星期一')
    expect(fmtDate(d, 'en', 'full')).toContain('Monday')
    expect(fmtDate(d, 'en', 'full')).toContain('2026')
  })

  it('非法日期返回空串（不抛错）', () => {
    expect(fmtDate('not-a-date', 'zh')).toBe('')
  })

  it('星期表头：中文单字 / 英文缩写', () => {
    expect(weekLabels('zh')).toEqual(['一', '二', '三', '四', '五', '六', '日'])
    expect(weekLabels('en')).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])
  })
})
