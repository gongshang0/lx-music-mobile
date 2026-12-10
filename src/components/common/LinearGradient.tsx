import React from 'react'
import { View, type ViewProps, type StyleProp, type ViewStyle } from 'react-native'

/**
 * 轻量渐变占位组件：用纯色代替真实渐变。
 * 之前激活页直接依赖 react-native-linear-gradient，但该包没有写进
 * package.json / package-lock.json，CI 用 npm ci 全新安装时 Metro 会找不到模块。
 * 这里保留同样的 props 形状，调用方不需要改 JSX。
 */
interface LinearGradientProps extends ViewProps {
  colors: string[]
  start?: { x: number, y: number }
  end?: { x: number, y: number }
  style?: StyleProp<ViewStyle>
}

export default ({ colors, start, end, style, ...rest }: LinearGradientProps) => (
  <View {...rest} style={[style, { backgroundColor: colors[0] ?? '#0B1426' }]} />
)
