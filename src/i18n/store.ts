/**
 * 语言状态的本地存储 + 订阅（独立小 store，不依赖 StoreContext）
 *
 * 为什么独立：认证页 AuthPage 在 StoreProvider 之外渲染，也需要读语言；
 * 跨设备同步由 StoreContext 负责（打包进 settings.uiPrefs），这里只管
 * 「当前语言 + localStorage + 订阅通知 + <html lang>」。
 */
import type { Lang } from './types'

const LANG_KEY = 'dev-workbench:lang'

/** 读取本地语言；非法/缺失一律回退中文（默认语言，不读浏览器语言） */
function readLang(): Lang {
  try {
    const raw = localStorage.getItem(LANG_KEY)
    if (raw === 'en') return 'en'
  } catch {
    /* 存储不可用：用默认值 */
  }
  return 'zh'
}

let current: Lang = readLang()
const listeners = new Set<() => void>()

/** 同步 <html lang>，便于浏览器断词/读屏/搜索 */
function applyHtmlLang(lang: Lang) {
  try {
    if (typeof document !== 'undefined') document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN'
  } catch {
    /* 非浏览器环境忽略 */
  }
}

applyHtmlLang(current)

/** 当前语言 */
export function getLang(): Lang {
  return current
}

/** 切换语言：落盘 + 通知订阅者 + 同步 html lang */
export function setLang(next: Lang) {
  if (next === current) return
  current = next
  try {
    localStorage.setItem(LANG_KEY, next)
  } catch {
    /* 存储不可用：仅本次会话生效 */
  }
  applyHtmlLang(next)
  listeners.forEach((fn) => fn())
}

/** 订阅语言变化，返回取消订阅函数 */
export function subscribeLang(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** 清空（切换账号时回到默认中文） */
export function resetLang() {
  setLang('zh')
}
