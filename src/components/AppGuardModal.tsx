import React, { useState, useEffect } from 'react'
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Alert,
  Modal,
  StatusBar,
  KeyboardAvoidingView,
  Platform,
  Linking,
  ScrollView,
} from 'react-native'
import LinearGradient from '@/components/common/LinearGradient'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { importUserApi, setUserApi, removeUserApi } from '@/core/userApi'
import { updateSetting } from '@/core/common'
import { state as userApiState } from '@/store/userApi'
import settingState from '@/store/setting/state'
import { compareVer } from '@/utils'
import { aesDecrypt } from '@/utils/nativeModules/crypto'

const AUTH_INFO_KEY = '@lx_app_auth_info'
const DEVICE_ID_KEY = '@lx_app_device_id'
// 💾 免重验窗口凭据：服务端随响应头下发卡密有效期，到期前启动不再联网验证
const AUTH_VALID_UNTIL_KEY = '@lx_app_auth_valid_until'
// 🔒 卡密下载权限缓存（服务端 /enc-source 响应头下发，供无权限卡密拦截下载）
const USER_PERMISSIONS_KEY = '@lx_app_user_permissions'
// 🔄 下载权限最近一次向服务端核对的时间（默认 6 小时，避免卡密被撤权后长期本地放行）
const PERM_CHECK_KEY = '@lx_app_user_permissions_check'
const PERM_CHECK_INTERVAL = 6 * 3600 * 1000
// 🔄 音源版本轮询：版本变了才触发重新激活（即使还在免重验窗口内）
const SOURCE_VER_KEY = '@lx_app_source_ver'
const SOURCE_VER_CHECK_KEY = '@lx_app_source_ver_check'
const SOURCE_VER_CHECK_INTERVAL = 24 * 3600 * 1000
// 🌐 音源版本查询端点（免验证轻端点，只回一个版本号）
const SOURCE_VER_PATH = '/source-ver'
// 🚀 App 新版本查询端点（免验证轻端点，服务器下发新版本号+下载链接+说明）
const APP_UPDATE_PATH = '/app-ver'
const APP_UPDATE_CHECK_KEY = '@lx_app_update_check'
const APP_UPDATE_DISMISS_KEY = '@lx_app_update_dismissed'

// 💡 大陆可直连的自定义域名（workers.dev 在大陆被运营商阻断，备用域名只会白等超时，已移除）
const AUTH_HOSTS = [
  'https://lx-music-auth.gongshangss.dpdns.org',
]

// 🎵 音源加密下发端点：返回 AES-256-CBC 加密信封(JSON)
const ENC_SOURCE_PATH = '/enc-source'

// 🔑 内置解密密钥（与服务器打包信封的密钥配对，base64 形式）
const SOURCE_KEY_B64 = 'KKFuyGf5ncF6UQaWM8LrrfmKjqQRBoFott4x9pUTulA='
const SOURCE_AES_MODE = 'AES/CBC/PKCS7Padding'

const REQUEST_TIMEOUT_MS = 8000

// 🎨 激活页配色（深色渐变 + 蓝色强调）
const CHECK_BG = ['#0B1426', '#162B4D']
const PAGE_BG = ['#0B1426', '#162B4D', '#0B1426']
const ACCENT_BG = ['#4DA3FF', '#2D6CDF']

