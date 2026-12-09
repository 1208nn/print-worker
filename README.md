# print-worker

把打印请求送进内网打印机：Cloudflare Worker 通过 VPC 绑定连到打印机所在的网段，网页界面在浏览器里把 PDF / 图片转成 PostScript 或 PCL，任务由 Durable Object 排队串行发送。

## 结构

| 路径 | 作用 |
| --- | --- |
| `src/index.ts` | 入口：路由表、参数校验、静态资源与安全响应头 |
| `src/auth.ts` | `PRINT_KEY` 校验 |
| `src/spooler.ts` | Durable Object：串行打印、保留最近 25 条任务、重启后标记中断任务 |
| `src/printer.ts` | 文档封装（`text` / `escpos` / `passthrough`）与 raw、IPP 两种传输 |
| `src/ipp.ts` | IPP Print-Job 编码与状态码 |
| `src/client/` | 浏览器端：pdf.js 渲染页面，自写 PostScript / PCL 光栅编码 |
| `scripts/wrangler.mjs` | 部署前读线上 `PRINTER_NET` 绑定，生成临时配置交给 wrangler |
| `test/` | `node --test`，用假的 socket / 绑定跑通全部服务端逻辑与编码器 |

## 面板配置

仓库里只有代码和结构，运行时配置全部在 Cloudflare 面板：

**Settings > Bindings** — 添加一个名为 `PRINTER_NET` 的 VPC Network 绑定，选打印机所在的 Cloudflare Tunnel。`scripts/wrangler.mjs` 部署前会用 `wrangler deployments list` 和 `wrangler versions view` 读出这条绑定的隧道，临时写进配置再部署，所以换隧道只在面板里改。

**Settings > Variables and Secrets** — `wrangler.jsonc` 里的 `keep_vars` 保证部署不会删掉它们：

| 变量 | 说明 |
| --- | --- |
| `PRINTER_MODE` | `raw`（JetDirect 9100）或 `ipp` |
| `PRINTER_TARGET` | 打印机地址，raw 用 `host:9100`，IPP 用 `host:631` |
| `PRINTER_IPP_PATH` | IPP 队列路径，家用机一般是 `/ipp/print`，CUPS 是 `/printers/<队列>` |
| `MAX_UPLOAD_MB` | 单个文档大小上限 |
| `PRINT_KEY`（Secret） | 访问接口用的密钥，网页界面和脚本都要带上；没配就拒绝服务 |

**Settings > Build**（Git 集成部署）：

| 项 | 值 |
| --- | --- |
| Build command | `pnpm run build` |
| Deploy command | `node scripts/wrangler.mjs deploy` |

首次部署时线上还没有 `PRINTER_NET` 绑定，加一个构建变量 `TUNNEL_ID` = 隧道 UUID 顶上。

## 接口

页面本身公开，接口一律要 `Authorization: Bearer <PRINT_KEY>`。

| 请求 | 说明 |
| --- | --- |
| `GET /` | 网页界面 |
| `GET /api/printer` | 打印机配置 |
| `GET /api/spool` | 最近 25 条任务 |
| `POST /api/spool?title=&kind=&copies=&feed=` | 打印请求体；`kind` 为 `text`、`escpos` 或 `passthrough`，`feed=0` 表示不加换页 |
| `POST /api/selftest?copies=` | 打印一张测试页 |
| `GET /healthz` | 存活检查，不需要密钥 |

成功返回 202 和任务对象，打印机或队列出错返回 502。

## 打印格式

- `text`：换行转成 CRLF，`feed` 打开时末尾加换页符。内容按 UTF-8 原样送出，热敏机请用 ESC/POS。
- `escpos`：前后包上初始化与切纸指令。
- `passthrough`：字节原样送出，网页界面转换出来的 PostScript / PCL 走这里。

网页界面用 pdf.js 把 PDF 或图片渲染到 A4 画布，再编码成 PostScript（8 位灰度或 RGB，Flate + ASCII85）或 PCL 5e（1 位黑白，Bayer 抖动，TIFF packbits）。转换全在浏览器里完成，Worker 只负责把结果送给打印机。

## 开发

需要 Node 24 及以上（测试直接运行 TypeScript 源码）。

```bash
pnpm install
pnpm build   # esbuild 打包 src/client → public/
pnpm check   # tsc --noEmit
pnpm test    # node --test
pnpm run dev     # 读线上 PRINTER_NET 绑定；VPC 绑定走远程会话，需要已登录
pnpm run deploy  # 注意是 pnpm run，pnpm deploy 是 pnpm 自带命令
```

`wrangler types` 会在改动绑定后重新生成 `worker-configuration.d.ts`。仓库配置里故意不写 `vpc_networks` 和 `vars`：VPC 绑定、变量、密钥的类型都由 `src/env.d.ts` 声明，所以别把它们加回 `wrangler.jsonc`，否则两处声明会冲突。
