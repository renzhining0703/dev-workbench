/**
 * 产研工时表的「工时code」字典（源自《产研工时表.xlsx》的「项目归属」sheet，2026-12 导出）。
 * 关键规律：项目类型由 code 唯一确定（查表）；工作类型按规则推导（休假行=休假，其余=正常出勤）。
 * 字典变更（公司新开项目/项目类型调整）时直接改这里随部署生效。
 */

/** 单条工时code：code 全串（同前缀可能多条，按全串唯一）+ 项目类型 */
export interface TimesheetCodeDef {
  code: string
  type: string
}

/** 全量工时code → 项目类型（「项目归属」sheet 44 行原样） */
export const TIMESHEET_CODES: TimesheetCodeDef[] = [
  { code: '5客户服务-S级客户（微软中国）', type: '福利项目' },
  { code: '客户服务-S级客户（北京朗知网络传媒科技股份有限公司）', type: '福利项目' },
  { code: '休假', type: '公共项目' },
  { code: 'I2022-D-H01产研日常沟通修改维护', type: '公共项目' },
  { code: 'C2022-X-202众安保险差旅费控', type: '众安项目组' },
  { code: 'C2022-X-CA13客户服务-A级客户（上海鹰角网络科技有限公司司）', type: '福利项目' },
  { code: 'C2022-X-CA4客户服务-A级客户（戴尔（中国）有限公司）', type: '福利项目' },
  { code: 'C2022-X-Y01已上线客户的产研支持', type: '公共工时' },
  { code: 'C2023-X-094众安OKR和绩效系统改版', type: '众安项目组' },
  { code: 'C2024-X-202恒洁卫浴集团有限公司积分平台', type: '福利项目' },
  { code: 'C2024-X-525青岛吕氏德成餐饮文化管理有限公司福利平台', type: '福利项目' },
  { code: 'C2025-X-052众安356评估系统', type: '众安项目组' },
  { code: 'C2025-X-052众安357评估系统', type: '众安项目组' },
  { code: 'C2025-X-052众安358评估系统', type: '众安项目组' },
  { code: 'C2025-X-052众安359评估系统', type: '众安项目组' },
  { code: 'C2025-X-052众安360评估系统', type: '众安项目组' },
  { code: 'C2025-X-173快手福利平台', type: '福利项目' },
  { code: 'C2025-X-211众安-国际迁移飞书', type: '众安项目组' },
  { code: 'C2025-X-211众安-际迁移飞', type: '众安项目组' },
  { code: 'C2025-X-213数据-众安', type: '众安项目组' },
  { code: 'C2025-X-214数据-福利', type: '福利项目' },
  { code: 'C2025-X-215数据-健康', type: '健康项目' },
  { code: 'C2025-X-216数据-西安', type: '西安项目' },
  { code: 'C2026-X-001众安日常对接开发', type: '众安项目组' },
  { code: 'C2026-X-002业财升级2.0', type: '公共工时' },
  { code: 'C2026-X-003欧舒丹技术支持', type: '福利项目' },
  { code: 'C2026-X-004戴尔上海数据支持', type: '福利项目' },
  { code: 'C2026-X-005戴尔广州数据支持', type: '福利项目' },
  { code: 'C2026-X-006简简技术运维', type: '文化项目' },
  { code: 'C2026-X-006市场部技术支持', type: '公共工时' },
  { code: 'C2026-X-007电签升级', type: '众安项目组' },
  { code: 'C2026-X-007众安HR AI Agnet', type: '众安项目组' },
  { code: 'C2026-X-008戴尔设计支持', type: '福利项目' },
  { code: 'C2026-X-008神基制药设计支持', type: '福利项目' },
  { code: 'I2022-D-A01文化项目迭代', type: '文化项目' },
  { code: 'I2022-D-A03福利项目迭代', type: '福利项目' },
  { code: 'I2022-D-B01核心系统项目', type: '公共工时' },
  { code: 'I2022-D-H01产研日常咨询答疑', type: '公共工时' },
  { code: 'I2022-D-S01业务部门设计支持', type: '公共工时' },
  { code: 'I2023-D-A05体检项目迭代', type: '体检项目' },
  { code: 'I2023-D-A07其他健康服务迭代', type: '健康项目' },
  { code: 'C2026-X-009润通航运支持', type: '福利项目' },
  { code: 'C2026-X-010Minimax的飞书定制对接', type: '福利项目' },
  { code: 'C2026-X-011众安迁移飞书', type: '众安项目组' },
]

/** 休假行的固定 code（工时表口径：病假/事假/年假等统一填「休假」） */
export const VACATION_CODE = '休假'

/** code → 项目类型 查找表 */
const typeByCode = new Map(TIMESHEET_CODES.map((d) => [d.code, d.type]))

/** code → 项目类型（未知 code 返回 undefined）；userCodes 为页面维护的自定义补充项，重复 code 时内置字典优先 */
export function projectTypeOf(code: string, userCodes?: TimesheetCodeDef[]): string | undefined {
  const builtIn = typeByCode.get(code)
  if (builtIn !== undefined) return builtIn
  const found = userCodes?.find((d) => d.code === code)
  return found ? found.type || undefined : undefined
}

/**
 * code 下拉选项（WbSelect 兼容结构，按项目类型分组，code 全串作 label）。
 * userCodes 为页面维护的自定义项，与内置字典合并；code 全串重复时内置项胜出。
 */
export function codeSelectOptions(userCodes?: TimesheetCodeDef[]): { value: string; label: string; group: string }[] {
  const seen = new Set(TIMESHEET_CODES.map((d) => d.code))
  const custom = (userCodes ?? [])
    .filter((d) => d.code && !seen.has(d.code))
    .map((d) => ({ value: d.code, label: d.code, group: d.type || '自定义' }))
  return [...TIMESHEET_CODES.map((d) => ({ value: d.code, label: d.code, group: d.type })), ...custom]
}