const fetchWithTimeout = async (url: string) => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    return await fetch(url, { method: 'GET', signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

// 🔑 清除本地授权状态并请求重新验证卡密（供设置页/激活弹窗调用）
// 同时清理门禁(AppGuardModal)与后台校验(app.ts)共用的 AUTH_INFO_KEY 及其免重验标记
export const clearAuth = async (): Promise<void> => {
  try {
    await AsyncStorage.multiRemove([
      AUTH_INFO_KEY,
      AUTH_VALID_UNTIL_KEY,
      SOURCE_VER_KEY,
      SOURCE_VER_CHECK_KEY,
      USER_PERMISSIONS_KEY,
      PERM_CHECK_KEY,
    ])
  } catch (e) {
    console.error('清除授权缓存失败:', e)
  }
  // 🔒 清除授权后立即拒绝下载，防止残留权限绕过
  global.lx.userPermissions = { allowDownload: false, planType: 'none', expireTime: null }
  // 通知门禁组件重新弹出激活页
  global.app_event.authResetRequested()
}

// 生成一次、永久保存的设备标识（卸载重装会重置）
const getDeviceId = async () => {
  let id = await AsyncStorage.getItem(DEVICE_ID_KEY)
  if (!id) {
    id = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
    await AsyncStorage.setItem(DEVICE_ID_KEY, id)
  }
  return id
}

// 🔒 从本地缓存恢复卡密下载权限到 global.lx.userPermissions（下载拦截依赖它）
const restoreUserPermissions = async () => {
  try {
    const raw = await AsyncStorage.getItem(USER_PERMISSIONS_KEY)
    if (raw) {
      global.lx.userPermissions = JSON.parse(raw)
      return
    }
  } catch { /* 忽略 */ }
  // 无权限缓存（例如从旧版本升级）：旧的免重验凭据不可信，作废以强制重新激活，
  // 确保权限值来自服务端响应头，而不是让 VIP 用户被误拦 24 小时
  try { await AsyncStorage.removeItem(AUTH_VALID_UNTIL_KEY) } catch { /* 忽略 */ }
  // 无缓存时兜底：保守地禁止下载，避免无权限卡密绕过拦截
  global.lx.userPermissions = {
    allowDownload: false,
    planType: 'unknown',
    expireTime: null,
  }
}

/**
 * 🔄 下载前核对服务端权限：最多每 6 小时一次轻量请求，只读响应头。
 * 这样 D1 里 allow_download 被撤销时，客户端不会一直用旧缓存放行下载。
 * 网络失败时保留缓存值（离线场景不打断已授权用户）。
 */
export const refreshDownloadPermission = async (force = false): Promise<void> => {
  try {
    const nextCheckAt = await AsyncStorage.getItem(PERM_CHECK_KEY)
    if (!force && nextCheckAt && Date.now() < Number(nextCheckAt)) return
    const token = await AsyncStorage.getItem(AUTH_INFO_KEY)
    if (!token) return // 未激活：保持默认拒绝

    const deviceId = await getDeviceId()
    const response = await fetchWithTimeout(
      `${AUTH_HOSTS[0]}${ENC_SOURCE_PATH}?token=${encodeURIComponent(token)}&device=${encodeURIComponent(deviceId)}&line=1`,
    )
    // 无论服务端状态如何都记一次，避免失败时每次下载都发请求
    await AsyncStorage.setItem(PERM_CHECK_KEY, String(Date.now() + PERM_CHECK_INTERVAL))
    if (response.status !== 200) return

    const allow = response.headers.get('X-Allow-Download')
    if (allow == null) return
    const expMs = Date.parse(response.headers.get('X-Card-Expires-At') || '')
    const permissions = {
      allowDownload: allow === '1',
      planType: response.headers.get('X-Plan-Type') || 'unknown',
      expireTime: Number.isFinite(expMs) ? expMs : null,
    }
    await AsyncStorage.setItem(USER_PERMISSIONS_KEY, JSON.stringify(permissions))
    global.lx.userPermissions = permissions
  } catch (e) {
    // 网络失败保留缓存值；同样记录检查时间，避免每次下载都等 8 秒超时
    try { await AsyncStorage.setItem(PERM_CHECK_KEY, String(Date.now() + PERM_CHECK_INTERVAL)) } catch { /* 忽略 */ }
  }
}

export const AppGuardModal: React.FC = () => {
  const [locked, setLocked] = useState<boolean>(true)
  const [checking, setChecking] = useState<boolean>(true)
  const [inputToken, setInputToken] = useState<string>('')
  const [verifying, setVerifying] = useState<boolean>(false)
  const [inputFocused, setInputFocused] = useState<boolean>(false)

  // 校验卡密 + 拉取加密音源信封 + 内存解密导入（双线路 × 双域名 降级 + 全链路诊断）
  const verifyAndActivate = async (token: string, showAlert = false): Promise<boolean> => {
    const cleanToken = token.trim()
    if (!cleanToken) return false

    const deviceId = await getDeviceId()
    let lastError: unknown = null
    let line1Fetched = false
    let seenExpiresAt: string | null = null
    let seenSourceVer: string | null = null
    let seenAllowDownload: boolean | null = null
    let seenPlanType: string | null = null
    // 🏷️ 每条线路成功导入的条目 ID（用于默认选中与旧条目清理）
    let line1Id: string | null = null
    let line2Id: string | null = null

    // 尝试某一线路:先走主域名,网络级失败再试备用域名
    const tryLine = async (line: number): Promise<boolean> => {
      for (const host of AUTH_HOSTS) {
        try {
          const response = await fetchWithTimeout(
            `${host}${ENC_SOURCE_PATH}?token=${encodeURIComponent(cleanToken)}&device=${encodeURIComponent(deviceId)}&line=${line}`,
          )

          if (response.status !== 200) {
            const errorText = await response.text()
            lastError = new Error(
              `HTTP ${response.status} @ 线路${line} ${host}\n服务端返回: ${errorText.slice(0, 120)}`,
            )
            // 线路1 失败：先试备用域名，全部域名失败后由外层降级线路2
            continue
          }

          if (line === 1) line1Fetched = true

          // 📅 记录服务端下发的卡密有效期（免重验缓存凭据，永久卡会是远期时间）
          if (!seenExpiresAt) {
            try { seenExpiresAt = response.headers.get('X-Card-Expires-At') } catch (e) { /* 忽略 */ }
          }
          // 🔄 记录音源版本号（激活完成时同步保存）
          if (!seenSourceVer) {
            try { seenSourceVer = response.headers.get('X-Source-Version') } catch (e) { /* 忽略 */ }
          }
          // 🔒 记录下载权限/套餐（服务端 /enc-source 下发，供下载拦截）
          if (seenAllowDownload == null) {
            try {
              const v = response.headers.get('X-Allow-Download')
              if (v != null) seenAllowDownload = v === '1'
            } catch (e) { /* 忽略 */ }
          }
          if (!seenPlanType) {
            try { seenPlanType = response.headers.get('X-Plan-Type') } catch (e) { /* 忽略 */ }
          }

          const envelopeText = await response.text()
          if (!envelopeText) {
            lastError = new Error(`信封响应为空 (线路${line} @ ${host})`)
            continue
          }

          let envelope: { format?: string, alg?: string, ivB64?: string, ctB64?: string }
          try {
            envelope = JSON.parse(envelopeText)
          } catch (jsonErr) {
            lastError = new Error(`音源更新失败: 信封不是合法 JSON (线路${line} @ ${host})`)
            continue
          }
          // 🛡️ 硬校验:格式/算法不匹配的信封一律拒收,绝不把错误数据喂给音源引擎
          if (envelope.format !== 'lx-source-enc') {
            lastError = new Error(
              `音源更新失败: 信封格式校验不通过 (线路${line} @ ${host})\nformat=${envelope.format ?? '(缺失)'}，应为 lx-source-enc`,
            )
            continue
          }
          if (envelope.alg !== 'AES-256-CBC') {
            lastError = new Error(
              `音源更新失败: 信封算法不匹配 (线路${line} @ ${host})\nalg=${envelope.alg ?? '(缺失)'}，应为 AES-256-CBC`,
            )
            continue
          }
          if (!envelope.ivB64 || !envelope.ctB64) {
            lastError = new Error(`音源更新失败: 信封缺少 iv/密文字段 (线路${line} @ ${host})`)
            continue
          }

          // 🔓 内存里解密出明文音源脚本(不落盘)
          let scriptCode: string
          try {
            scriptCode = await aesDecrypt(envelope.ctB64, SOURCE_KEY_B64, envelope.ivB64, SOURCE_AES_MODE)
          } catch (decErr) {
            const msg = decErr instanceof Error ? decErr.message : String(decErr)
            lastError = new Error(`音源解密失败 (线路${line}): ${msg}`)
            continue
          }

          if (!scriptCode || scriptCode.length < 1000) {
            // 解密失败会返回空串/异常短串(Library catch 吞错的话),一律视为损坏
            lastError = new Error(
              `音源更新失败: 解密结果异常 (线路${line} @ ${host})\n长度=${scriptCode?.length ?? 0}，疑似密钥不匹配或信封损坏`,
            )
            continue
          }

          // 🏷️ 统一改名为「线路1/线路2」，设置 → 自定义源列表按下标对号入座
          scriptCode = scriptCode.replace(
            /(\*\s*@name\s+)[^\r\n]*/,
            line === 1 ? '$1线路1' : '$1线路2',
          )

          if (!importUserApi || !setUserApi) {
            lastError = new Error('core/userApi 缺少导出方法 (circular import?)')
            break
          }

          let apiInfo: { id?: string } | null = null
          try {
            apiInfo = await importUserApi(scriptCode)
          } catch (importErr) {
            const msg = importErr instanceof Error ? importErr.message : String(importErr)
            lastError = new Error(`音源导入抛出异常 (线路${line}): ${msg}`)
            continue
          }

          if (!apiInfo) {
            lastError = new Error(
              `音源导入返回空 (线路${line})。脚本长度=${scriptCode.length}\n开头100字: ${scriptCode.slice(0, 100)}`,
            )
            continue
          }

          if (line === 1) line1Id = apiInfo.id || null
          else line2Id = apiInfo.id || null
          return true
        } catch (error) {
          lastError = error
          continue
        }
      }
      return false
    }

    // 💾 激活成功后，把「免重验窗口」和「音源版本」写入本地
    // 有效期：缓存到卡密到期为止（服务端没下发则兜底 24h，上限 30 天）
    const saveAuthCache = async () => {
      try {
        const expMs = Date.parse(seenExpiresAt || '')
        const ttl = Number.isFinite(expMs) ? Math.max(0, expMs - Date.now()) : 24 * 3600 * 1000
        const capped = Math.min(ttl, 30 * 24 * 3600 * 1000)
        if (capped > 0) {
          await AsyncStorage.setItem(AUTH_VALID_UNTIL_KEY, String(Date.now() + capped))
        }
        if (seenSourceVer != null) {
          await AsyncStorage.setItem(SOURCE_VER_KEY, seenSourceVer)
        }
        // 🔒 保存并应用下载权限；默认拒绝（只有服务端明确下发 1 才允许下载）
        const permissions = {
          allowDownload: seenAllowDownload === true,
          planType: seenPlanType || 'unknown',
          expireTime: Number.isFinite(Date.parse(seenExpiresAt || '')) ? Date.parse(seenExpiresAt) : null,
        }
        await AsyncStorage.setItem(USER_PERMISSIONS_KEY, JSON.stringify(permissions))
        global.lx.userPermissions = permissions
        await AsyncStorage.setItem(PERM_CHECK_KEY, String(Date.now() + PERM_CHECK_INTERVAL))
        await AsyncStorage.setItem(SOURCE_VER_CHECK_KEY, String(Date.now() + SOURCE_VER_CHECK_INTERVAL))
      } catch (e) {
        console.error('写入授权缓存失败:', e)
      }
    }

    // 📦 双线路并行拉取：线路1 = 酷我单版（默认使用），线路2 = 5音聚合秒切（设置内可切换）
    // 🚀 线路1 成功立即放行进入 App，不等线路2；线路2 转后台收尾（失败 30s 后静默重试一次），
    //    音源自动更新走 24h 版本轮询触发的重新激活，不受影响
    // ⚠️ 音源 ID 每次导入都是随机生成的，只能按名称判断用户之前选的是哪条线路
    const currentSourceId = settingState.setting['common.apiSource']
    const preferLine2 = userApiState.list.find(item => item.id === currentSourceId)?.name === '线路2'
    const p1 = tryLine(1)
    const p2 = tryLine(2)
    const ok1 = await p1
    if (ok1 && line1Id) {
      // 🧹 旧条目清理：把不属于本次两条线路的条目（旧版本音源、历史遗留）一次性清掉，
      // 设置列表里永远只有「线路1 / 线路2」两条——「添加音源」入口虽已关闭，但升级设备上有旧名条目
      // （此刻线路2 若已抢先导入，其条目 ID 已被记录，同样会排除）
      try {
        const staleIds = userApiState.list
          .filter(item => item.id !== line1Id && item.id !== line2Id)
          .map(item => item.id)
        if (staleIds.length) await removeUserApi(staleIds)
      } catch (e) {
        console.error('旧音源条目清理失败(忽略):', e)
      }
      // 🎯 首次激活 / 之前没选线路2 → 默认线路1；
      //    之前选的是线路2时不在这里切换，等后台线路2导入完成后同步到新 ID
      if (!preferLine2) {
        try {
          await setUserApi(line1Id)
          // 同步设置页勾选状态，避免用户看着"没选中"还要手动确认
          updateSetting({ 'common.apiSource': line1Id })
          requestAnimationFrame(() => { global.state_event.apiSourceUpdated(line1Id) })
        } catch (e) {
          console.error('默认音源设置失败(忽略):', e)
        }
      }
      await saveAuthCache()
      // 🌙 线路2 后台收尾：落定后统一清理旧条目；失败不打扰用户，等下次激活/版本轮询自动重试
      void (async() => {
        let ok2Retry = await p2.catch(() => false)
        if (!ok2Retry) {
          await new Promise(resolve => setTimeout(resolve, 30000))
          ok2Retry = await tryLine(2).catch(() => false)
        }
        try {
          const staleIds = userApiState.list
            .filter(item => item.id !== line1Id && item.id !== line2Id)
            .map(item => item.id)
          if (staleIds.length) await removeUserApi(staleIds)
        } catch (e) {
          console.error('旧音源条目清理失败(忽略):', e)
        }
        // 用户之前选的是线路2：后台线路2落定后同步到新 ID（导入会生成随机 ID）；
        // 线路2 最终失败则退回线路1，避免设置指向已被清理的旧 ID
        if (preferLine2) {
          const targetId = ok2Retry && line2Id ? line2Id : line1Id
          if (targetId) {
            try {
              await setUserApi(targetId)
              updateSetting({ 'common.apiSource': targetId })
              requestAnimationFrame(() => { global.state_event.apiSourceUpdated(targetId) })
            } catch (e) {
              console.error('线路2 切换失败(忽略):', e)
            }
          }
        }
        if (!ok2Retry) console.log('线路2 后台导入未成功，等待下次激活/版本轮询自动重试')
      })()
      return true
    }

    // 线路1 失败 → 退而用线路2；两条都失败才报错
    const ok2 = await p2
    if (ok2 && line2Id) {
      // 🧹 旧条目清理（同上）
      try {
        const staleIds = userApiState.list
          .filter(item => item.id !== line1Id && item.id !== line2Id)
          .map(item => item.id)
        if (staleIds.length) await removeUserApi(staleIds)
      } catch (e) {
        console.error('旧音源条目清理失败(忽略):', e)
      }
      // 线路1 失败、线路2 成功：直接用新的线路2 ID（同样会生成随机 ID，旧 ID 已被清理）
      try {
        await setUserApi(line2Id)
        updateSetting({ 'common.apiSource': line2Id })
        requestAnimationFrame(() => { global.state_event.apiSourceUpdated(line2Id) })
      } catch (e) {
        console.error('默认音源设置失败(忽略):', e)
      }
      await saveAuthCache()
      return true
    }

    if (showAlert) {
      const errName = lastError instanceof Error ? lastError.name : 'Unknown'
      const errMsg = lastError instanceof Error ? lastError.message : String(lastError)
      const isAbort = errName === 'AbortError'
      Alert.alert(
        isAbort ? '网络连接异常 🔌' : '激活失败 ✖',
        isAbort
          ? `8秒内未能连接到鉴权服务器。请检查网络后重试。\n错误类型: ${errName}`
          : `错误类型: ${errName}\n详情: ${errMsg || '(空)'}${line1Fetched ? '\n(线路1/线路2 均已尝试)' : ''}`,
      )
    }
    return false
  }

  // 🔄 音源版本轮询：每 24h 一次轻请求；版本变了 → 强制重新激活拉取最新音源
  // 🛠️ 关键：只有成功请求到版本才写 24h；网络失败/超时只等 5 分钟重试，
  //    避免一次抖动导致用户 24h 内都收不到换源通知（让泄源过期的关键链路）
  const RETRY_INTERVAL = 5 * 60 * 1000
  const checkSourceVersion = async (token: string): Promise<void> => {
    try {
      const nextCheckAt = await AsyncStorage.getItem(SOURCE_VER_CHECK_KEY)
      if (nextCheckAt && Date.now() < Number(nextCheckAt)) return

      const res = await fetchWithTimeout(`${AUTH_HOSTS[0]}${SOURCE_VER_PATH}`)
      if (res.status !== 200) {
        // 服务端异常 → 5 分钟后重试，不拖到 24h
        await AsyncStorage.setItem(SOURCE_VER_CHECK_KEY, String(Date.now() + RETRY_INTERVAL))
        return
      }
      let j: { version?: unknown }
      try {
        j = JSON.parse(await res.text())
      } catch {
        await AsyncStorage.setItem(SOURCE_VER_CHECK_KEY, String(Date.now() + RETRY_INTERVAL))
        return
      }
      // 成功拿到版本 → 恢复正常 24h 检查间隔
      await AsyncStorage.setItem(SOURCE_VER_CHECK_KEY, String(Date.now() + SOURCE_VER_CHECK_INTERVAL))
      const serverVer = typeof j?.version === 'string' ? j.version : ''
      const storedVer = await AsyncStorage.getItem(SOURCE_VER_KEY)
      if (serverVer && serverVer !== storedVer) {
        console.log(`音源版本变化(${storedVer ?? '无'} → ${serverVer})，触发重新激活`)
        await verifyAndActivate(token, false)
        // verifyAndActivate 成功时 saveAuthCache 会写入新 SOURCE_VER_KEY；
        // 失败则旧版本值保留，下次检查仍会发现版本不同再试
      }
    } catch (e) {
      // 网络/超时/解析失败 → 5 分钟后重试（而非 24h），确保换源通知能尽快送达
      try { await AsyncStorage.setItem(SOURCE_VER_CHECK_KEY, String(Date.now() + RETRY_INTERVAL)) } catch (e2) { /* 忽略 */ }
    }
  }

  // 🚀 App 新版本检查：每 24h 轻请求一次 /app-ver；
  // 服务器 version 高于本机且该版本未被「以后再说」跳过时，弹窗引导跳转下载
  const checkAppUpdate = async (): Promise<void> => {
    try {
      const nextCheckAt = await AsyncStorage.getItem(APP_UPDATE_CHECK_KEY)
      if (nextCheckAt && Date.now() < Number(nextCheckAt)) return

      const res = await fetchWithTimeout(`${AUTH_HOSTS[0]}${APP_UPDATE_PATH}`)
      await AsyncStorage.setItem(APP_UPDATE_CHECK_KEY, String(Date.now() + SOURCE_VER_CHECK_INTERVAL))
      if (res.status !== 200) return
      const j = JSON.parse(await res.text())
      const serverVer = typeof j?.version === 'string' ? j.version : ''
      const downloadUrl = typeof j?.url === 'string' ? j.url : ''
      const notes = typeof j?.notes === 'string' ? j.notes : ''
      // 未发布新版（url 为空）或版本不高 → 静默跳过
      if (!serverVer || !downloadUrl) return
      const localVer = process.versions.app || '0.0.0'
      if (compareVer(localVer, serverVer) !== -1) return
      const dismissed = await AsyncStorage.getItem(APP_UPDATE_DISMISS_KEY)
      if (dismissed === serverVer) return

      Alert.alert(
        `🚀 发现新版本 ${serverVer}`,
        `当前版本：${localVer}${notes ? `\n\n更新说明：\n${notes}` : ''}`,
        [
          {
            text: '以后再说',
            onPress: () => { void AsyncStorage.setItem(APP_UPDATE_DISMISS_KEY, serverVer).catch(() => {}) },
          },
          {
            text: '立即更新',
            onPress: () => { void Linking.openURL(downloadUrl).catch(() => {}) },
          },
        ],
        { cancelable: false },
      )
    } catch (e) {
      // 网络/解析失败 → 静默（下次再试）
      try { await AsyncStorage.setItem(APP_UPDATE_CHECK_KEY, String(Date.now() + SOURCE_VER_CHECK_INTERVAL)) } catch (e2) { /* 忽略 */ }
    }
  }

  // 启动时读取本地卡密
  useEffect(() => {
    const initCheck = async () => {
      // 🔒 启动即恢复下载权限（默认拒绝），确保下载拦截在任何情况下都生效
      await restoreUserPermissions()
      try {
        const savedToken = await AsyncStorage.getItem(AUTH_INFO_KEY)
        const validUntil = await AsyncStorage.getItem(AUTH_VALID_UNTIL_KEY)
        if (savedToken && validUntil && Date.now() < Number(validUntil)) {
          // ✅ 本期免重验窗口内：直接放行，不联网（音源版本由每 24h 的轻轮询兜底刷新）
          setLocked(false)
          setChecking(false)
          checkSourceVersion(savedToken) // 异步后台查,不阻塞进入
          void checkAppUpdate() // 异步后台查,不阻塞进入
          return
        }
        if (savedToken) {
          const success = await verifyAndActivate(savedToken, false)
          if (success) {
            setLocked(false)
            setChecking(false)
            void checkAppUpdate()
            return
          }
          // 重新验证失败 → 缓存凭据作废，进入手动激活界面
          // 把本地保存的激活码回填到输入框，避免用户凭记忆重新输入
          await AsyncStorage.removeItem(AUTH_VALID_UNTIL_KEY)
          setInputToken(savedToken)
        }
      } catch (e) {
        console.error('读取本地授权缓存失败:', e)
      }
      setLocked(true)
      setChecking(false)
    }

    initCheck()

    // 🔑 监听清除授权事件：重置为未激活状态，重新弹出激活页（清空输入框，避免残留旧卡密）
    const onAuthReset = () => {
      setInputToken('')
      setLocked(true)
      setChecking(false)
      setVerifying(false)
    }
    global.app_event.on('authResetRequested', onAuthReset)
    return () => {
      global.app_event.off('authResetRequested', onAuthReset)
    }
  }, [])

  // 用户提交验证
  const handleVerifySubmit = async () => {
    const token = inputToken.trim()
    if (!token) {
      Alert.alert('提示', '请输入有效授权码激活应用')
      return
    }

    setVerifying(true)
    const success = await verifyAndActivate(token, true)
    setVerifying(false)

    if (success) {
      await AsyncStorage.setItem(AUTH_INFO_KEY, token)
      setLocked(false)
      Alert.alert('激活成功 🎉', '授权码验证通过，在线音乐已解锁！')
      void checkAppUpdate()
    }
  }

  if (checking) {
    return (
      <LinearGradient colors={CHECK_BG} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.checkScreen}>
        <StatusBar barStyle="light-content" backgroundColor={CHECK_BG[0]} translucent />
        <ActivityIndicator size="large" color="#6FB1FF" />
        <Text style={styles.checkText}>正在核验设备授权…</Text>
      </LinearGradient>
    )
  }

  if (!locked) return null

  return (
    <Modal
      visible={locked}
      transparent={false}
      animationType="fade"
      statusBarTranslucent
      onRequestClose={() => {
        // 🔒 阻止物理返回键关闭门禁
      }}
    >
      <LinearGradient colors={PAGE_BG} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.root}>
        <StatusBar barStyle="light-content" backgroundColor={PAGE_BG[0]} translucent />
        {/* 柔和光晕，纯装饰 */}
        <View style={styles.glowTop} pointerEvents="none" />
        <View style={styles.glowBottom} pointerEvents="none" />

        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.flex}
        >
          <ScrollView
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.logo}>
              <Text style={styles.logoText}>LX</Text>
            </View>
            <Text style={styles.brand}>洛雪音乐</Text>
            <Text style={styles.pageTitle}>设备激活</Text>
            <Text style={styles.pageDesc}>输入授权码，解锁完整音源与无损下载</Text>

            <View style={styles.card}>
              <Text style={styles.cardLabel}>激活码</Text>
              <View style={[styles.inputWrap, inputFocused && styles.inputWrapFocused]}>
                <TextInput
                  style={styles.input}
                  placeholder="粘贴或输入你的授权码"
                  placeholderTextColor="rgba(255,255,255,0.38)"
                  value={inputToken}
                  onChangeText={setInputToken}
                  onFocus={() => setInputFocused(true)}
                  onBlur={() => setInputFocused(false)}
                  autoCapitalize="none"
                  autoCorrect={false}
                  clearButtonMode="while-editing"
                  selectionColor="#6FB1FF"
                />
              </View>

              <TouchableOpacity
                style={[styles.primaryBtn, verifying && styles.primaryBtnDisabled]}
                onPress={handleVerifySubmit}
                disabled={verifying}
                activeOpacity={0.85}
              >
                <LinearGradient
                  colors={ACCENT_BG}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={styles.primaryBtnInner}
                >
                  {verifying ? (
                    <ActivityIndicator color="#FFFFFF" size="small" />
                  ) : (
                    <Text style={styles.primaryBtnText}>验证并进入</Text>
                  )}
                </LinearGradient>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.clearBtn}
                activeOpacity={0.6}
                onPress={() => { void clearAuth() }}
              >
                <Text style={styles.clearBtnText}>清除已保存卡密</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.features}>
              {['在线音源', '无损下载', '一卡一机'].map(label => (
                <View key={label} style={styles.featureItem}>
                  <View style={styles.featureDot} />
                  <Text style={styles.featureText}>{label}</Text>
                </View>
              ))}
            </View>
            <Text style={styles.footer}>Cloudflare 加密鉴权 · 授权信息仅存本机</Text>
          </ScrollView>
        </KeyboardAvoidingView>
      </LinearGradient>
    </Modal>
  )
}

