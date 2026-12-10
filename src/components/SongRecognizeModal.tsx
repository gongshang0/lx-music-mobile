import React, { forwardRef, useEffect, useImperativeHandle, useState } from 'react'
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  StyleSheet,
  ScrollView,
} from 'react-native'
import Clipboard from '@react-native-clipboard/clipboard'
import { useTheme } from '@/store/theme/hook'
import { toast } from '@/utils/tools'
import {
  getRecognizeConfig,
  setRecognizeConfig,
  recognizeSong,
  DEFAULT_RECOGNIZE_API,
  type RecognizeResult,
} from '@/core/songRecognize'

export interface SongRecognizeModalType {
  open: () => void
}

export default forwardRef<SongRecognizeModalType>((_, ref) => {
  const theme = useTheme()
  const [visible, setVisible] = useState(false)
  const [token, setToken] = useState('')
  const [api, setApi] = useState(DEFAULT_RECOGNIZE_API)
  const [recognizing, setRecognizing] = useState(false)
  const [result, setResult] = useState<RecognizeResult | null>(null)
  const [error, setError] = useState('')

  useImperativeHandle(ref, () => ({
    open() {
      setResult(null)
      setError('')
      setVisible(true)
      void getRecognizeConfig().then((config) => {
        setToken(config.token)
        setApi(config.api)
      })
    },
  }))

  useEffect(() => {
    if (!visible) setRecognizing(false)
  }, [visible])

  const handleSaveConfig = async() => {
    await setRecognizeConfig(token, api)
    toast('识别配置已保存')
  }

  const handleRecognize = async() => {
    if (recognizing) return
    const directToAudd = api === 'https://api.audd.io/' || api.startsWith('https://api.audd.io')
    if (directToAudd && !token.trim()) {
      setError('直连 AudD 需要填 API Token；用默认代理可留空')
      return
    }
    setError('')
    setResult(null)
    setRecognizing(true)
    try {
      await setRecognizeConfig(token, api)
      const res = await recognizeSong(12000)
      setResult(res)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setRecognizing(false)
    }
  }

  const handleCopy = () => {
    if (!result) return
    const text = result.artist ? `${result.title} - ${result.artist}` : result.title
    Clipboard.setString(text)
    toast('已复制歌名')
  }

  const handleClose = () => {
    if (recognizing) return
    setVisible(false)
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={handleClose}>
      <View style={styles.mask}>
        <View style={[styles.card, { backgroundColor: theme['c-content-background'] }]}>
          <ScrollView keyboardShouldPersistTaps="handled">
            <Text style={[styles.title, { color: theme['c-font'] }]}>听歌识曲</Text>
            <Text style={[styles.desc, { color: theme['c-font-label'] }]}>
              靠近声源，录 12 秒环境声音识别歌名。默认走自建代理，无需填 Token；录音只用于本次识别。
            </Text>

            <Text style={[styles.label, { color: theme['c-font-label'] }]}>识别服务 API Token（直连 AudD 才需要）</Text>
            <TextInput
              style={[styles.input, { color: theme['c-font'], borderColor: theme['c-border-background'] }]}
              value={token}
              onChangeText={setToken}
              placeholder="用默认代理可留空；直连 AudD 时填 api_token"
              placeholderTextColor={theme['c-font-label']}
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
            />
            <Text style={[styles.label, { color: theme['c-font-label'] }]}>接口地址（可改成自己的代理）</Text>
            <TextInput
              style={[styles.input, { color: theme['c-font'], borderColor: theme['c-border-background'] }]}
              value={api}
              onChangeText={setApi}
              placeholder={DEFAULT_RECOGNIZE_API}
              placeholderTextColor={theme['c-font-label']}
              autoCapitalize="none"
              autoCorrect={false}
            />
            <TouchableOpacity style={styles.saveBtn} onPress={() => { void handleSaveConfig() }}>
              <Text style={styles.saveBtnText}>保存配置</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.primaryBtn, recognizing && styles.btnDisabled]}
              disabled={recognizing}
              onPress={() => { void handleRecognize() }}
            >
              {recognizing ? (
                <View style={styles.loadingRow}>
                  <ActivityIndicator color="#FFFFFF" size="small" />
                  <Text style={styles.primaryBtnText}>正在听…（约 12 秒）</Text>
                </View>
              ) : (
                <Text style={styles.primaryBtnText}>开始识别</Text>
              )}
            </TouchableOpacity>

            {error ? <Text style={styles.errorText}>{error}</Text> : null}

            {result ? (
              <View style={styles.resultCard}>
                <Text style={styles.resultLabel}>识别结果</Text>
                <Text style={[styles.resultTitle, { color: theme['c-font'] }]}>{result.title}</Text>
                {result.artist ? <Text style={[styles.resultSub, { color: theme['c-font-label'] }]}>歌手：{result.artist}</Text> : null}
                {result.album ? <Text style={[styles.resultSub, { color: theme['c-font-label'] }]}>专辑：{result.album}</Text> : null}
                <TouchableOpacity style={styles.copyBtn} onPress={handleCopy}>
                  <Text style={styles.copyBtnText}>复制歌名</Text>
                </TouchableOpacity>
              </View>
            ) : null}

            <TouchableOpacity style={styles.closeBtn} onPress={handleClose}>
              <Text style={styles.closeBtnText}>关闭</Text>
            </TouchableOpacity>
          </ScrollView>
        </View>
      </View>
    </Modal>
  )
})

const styles = StyleSheet.create({
  mask: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.65)',
    padding: 20,
  },
  card: {
    width: '100%',
    maxWidth: 380,
    maxHeight: '85%',
    borderRadius: 18,
    padding: 20,
  },
  title: { fontSize: 20, fontWeight: '700', marginBottom: 6 },
  desc: { fontSize: 12, lineHeight: 18, marginBottom: 16 },
  label: { fontSize: 12, marginBottom: 6, marginTop: 8 },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    height: 42,
    paddingHorizontal: 10,
    fontSize: 13,
  },
  saveBtn: { alignSelf: 'flex-end', paddingVertical: 8, paddingHorizontal: 10, marginTop: 6 },
  saveBtnText: { fontSize: 12, color: '#4DA3FF' },
  primaryBtn: {
    marginTop: 16,
    height: 46,
    borderRadius: 10,
    backgroundColor: '#2D6CDF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnDisabled: { opacity: 0.6 },
  primaryBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700', marginLeft: 8 },
  loadingRow: { flexDirection: 'row', alignItems: 'center' },
  errorText: { marginTop: 12, fontSize: 12, color: '#FF5252', lineHeight: 18 },
  resultCard: { marginTop: 16, borderRadius: 12, padding: 14, backgroundColor: 'rgba(77,163,255,0.10)' },
  resultLabel: { fontSize: 11, color: '#8BB8FF', marginBottom: 6 },
  resultTitle: { fontSize: 18, fontWeight: '700', color: '#FFFFFF' },
  resultSub: { fontSize: 13, color: '#C8D6E5', marginTop: 4 },
  copyBtn: { marginTop: 14, alignSelf: 'flex-start', paddingVertical: 8, paddingHorizontal: 14, borderRadius: 8, backgroundColor: '#2D6CDF' },
  copyBtnText: { color: '#FFFFFF', fontSize: 12 },
  closeBtn: { alignSelf: 'center', paddingVertical: 14, paddingHorizontal: 20 },
  closeBtnText: { fontSize: 13, color: '#8BB8FF' },
})
