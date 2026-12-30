import { createElement, useLayoutEffect, useRef, useState, type HTMLAttributes, type ReactNode } from 'react'

/**
 * 滑动指示器容器
 *
 * 把现有按钮组包一层，在其内部放一个绝对定位的指示块，跟着 `.active` 按钮滑动。
 * 不改按钮组原有事件与状态：激活态完全以 DOM 上的 `.active` 类为准。
 * 测量放在 useLayoutEffect 里，绘制前完成定位，避免首帧从 (0, 0) 滑入的闪动。
 */

type SegState = {
  x: number
  y: number
  w: number
  h: number
  on: boolean
}

type SegmentedProps = {
  as?: 'div' | 'nav'
  className?: string
  children: ReactNode
} & HTMLAttributes<HTMLElement>

const INITIAL: SegState = { x: 0, y: 0, w: 0, h: 0, on: false }

export function Segmented({ as = 'div', className, children, ...rest }: SegmentedProps) {
  const containerRef = useRef<HTMLElement | null>(null)
  const [seg, setSeg] = useState<SegState>(INITIAL)
  const [ready, setReady] = useState(false)

  useLayoutEffect(() => {
    const container = containerRef.current
    if (!container) return

    let raf = 0
    let disposed = false
    let resizeObserver: ResizeObserver | undefined
    let mutationObserver: MutationObserver | undefined

    const measure = () => {
      if (disposed) return
      // 取第一个可见的激活项：需求列表移动端低频状态按钮仍是 .active 但被 hidden 隐藏，
      // 同时「更多」按钮也带 .active；只看第一个会误命中隐藏按钮，导致指示器消失。
      const actives = container.querySelectorAll<HTMLElement>('.active')
      let active: HTMLElement | undefined
      for (const el of actives) {
        if (el.offsetParent !== null && el.offsetWidth > 0 && el.offsetHeight > 0) {
          active = el
          break
        }
      }
      if (!active) {
        // 找不到可见激活项（如容器整体隐藏）→ 只熄灭指示器，保留上次位置避免再次出现时从原点滑入
        setSeg((prev) => (prev.on ? { ...prev, on: false } : prev))
        return
      }

      let x: number
      let y: number
      const w = active.offsetWidth
      const h = active.offsetHeight
      if (active.offsetParent === container) {
        x = active.offsetLeft
        y = active.offsetTop
      } else {
        // 兜底：offsetParent 不是容器时用视口坐标换算回容器内容坐标
        const cr = container.getBoundingClientRect()
        const ar = active.getBoundingClientRect()
        x = ar.left - cr.left + container.scrollLeft
        y = ar.top - cr.top + container.scrollTop
      }

      setSeg((prev) =>
        prev.on && prev.x === x && prev.y === y && prev.w === w && prev.h === h
          ? prev
          : { x, y, w, h, on: true },
      )
    }

    // 观察容器与所有非指示器直接子元素：断点显隐、换行、文案变宽都会改变尺寸
    const observeChildren = () => {
      if (!resizeObserver) return
      resizeObserver.disconnect()
      resizeObserver.observe(container)
      for (const node of Array.from(container.children)) {
        if (node instanceof HTMLElement && !node.classList.contains('wb-seg-ind')) {
          resizeObserver.observe(node)
        }
      }
    }

    measure()

    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(measure)
      observeChildren()
    }

    if (typeof MutationObserver !== 'undefined') {
      mutationObserver = new MutationObserver((records) => {
        // 子节点增删（如条件渲染按钮）时重新挂子元素尺寸观察
        if (records.some((r) => r.type === 'childList')) observeChildren()
        measure()
      })
      mutationObserver.observe(container, {
        attributes: true,
        attributeFilter: ['class'],
        subtree: true,
        childList: true,
      })
    }

    // 字体加载完文案宽度可能变化，补测一次
    document.fonts?.ready.then(measure)
    window.addEventListener('resize', measure)

    // 首次测量后再开启过渡：避免首帧从 (0, 0) 滑到激活按钮
    raf = requestAnimationFrame(() => setReady(true))

    return () => {
      disposed = true
      cancelAnimationFrame(raf)
      resizeObserver?.disconnect()
      mutationObserver?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [])

  const indicator = (
    <span
      className={`wb-seg-ind${seg.on ? ' is-on' : ''}${ready ? ' is-ready' : ''}`}
      aria-hidden="true"
      style={{
        transform: `translate3d(${seg.x}px, ${seg.y}px, 0)`,
        width: `${seg.w}px`,
        height: `${seg.h}px`,
      }}
    />
  )

  return createElement(
    as,
    {
      ...rest,
      ref: containerRef,
      className: ['wb-seg', className].filter(Boolean).join(' '),
    },
    indicator,
    children,
  )
}
