/**
 * APK 下载代理（Cloudflare Worker，Service Worker 语法）
 *
 * 国内访问 GitHub 经常失败，这里把 Releases 里的 APK 通过已有域名中转：
 *   https://lx-music-auth.gongshangss.dpdns.org/download
 *   https://lx-music-auth.gongshangss.dpdns.org/download/lx-music-mobile-v1.4.7-arm64-v8a.apk
 *
 * 仓库代码不需要改，只把 KV app_release.url 指向 /download 即可。
 */
const REPO = 'gongshang0/lx-music-mobile'
// GitHub API 在 Cloudflare 出口 IP 上经常 403（限流），下载列表直接写死版本，
// APK 本身仍然从 github.com/releases/latest/download 拉取（实测可用）。
const TAG = 'v1.4.7'
const ASSETS = [
  'lx-music-mobile-v1.4.7-arm64-v8a.apk',
  'lx-music-mobile-v1.4.7-armeabi-v7a.apk',
  'lx-music-mobile-v1.4.7-universal.apk',
  'lx-music-mobile-v1.4.7-x86.apk',
  'lx-music-mobile-v1.4.7-x86_64.apk',
]

const APK_NAME = /^lx-music-mobile-v\d+\.\d+\.\d+-(arm64-v8a|armeabi-v7a|universal|x86|x86_64)\.apk$/

addEventListener('fetch', (event) => {
  event.respondWith(handleRequest(event.request))
})

function html() {
  const rows = ASSETS
    .map(name => `<li><a href="/download/${name}">${name}</a></li>`)
    .join('')
  return new Response(`<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>LX Music ${TAG} 下载</title>
<style>body{font-family:system-ui;max-width:680px;margin:32px auto;padding:0 16px;line-height:1.7}
a{color:#2D6CDF}li{margin:8px 0}.note{color:#777;font-size:14px}</style></head>
<body><h2>LX Music ${TAG} APK</h2>
<p class="note">国内下载通道（GitHub Releases 中转）。点下面对应架构的 APK：</p>
<ul>${rows}</ul>
<p class="note">universal 通吃但体积大；手机一般选 arm64-v8a。</p>
</body></html>`, {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'max-age=600' },
  })
}

async function handleRequest(request) {
  const url = new URL(request.url)
  if (url.pathname === '/download' || url.pathname === '/download/') {
    return html()
  }

  if (url.pathname.startsWith('/download/')) {
    const name = url.pathname.slice('/download/'.length)
    if (!APK_NAME.test(name)) return new Response('invalid file name', { status: 400 })
    const upstream = await fetch(`https://github.com/${REPO}/releases/latest/download/${name}`, {
      redirect: 'follow',
    })
    if (!upstream.ok) return new Response('upstream error ' + upstream.status, { status: 502 })
    const headers = new Headers()
    headers.set('Content-Type', 'application/vnd.android.package-archive')
    headers.set('Content-Disposition', `attachment; filename="${name}"`)
    const len = upstream.headers.get('content-length')
    if (len) headers.set('Content-Length', len)
    return new Response(upstream.body, { status: 200, headers })
  }

  return new Response('not found', { status: 404 })
}
