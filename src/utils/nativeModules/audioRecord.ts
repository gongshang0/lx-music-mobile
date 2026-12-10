import { NativeModules } from 'react-native'

const { AudioRecordModule } = NativeModules

/**
 * 录一段麦克风音频，返回 file:// URI（WAV，16kHz 单声道）
 */
export const recordSample = async(durationMs = 12000): Promise<string> => {
  return AudioRecordModule.record(durationMs)
}

export const cancelRecord = async(): Promise<void> => {
  return AudioRecordModule.cancel()
}
