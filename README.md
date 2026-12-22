# 拼多多打卡 · Loon

打开拼多多 App 的百亿补贴会员打卡页一次，自动捕获并保存登录凭证（CK）；每天 **08:18** 自动查询并打卡，通知积分与连续打卡天数。遇到抽奖日只提醒，不自动抽奖。

只适配 **Loon 3.5.1(983) 及以上版本**（使用新版 `request if ... then script(...)` / `cron ... then script(...)` 语法）。

## 安装

### 一键导入

[点此导入 Loon](https://www.nsloon.com/openloon/import?plugin=https%3A%2F%2Fraw.githubusercontent.com%2Fimthnio%2Floon-pdddk%2Fmain%2FPlugins%2FPinduoduo.lpx)

### 手动安装

打开 Loon →「配置」→「插件」→ 右上角 **+** → 填入：

```text
https://raw.githubusercontent.com/imthnio/loon-pdddk/main/Plugins/Pinduoduo.lpx
```

保存后启用插件 **拼多多打卡（自动获取 CK）**。脚本由插件从本仓库的 `main` 分支远程加载：

```text
https://raw.githubusercontent.com/imthnio/loon-pdddk/main/Scripts/pdddk.js
```

### 开启 MITM

1. Loon →「配置」→「MITM」→ 打开 **MITM** 总开关。
2. 安装并信任 Loon 的 HTTPS 证书：设置 → 通用 → 关于本机 → 证书信任设置 → 打开 **Loon** 开关。
3. 插件会自动合并以下解密域名：

```text
m.pinduoduo.net, api.pinduoduo.com, mobile.yangkeduo.com
```

插件同时为这三个域名添加了 `PROTOCOL,UDP,DEST-PORT,443 → REJECT` 规则，让 HTTP/3 自动回落到 TCP，否则 Loon 无法解密 QUIC 请求。规则只影响这三个域名的 UDP 443，不影响其他流量。

## 首次获取 CK

1. 保持 Loon 运行（分流模式或全局代理均可），确认 MITM 已开启、证书已信任。
2. 完全退出拼多多 App 后重新打开，进入 **百亿补贴 → 会员 / 打卡页**（页面带 `xbrand_points_landing` 或 `tandy_vase`），停留或下拉刷新几秒。
3. Loon 发出通知 **「拼多多打卡 → CK 获取成功」**，表示凭证已保存到 Loon 本机持久存储。
4. 每天 08:18（设备本地时区）自动运行。首次运行若提示 **CK 已失效 / CK 不完整**，回到第 2 步重新进入页面捕获即可。

> 在 Loon →「日志」里搜索 `[拼多多打卡]` 可以看到运行记录；日志只记录 token 长度、Cookie 项数、接口 HTTP 状态和截断的响应片段，不输出保存在本地的 token 明文。
> 如果收不到通知，请在 iOS「设置 → 通知 → Loon」中允许通知，并确认 Loon 内的通知开关已开启。

## 工作方式

| 阶段 | 触发 | 行为 |
| --- | --- | --- |
| 捕获 | 命中 `m.pinduoduo.net`、`api.pinduoduo.com/api/`、`mobile.yangkeduo.com` 的请求 | 只读取请求头：`cookie`、`accesstoken`、`anti-token`、`user-agent`、`referer`；不读取、不修改请求体，原请求照常发出 |
| 查询 | 每天 `18 8 * * *` | `POST /brand-burberry/bybt_point/index` 判断今日状态 |
| 打卡 | 今日状态为可打卡 | `POST /brand-burberry/bybt_point/manual_sign`，请求体 `{"is_draw":false,"isPostRisk":true}`；随后重新查询积分 |
| 抽奖日 | `isDraw=true` | 只通知「今日为打卡抽奖日」，不调用抽奖 |
| 通知 | 运行结束或异常 | 系统通知显示已打卡 / 成功（含积分变化与连续天数）/ 风控 / CK 失效 / 网络失败 |

接口域名、路径、请求头和 `anti-token` 逻辑与上游保持一致。状态保存在 Loon 的 `$persistentStore`，键名为 `pdd_loon_state_v1`。

## Quantumult X → Loon 改动

| 项目 | Quantumult X 原版 | 本仓库 Loon 版 |
| --- | --- | --- |
| 读取 / 写入存储 | `$prefs.valueForKey` / `setValueForKey` | `$persistentStore.read` / `write`（参数顺序改为 value, key） |
| 通知 | `$notify(title, subtitle, body)` | `$notification.post(title, subtitle, body)` |
| HTTP 请求 | `$task.fetch` 返回 Promise，`response.statusCode` | `$httpClient.post` 回调 `(error, response, data)`，`response.status` |
| 请求触发 | `[rewrite_local]` 三条 `script-request-header` | `[Script]` 三条 `request if ... then script(...)` |
| 定时任务 | `[task_local] 18 8 * * *`，绑定设备 | `[Script] cron "18 8 * * *" then script(...)`，不绑定设备 |
| MITM 域名 | `[MITM] hostname` | `[Mitm] hostname`，并增加三条 UDP 443 回落规则 |
| 状态键 | `pdd_qx_state_v1` | `pdd_loon_state_v1` |

**由 QX 迁移到 Loon 时状态不共用**：安装后按「首次获取 CK」重新进入一次打卡页即可。原版 `require-devices=18784FD7C73A` 是 Quantumult X 的设备限制，Loon 插件不设置设备绑定。

## 自定义

定时时间在 `Plugins/Pinduoduo.lpx` 的 `cron "18 8 * * *"` 一行修改，格式为 `分 时 日 月 周`，使用设备本地时区。修改后重新导入或更新插件。

如需查看脚本调试日志，可在 Loon →「脚本」中找到对应脚本并开启调试；本脚本的日志前缀为 `[拼多多打卡]`。

## 仓库文件

| 路径 | 说明 |
| --- | --- |
| `Plugins/Pinduoduo.lpx` | Loon 插件：MITM、CK 捕获脚本规则、每日定时任务、UDP 443 回落规则 |
| `Scripts/pdddk.js` | 适配 Loon 运行时的打卡脚本 |
| `App-Icons/pinduoduo-official.png` | 拼多多官方 App 图标（256×256）；`pinduoduo.png` 保留为同一图标的兼容别名 |
| `tests/pdddk.test.js` | Loon 运行时模拟测试：CK 捕获、token 更新、已打卡、成功打卡、抽奖日、风控、鉴权失败、网络失败等 |
| `tests/plugin.test.js` | 插件元数据、MITM 域名、调度、URL 正则与残留 QX API 检查 |
| `package.json` | 测试命令 `npm test` 与 Node.js 版本要求（无第三方依赖） |
| `.gitignore` | 忽略 `.DS_Store`、`node_modules/` 与 `npm-debug.log*` |

## 本地验证

需要 Node.js 18+：

```bash
node --check Scripts/pdddk.js
node --test tests/*.test.js
```

测试使用本地 mock 的 Loon `$persistentStore`、`$httpClient.post`、`$notification.post`、`$done` 与 `$request`，不会访问拼多多或发送通知。

## 图标

插件图标取自拼多多官方 App「拼多多 - 多多买菜，百亿补贴」的 App Store 图标，仅用于标识对应 App：

- App Store：[拼多多 - 多多买菜，百亿补贴](https://apps.apple.com/cn/app/id1044283059)
- Bundle ID：`com.xunmeng.pinduoduo`
- 开发者：Shanghai Xunmeng Information Technology Co., Ltd.
- 图标版权归拼多多所有；本仓库只做了圆角透明处理与 `256×256` 缩放。

## 数据与来源

- 脚本只会在本机 Loon 持久存储中保存拼多多登录凭证；定时运行时只向拼多多官方接口 `m.pinduoduo.net` 发请求，对 `api.pinduoduo.com` / `mobile.yangkeduo.com` 仅读取请求头；不向任何第三方服务器发送数据。
- 上游脚本：`ZenmoFeiShi/Qx` 的 [`pdddk.js`](https://github.com/ZenmoFeiShi/Qx/blob/main/pdddk.js)，commit [`2d74749ffced46f25196dafe82f0568abadff48f`](https://github.com/ZenmoFeiShi/Qx/commit/2d74749ffced46f25196dafe82f0568abadff48f)，版本 `1.0.0`（2026-12-19），原作者 `TG@ZenMoFiShi`。
- Loon 适配：`imthnio`，2026-12-20。上游代码版权归原作者所有。
- 上游在 2026-12-21 已更新到 `1.2.0`（新增消费券点亮任务）；本插件仍基于 `1.0.0` 移植，只回移了 ETag 透传、显式 POST 等接口兼容性修复，未包含点亮任务。
