/**
 * 听歌识曲代理（Cloudflare Worker）
 *
 * 目的：把识别服务的密钥放在服务端，App 端不需要填任何 token。
 * App 直接 POST multipart（字段 file = 录音 WAV）到本 Worker。
 *
 * 部署：
 *   npx wrangler deploy cloudflare/recognize-worker.js --name lx-recognize
 *   npx wrangler secret put AUDD_TOKEN --name lx-recognize
 * 然后在 Cloudflare 里把域名 lx-recognize.gongshangss.dpdns.org 绑定到这个 Worker。
 */
const AUDD_ENDPOINT = 'https://api.audd.io/'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
}

const json = (obj, status, headers = {}) => new Response(JSON.stringify(obj), {
  status,
  headers: { ...headers, ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
})

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
    if (request.method !== 'POST') {
      return json({ status: 'error', error: { error_message: 'method not allowed' } }, 405)
    }

    try {
      const incoming = await request.formData()
      const file = incoming.get('file')
      if (!file || typeof file === 'string') {
        return json({ status: 'error', error: { error_message: 'missing audio file' } }, 400)
      }

      const form = new FormData()
      form.append('api_token', env.AUDD_TOKEN)
      form.append('file', file, file.name || 'sample.wav')
      form.append('return', 'title,artist,album')

      const upstream = await fetch(AUDD_ENDPOINT, { method: 'POST', body: form })
      const text = await upstream.text()
      return new Response(text, {
        status: upstream.status,
        headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
      })
    } catch (e) {
      return json({
        status: 'error',
        error: { error_message: String((e && e.message) || e) },
      }, 500)
    }
  },
}
