/** 枚举显示名：需求状态 / 需求字段 / 待办优先级 / 工时来源 */
export const enumsZh = {
  'status.pending': '待开发',
  'status.developing': '开发中',
  'status.testing': '测试中',
  'status.ready': '待上线',
  'status.paused': '暂停',
  'status.published': '已上线',
  'status.archived': '已归档',
  'status.notStarted': '未开始',
  'status.inProgress': '进行中',
  'status.toConfirm': '待确认',
  'status.done': '已完成',

  'field.project': '所属项目',
  'field.module': '发布模块',
  'field.branch': '代码分支',
  'field.status': '当前状态',
  'field.createdAt': '创建时间',
  'field.devStartTime': '开始时间',
  'field.devEndTime': '完成时间',
  'field.testTime': '提测时间',
  'field.publishTime': '上线时间',
  'field.remark': '备注',

  'fieldGroup.basic': '基础信息',
  'fieldGroup.time': '时间信息',

  'prio.high': '高',
  'prio.normal': '普通',
  'prio.low': '低',

  'src.todo': '待办',
  'src.range': '开发区间',
  'src.manual': '手动指定',
  'src.rest': '休假',
  'src.overtime': '加班',
} as const

export const enumsEn: Record<keyof typeof enumsZh, string> = {
  // 需求状态英文直接用枚举原值（全小写），与数据/接口字段一致、零转译歧义
  'status.pending': 'pending',
  'status.developing': 'developing',
  'status.testing': 'testing',
  'status.ready': 'ready',
  'status.paused': 'paused',
  'status.published': 'published',
  'status.archived': 'archived',
  'status.notStarted': 'not started',
  'status.inProgress': 'in progress',
  'status.toConfirm': 'to confirm',
  'status.done': 'done',

  'field.project': 'Project',
  'field.module': 'Module',
  'field.branch': 'Branch',
  'field.status': 'Status',
  'field.createdAt': 'Created',
  'field.devStartTime': 'Started',
  'field.devEndTime': 'Finished',
  'field.testTime': 'Submitted for QA',
  'field.publishTime': 'Released at',
  'field.remark': 'Notes',

  'fieldGroup.basic': 'Basics',
  'fieldGroup.time': 'Timeline',

  'prio.high': 'High',
  'prio.normal': 'Normal',
  'prio.low': 'Low',

  'src.todo': 'Todo',
  'src.range': 'Dev window',
  'src.manual': 'Manual',
  'src.rest': 'Time off',
  'src.overtime': 'Overtime',
}