const styles = StyleSheet.create({
  checkScreen: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  checkText: {
    marginTop: 18,
    fontSize: 14,
    color: 'rgba(255, 255, 255, 0.72)',
    letterSpacing: 0.5,
  },
  root: {
    flex: 1,
    overflow: 'hidden',
  },
  flex: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 26,
    paddingTop: Platform.OS === 'android' ? (StatusBar.currentHeight || 24) + 28 : 56,
    paddingBottom: 32,
  },
  glowTop: {
    position: 'absolute',
    top: -110,
    right: -70,
    width: 280,
    height: 280,
    borderRadius: 140,
    backgroundColor: 'rgba(77, 163, 255, 0.10)',
  },
  glowBottom: {
    position: 'absolute',
    bottom: -130,
    left: -90,
    width: 300,
    height: 300,
    borderRadius: 150,
    backgroundColor: 'rgba(45, 108, 223, 0.10)',
  },
  logo: {
    width: 66,
    height: 66,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 18,
    backgroundColor: '#2D6CDF',
    shadowColor: '#4DA3FF',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.45,
    shadowRadius: 18,
    elevation: 10,
  },
  logoText: {
    fontSize: 22,
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: 1,
  },
  brand: {
    fontSize: 13,
    color: 'rgba(255, 255, 255, 0.55)',
    letterSpacing: 3,
    marginBottom: 4,
  },
  pageTitle: {
    fontSize: 26,
    fontWeight: '700',
    color: '#FFFFFF',
    letterSpacing: 1,
  },
  pageDesc: {
    marginTop: 8,
    marginBottom: 28,
    fontSize: 13,
    color: 'rgba(255, 255, 255, 0.62)',
    textAlign: 'center',
  },
  card: {
    width: '100%',
    maxWidth: 380,
    borderRadius: 22,
    padding: 24,
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
  },
  cardLabel: {
    fontSize: 12,
    color: 'rgba(255, 255, 255, 0.62)',
    marginBottom: 10,
    marginLeft: 2,
  },
  inputWrap: {
    width: '100%',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
  },
  inputWrapFocused: {
    borderColor: '#6FB1FF',
    backgroundColor: 'rgba(255, 255, 255, 0.10)',
  },
  input: {
    width: '100%',
    height: 50,
    paddingHorizontal: 16,
    color: '#FFFFFF',
    fontSize: 14,
  },
  primaryBtn: {
    width: '100%',
    height: 50,
    marginTop: 20,
    borderRadius: 14,
    overflow: 'hidden',
    shadowColor: '#2D6CDF',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.35,
    shadowRadius: 14,
    elevation: 8,
  },
  primaryBtnDisabled: { opacity: 0.6 },
  primaryBtnInner: {
    width: '100%',
    height: 50,
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: 2,
  },
  clearBtn: {
    alignSelf: 'center',
    paddingVertical: 12,
    paddingHorizontal: 18,
    marginTop: 4,
  },
  clearBtnText: {
    fontSize: 12,
    color: 'rgba(255, 255, 255, 0.45)',
  },
  features: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    marginTop: 26,
  },
  featureItem: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 10,
    marginVertical: 5,
  },
  featureDot: {
    width: 5,
    height: 5,
    borderRadius: 3,
    backgroundColor: '#6FB1FF',
    marginRight: 7,
  },
  featureText: {
    fontSize: 11,
    color: 'rgba(255, 255, 255, 0.55)',
  },
  footer: {
    marginTop: 22,
    fontSize: 10,
    color: 'rgba(255, 255, 255, 0.35)',
    textAlign: 'center',
  },
})
