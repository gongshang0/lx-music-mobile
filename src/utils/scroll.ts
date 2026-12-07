import { type NativeScrollEvent, type FlatList, type NativeSyntheticEvent } from 'react-native'

type ScrollInfo = NativeSyntheticEvent<NativeScrollEvent>['nativeEvent']
// 既可以传快照，也可以传 getter —— getter 能在连续换行时拿到原生动画期间最新的 contentOffset
type ScrollInfoInput = ScrollInfo | (() => ScrollInfo | null)

type Noop = () => void
const noop: Noop = () => {}

type ScrollElement<T> = {
  lx_scrollLockKey?: number
  lx_scrollNextParams?: [ScrollElement<FlatList<any>>, ScrollInfoInput, number, number, Noop]
  lx_scrollTimeout?: NodeJS.Timeout
  lx_scrollDelayTimeout?: NodeJS.Timeout
} & T

/**
 * 原生动画滚动。
 *
 * 旧实现用 JS 每 10ms 算一次缓动再调 scrollToOffset({ animated: false })，
 * 每秒约 100 次 JS→原生桥接调用，是歌词滚动抖动的主要来源。
 * 现在只调用一次 scrollToOffset({ animated: true })，动画交给原生侧驱动，
 * duration 仅用于「连续换行时衔接下一段滚动」的计时。
 */
const handleScrollY = (
  element: ScrollElement<FlatList<any>>,
  infoInput: ScrollInfoInput,
  to: number,
  duration = 300,
  fn: Noop = noop,
): Noop => {
  if (element == null) {
    fn()
    return noop
  }

  const getInfo = typeof infoInput === 'function' ? infoInput : () => infoInput
  const clean = () => {
    element.lx_scrollLockKey = undefined
    element.lx_scrollNextParams = undefined
    if (element.lx_scrollTimeout) clearTimeout(element.lx_scrollTimeout)
    element.lx_scrollTimeout = undefined
  }

  const info = getInfo()
  if (!info) {
    fn()
    return noop
  }

  let target = to
  const start = info.contentOffset?.y ?? 0
  if (target > start) {
    const maxScrollTop = info.contentSize.height - info.layoutMeasurement.height
    if (target > maxScrollTop) target = maxScrollTop
  } else if (target < 0) {
    target = 0
  }
  if (target === start) {
    fn()
    return noop
  }

  // 上一段动画还没结束：记下最后的目标，等它结束后无缝接上
  if (element.lx_scrollLockKey) {
    element.lx_scrollNextParams = [element, infoInput, to, duration, fn]
    element.lx_scrollLockKey = -1
    return clean
  }

  element.lx_scrollLockKey = Math.random()
  element.scrollToOffset({ offset: target, animated: true })

  const finish = () => {
    element.lx_scrollTimeout = undefined
    const next = element.lx_scrollNextParams
    if (next) {
      // 让下一段重新进入“无锁”分支，拿到最新的 contentOffset 再启动
      element.lx_scrollNextParams = undefined
      element.lx_scrollLockKey = undefined
      handleScrollY(next[0], next[1], next[2], next[3], next[4])
      return
    }
    clean()
    fn()
  }
  element.lx_scrollTimeout = setTimeout(finish, duration + 16)

  return clean
}

/**
 * 设置滚动条位置
 * @param element 要滚动的 ScrollView / FlatList
 * @param info 滚动信息（或返回最新滚动信息的 getter）
 * @param to 滚动目标位置
 * @param duration 滚动完成时间 ms
 * @param fn 滚动完成后的回调
 * @param delay 延迟执行时间
 */
export const scrollTo = (
  element: ScrollElement<FlatList<any>>,
  info: ScrollInfoInput,
  to: number,
  duration = 300,
  fn = () => {},
  delay = 0,
): () => void => {
  let cancelFn: () => void
  if (element.lx_scrollDelayTimeout != null) {
    clearTimeout(element.lx_scrollDelayTimeout)
    element.lx_scrollDelayTimeout = undefined
  }
  if (delay) {
    let scrollCancelFn: Noop
    cancelFn = () => {
      if (element.lx_scrollDelayTimeout == null) {
        scrollCancelFn?.()
      } else {
        clearTimeout(element.lx_scrollDelayTimeout)
        element.lx_scrollDelayTimeout = undefined
      }
    }
    element.lx_scrollDelayTimeout = setTimeout(() => {
      element.lx_scrollDelayTimeout = undefined
      scrollCancelFn = handleScrollY(element, info, to, duration, fn)
    }, delay)
  } else {
    cancelFn = handleScrollY(element, info, to, duration, fn) ?? noop
  }
  return cancelFn
}
