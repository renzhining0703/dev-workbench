/** 应用外壳：导航、顶栏、全局提示、全局快捷键 */
export const appZh = {
  'app.name': '开发工作台',
  'nav.today': '今日概览',
  'nav.todo': '待办',
  'nav.list': '需求列表',
  'nav.stats': '统计',
  'nav.timesheet': '工时',
  'nav.passwords': '密码管理',

  'header.search': '全局搜索',
  'header.searchHint': '全局搜索（⌘K）',
  'header.newReq': '新建需求',
  'header.newReqHint': '新建需求（快捷键 N）',
  'header.more': '更多操作',
  'header.login': '登录',
  'header.themeToLight': '切换到浅色',
  'header.themeToDark': '切换到深色',
  'header.settings': '设置',
  'header.shortcuts': '快捷键',
  'header.guestHint': '本地模式（数据仅存本机）',

  'view.table': '表格',
  'view.kanban': '看板',

  'stats.reqOverview': '需求总览',
  'stats.efficiency': '个人效率',

  'toast.dismiss': '知道了',
  'toast.undo': '撤销',
  'toast.undoHint': '5 秒内可撤销',
  'toast.deleted': '已删除「{name}」',
  'toast.close': '关闭提示',

  'err.save': '保存失败',
  'err.status': '状态更新失败',
  'err.launch': '上线状态更新失败',
  'err.delete': '删除失败',
  'err.restore': '恢复失败',
  'err.todoAdd': '待办添加失败',
  'err.storage': '本地存储写入失败，详情见控制台',

  'todo.added': '待办已添加',
  'archive.done': '已自动归档 {n} 条需求',
} as const

export const appEn: Record<keyof typeof appZh, string> = {
  'app.name': 'Dev Workbench',
  'nav.today': 'Today',
  'nav.todo': 'Todos',
  'nav.list': 'Requirements',
  'nav.stats': 'Stats',
  'nav.timesheet': 'Timesheet',
  'nav.passwords': 'Passwords',

  'header.search': 'Search',
  'header.searchHint': 'Search everything (⌘K)',
  'header.newReq': 'New',
  'header.newReqHint': 'New requirement (N)',
  'header.more': 'More',
  'header.login': 'Sign in',
  'header.themeToLight': 'Switch to light',
  'header.themeToDark': 'Switch to dark',
  'header.settings': 'Settings',
  'header.shortcuts': 'Shortcuts',
  'header.guestHint': 'Local mode (data stays on this device)',

  'view.table': 'Table',
  'view.kanban': 'Board',

  'stats.reqOverview': 'Overview',
  'stats.efficiency': 'Efficiency',

  'toast.dismiss': 'Got it',
  'toast.undo': 'Undo',
  'toast.undoHint': 'Undo within 5s',
  'toast.deleted': 'Deleted “{name}”',
  'toast.close': 'Dismiss',

  'err.save': 'Save failed',
  'err.status': 'Status update failed',
  'err.launch': 'Release status update failed',
  'err.delete': 'Delete failed',
  'err.restore': 'Restore failed',
  'err.todoAdd': 'Failed to add todo',
  'err.storage': 'Local storage write failed, see console',

  'todo.added': 'Todo added',
  'archive.done': 'Auto-archived {n} requirements',
}
