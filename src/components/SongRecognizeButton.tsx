import React, { memo, useRef } from 'react'
import { TouchableOpacity } from 'react-native'
import MaterialIcons from 'react-native-vector-icons/MaterialIcons'
import { useTheme } from '@/store/theme/hook'
import { scaleSizeW } from '@/utils/pixelRatio'
import SongRecognizeModal, { type SongRecognizeModalType } from './SongRecognizeModal'

/**
 * 播放页的「听歌识曲」入口：点麦克风图标弹出识别窗口。
 */
export default memo(() => {
  const theme = useTheme()
  const modalRef = useRef<SongRecognizeModalType>(null)

  return (
    <>
      <TouchableOpacity
        style={{ width: scaleSizeW(36), height: scaleSizeW(36), justifyContent: 'center', alignItems: 'center' }}
        activeOpacity={0.5}
        onPress={() => { modalRef.current?.open() }}
      >
        <MaterialIcons name="mic" size={22} color={theme['c-font-label']} />
      </TouchableOpacity>
      <SongRecognizeModal ref={modalRef} />
    </>
  )
})
