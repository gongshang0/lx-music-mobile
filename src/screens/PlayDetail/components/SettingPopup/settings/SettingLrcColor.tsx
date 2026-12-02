import { useMemo } from 'react'
import { View, TouchableOpacity } from 'react-native'
import Text from '@/components/common/Text'
import { useSettingValue } from '@/store/setting/hook'
import { updateSetting } from '@/core/common'
import { useTheme } from '@/store/theme/hook'
import styles from './style'

// 🎨 预设歌词高亮色；'' = 跟随主题色
const COLOR_OPTIONS = [
  { value: '', label: '主题', swatch: null },
  { value: '#FFFFFF', label: '白', swatch: '#FFFFFF' },
  { value: '#FFD700', label: '金', swatch: '#FFD700' },
  { value: '#FF9800', label: '橙', swatch: '#FF9800' },
  { value: '#4CAF50', label: '绿', swatch: '#4CAF50' },
  { value: '#29B6F6', label: '蓝', swatch: '#29B6F6' },
  { value: '#E91E63', label: '粉', swatch: '#E91E63' },
  { value: '#FF5252', label: '红', swatch: '#FF5252' },
  { value: '#00BCD4', label: '青', swatch: '#00BCD4' },
  { value: '#3F51B5', label: '靛', swatch: '#3F51B5' },
  { value: '#9C27B0', label: '紫', swatch: '#9C27B0' },
  { value: '#00E676', label: '薄荷', swatch: '#00E676' },
  { value: '#FFD54F', label: '浅金', swatch: '#FFD54F' },
  { value: '#B0BEC5', label: '银', swatch: '#B0BEC5' },
  { value: '#FFAB91', label: '珊瑚', swatch: '#FFAB91' },
]

export default () => {
  const theme = useTheme()
  const current = useSettingValue('playDetail.style.lrcColor')

  const options = useMemo(() => COLOR_OPTIONS, [])

  return (
    <View style={styles.container}>
      <Text>歌词颜色</Text>
      <View style={styles.content}>
        <View style={styles.list}>
          {options.map(opt => {
            const active = current === opt.value
            const swatchColor = opt.swatch ?? theme['c-primary']
            return (
              <TouchableOpacity
                key={opt.value}
                onPress={() => { updateSetting({ 'playDetail.style.lrcColor': opt.value }) }}
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 17,
                  marginRight: 8,
                  marginBottom: 6,
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderWidth: active ? 3 : 1,
                  borderColor: active ? theme['c-primary-font-active'] : theme['c-border-background'],
                  backgroundColor: opt.swatch ? opt.swatch : 'transparent',
                }}
              >
                {!opt.swatch
                  ? <View style={{ width: 18, height: 18, borderRadius: 9, backgroundColor: swatchColor }} />
                  : null}
              </TouchableOpacity>
            )
          })}
        </View>
      </View>
    </View>
  )
}
