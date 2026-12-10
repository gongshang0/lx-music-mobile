# 听歌识曲代理（免 App 端 Token）

App 默认请求 `https://lx-recognize.gongshangss.dpdns.org/recognize`，
识别服务的密钥放在 Worker 里，手机端不需要填 token。

## 部署步骤

1. 登录 Cloudflare（用你自己的账号/API Token），在仓库根目录执行：

   ```bash
   npx wrangler deploy cloudflare/recognize-worker.js --name lx-recognize
   ```

2. 写入识别服务密钥（Worker Secret，不会出现在代码或 App 里）：

   ```bash
   npx wrangler secret put AUDD_TOKEN --name lx-recognize
   ```

   AudD 的 token 在 https://audd.io/ 注册后获得（有免费额度）。

3. 在 Cloudflare 控制台把域名 `lx-recognize.gongshangss.dpdns.org`
   路由到 `lx-recognize` 这个 Worker（DNS 指向 Cloudflare 即可）。

4. App 里打开「播放页 → 更多 → 🎤」直接点「开始识别」即可，不用填任何字段。

## 不用自建 Worker 时

在识别弹窗里把接口地址改成 `https://api.audd.io/`，并填入自己的 AudD Token，
效果一样，只是密钥存在手机上、走 AudD 的国际线路。

## 说明

- App 上传的是 12 秒 16kHz 单声道 WAV，只用于本次识别。
- 想换成别的识别服务，只需改 Worker 里的 `AUDD_ENDPOINT` 和密钥字段；App 不用改。
