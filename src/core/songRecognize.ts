import { PermissionsAndroid, Platform } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { recordSample } from '@/utils/nativeModules/audioRecord'

export interface RecognizeResult {
  title: string
  artist: string
  album: string
}

const TOKEN_KEY = '@lx_song_recognize_token'
const API_KEY = '@lx_song_recognize_api'
export const DEFAULT_RECOGNIZE_API = 'https://lx-recognize.gongshangss.dpdns.org/recognize'
export const AUDD_API = 'https://api.audd.io/'

export const getRecognizeConfig = async(): Promise<{ token: string, api: string }> => {
  const [token, api] = await Promise.all([
    AsyncStorage.getItem(TOKEN_KEY),
    AsyncStorage.getItem(API_KEY),
  ])
  return { token: token ?? '', api: api || DEFAULT_RECOGNIZE_API }
}

export const setRecognizeConfig = async(token: string, api: string): Promise<void> => {
  await AsyncStorage.multiSet([
    [TOKEN_KEY, token.trim()],
    [API_KEY, api.trim() || DEFAULT_RECOGNIZE_API],
  ])
}

const requestMicPermission = async(): Promise<boolean> => {
  if (Platform.OS !== 'android') return true
  try {
    const granted = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
      {
        title: '听歌识曲需要麦克风权限',
        message: '用于录制一小段环境声音并识别歌曲，不会在后台录音。',
        buttonNeutral: '稍后询问',
        buttonNegative: '拒绝',
        buttonPositive: '允许',
      },
    )
    return granted === PermissionsAndroid.RESULTS.GRANTED
  } catch {
    return false
  }
}

interface AuddResponse {
  status?: string
  result?: { title?: string, artist?: string, album?: string }
  error?: { error_message?: string }
}

/**
 * 听歌识曲：录音 → 上传到识别服务 → 返回歌名/歌手/专辑。
 * api 可换成自建代理（例如挂在已有鉴权域名下），token 只存在本机。
 */
export const recognizeSong = async(durationMs = 12000): Promise<RecognizeResult> => {
  const { token, api } = await getRecognizeConfig()
  // 默认走自建 Worker 代理，密钥在服务端，App 不用填 token；
  // 只有直连 AudD 时才需要手机端提供 token
  const directToAudd = api === AUDD_API || api.startsWith('https://api.audd.io')
  if (directToAudd && !token) throw new Error('直连 AudD 需要填 API Token；用默认代理可留空')
  if (!await requestMicPermission()) throw new Error('未获得麦克风权限，无法识曲')

  const uri = await recordSample(durationMs)

  const form = new FormData()
  if (directToAudd) form.append('api_token', token)
  form.append('file', { uri, name: 'sample.wav', type: 'audio/wav' } as any)
  form.append('return', 'title,artist,album')

  const response = await fetch(api, { method: 'POST', body: form })
  let json: AuddResponse
  try {
    json = await response.json() as AuddResponse
  } catch {
    throw new Error(`识别服务返回异常 (HTTP ${response.status})`)
  }

  if (json.status === 'error') {
    throw new Error(json.error?.error_message ?? '识别服务返回错误')
  }
  const result = json.result
  if (!result || !result.title) throw new Error('没有识别到歌曲，请靠近声源后重试')

  return {
    title: result.title,
    artist: result.artist ?? '',
    album: result.album ?? '',
  }
}
