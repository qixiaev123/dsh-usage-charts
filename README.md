# dsh-usage-charts · DSH 用量统计面板

DeepSeek Harness 的跨会话 **token 用量统计**插件：像 Codex 的用量视图一样，用堆叠柱状图、折线图、52 周热力图和排行榜，把 `$DSH_HOME/sessions` 里的用量日志变成一眼能读懂的统计。

> English summary: a usage dashboard for DeepSeek Harness. Multi-window (7d / 30d / 90d / 365d / all), per-model / per-conversation / per-workspace / per-tool breakdowns, stacked-bar and line charts, a 52-week heatmap, drill-down ranking, Y-axis zoom, and peak/off-peak cost estimates. All aggregation happens on the Host; the browser only renders the aggregated report.

- **纯展示**：不涉及支付，不写会话日志，不新增事件类型；唯一的写入是本地聚合缓存。
- **Host 侧聚合**：浏览器只收到聚合报告（约 30–70 KiB），拿不到原始日志行。
- **增量缓存**：按 zstd frame 字节偏移续读；切换窗口 / 维度 / 图表模式都不重扫日志。
- **零运行时依赖**：Host 只用 `node:fs` / `node:zlib`；Client 只 `require('react')` 与 `react/jsx-runtime`，图表为手写 SVG，不引图表库。

## 功能

- **时间窗口**：近 7 天 / 近 30 天 / 近 90 天 / 近 365 天 / 全部（按北京时间自然日分桶）。
- **分类维度**：按模型（model 名）· 按对话（会话标题或首条用户消息摘要）· 按工作区（cwd）· 按工具（tool name）。切换维度时主图、热力图、排行表同步更新。
- **主图双模式**（右上角切换，同一份聚合数据）：
  - 每日堆叠柱状图（每天一根，按分类分段）；
  - 折线图（Codex 风格）：每个分类一条日粒度折线，点击图例可临时隐藏某个分类。
- **52 周日历热力图**：悬停任意一天显示当日总量、调用次数与各分类占比；也跟随当前维度 / 下钻过滤。
- **排行榜 Top N**：名称、输入 / 输出 / 缓存命中 / 缓存写、总 token、调用次数、估算费用、占比条；**点击任意一行下钻**为该条目的每日曲线。默认 Top 10，可配置。
- **纵轴（用量）缩放**：`＋ / − / 重置` 调整 token 值轴倍率（×0.5–×50，每次 ×1.5）；`Ctrl/⌘ + 滚轮` 在图表上缩放；轴上限按当前数据最大值 ÷ 倍率计算，放大后被裁剪的数值在图表右上角有「超出纵轴（已裁剪）」提示。折线图的轴上限按当前可见（未隐藏）分类的最大值拟合。
- **悬浮提示跟随鼠标、显示在指针下方**，不会盖住正在看的折线 / 柱。
- **费用估算**：区分高峰 / 空闲时段（北京时间工作日 9–12、14–18 为高峰，空闲价为高峰一半），界面标注「估算值」。
- **状态持久化**：时间窗口、分类维度、图表类型存 `localStorage`，刷新页面 / 重启桌面端后保留。
- **两个入口**：侧边栏图标打开独立面板；设置页也有「用量统计」分区。

## 安装

需要 DeepSeek Harness `^0.2.0-rc.2` 或 `^0.3.0-rc.1`（Node ≥ 22.19）。

### 通过 dsh-market 插件市场

在 DSH 的插件市场里搜索 **dsh-usage-charts**（条目 `qixiaev123/dsh-usage-charts`），点安装。

### 命令行

用 GitHub Release 的预构建 tarball（推荐，免构建、免 `allowBuilds` 授权）：

```sh
dsh plugin --profile <profile> add https://github.com/qixiaev123/dsh-usage-charts/releases/download/v1.0.0/dsh-usage-charts-1.0.0.tgz
```

或者直接从 GitHub 源码安装（仓库自带 `lib/` 构建产物）：

```sh
dsh plugin --profile <profile> add github:qixiaev123/dsh-usage-charts
```

把 `<profile>` 换成你实际使用的 profile 名（**桌面端不要默认成 `web`**：看 `%APPDATA%\dsh-tauri\.store.dat` 的 `active_profile`，或 `DSH_PROFILE`）。安装后**完全退出桌面应用再重新打开**（托盘 → 退出；直接关窗口只是收起到托盘），Host 侧模块不会热替换。

安装完成后的入口：

- **侧边栏柱状图图标**（全局面板图标区，悬停提示「用量统计」）→ 全屏「用量统计」面板；
- **设置 → 用量统计** 分区。

不需要手工改 `cordis.patch.yml`：bundle 自带的 patch 会插入 Host 行 `usage-panel`。

## 使用

- 顶部切换 **时间窗口** 与 **分类维度**；
- 「每日用量」标题右侧：**图表类型**（柱状图 / 折线图）+ **纵轴缩放**（`− ×N ＋ 重置`）；
- 折线图：悬停显示准线与当日各分类明细；点击图例可隐藏 / 恢复该分类（切换窗口 / 维度 / 下钻后自动重置）；悬停提示在指针下方；
- 热力图：悬停显示当日总量、调用次数与分类占比；
- 排行榜：点击一行下钻，只画该条目的每日曲线（顶部有「清除下钻」）；再点同一行取消；
- 右上角「刷新」强制立即重扫日志（平时 8 秒内复用缓存，切换窗口 / 维度不重扫）。

## 配置

在 profile 的 patch 层覆盖，路径 **`~/.dsh/profiles/<profile>/cordis.patch.yml`**（桌面端的 profile 目录同上；例如 `$DSH_HOME/profiles/<active_profile>/cordis.patch.yml`）。追加一个按 id 定向的 patch：

```yaml
- id: usage-panel
  name: dsh-usage-charts
  config:
    topN: 15                       # 排行条数（1–50）
    cacheTtlMs: 8000               # 扫描结果复用时间（毫秒）
    maxHeatmapWeeks: 52            # 热力图周数（1–104）
    pricing:                       # 高峰时段单价：货币单位 / 1M tokens
      deepseek-flash:    { input: 2, cacheRead: 0.2, cacheWrite: 2, output: 3 }
      deepseek-v4-flash: { input: 2, cacheRead: 0.2, cacheWrite: 2, output: 3 }
      # 想移除某个默认单价：值写 null
    holidays: ['2026-01-01', '2026-02-17']   # 北京时间日期 → 按空闲价计
    currency: CNY
    currencySymbol: '¥'
    offPeakRatio: 0.5
    peakWindows: [[9, 12], [14, 18]]
```

所有可用键（均可省略）：`sessionRoot`（默认 `$DSH_HOME/sessions`）、`cacheFile`（默认 `$DSH_HOME/storages/usage-panel/cache.json`）、`cacheTtlMs`、`topN`、`maxHeatmapWeeks`、`maxSeriesDays`、`offPeakRatio`、`peakWindows`、`holidays`、`currency`、`currencySymbol`、`priceUnit`、`pricing`、`pricingNote`、`warmupDelayMs`。

> 插件没有声明 Cordis `Config` schema（避免依赖 profile 不可解析的 `@deepseek-ai/schemastery`），所以设置页不会生成表单；配置以 `cordis.patch.yml` 为准，非法值会回退默认值而不会让插件启动失败。

## 数据来源与口径

所有数字都来自 `$DSH_HOME/sessions/**/session.*.jsonl.zstd`（以及同名明文 `.jsonl`）。**没有硬编码的模型名、工具名或工作区**，全部从事件元数据读取：

| 用途 | 来源 |
| --- | --- |
| 会话 id / 工作区 / 创建时间 | 首行 `session` 记录的 `id` `cwd` `createdAt` |
| 会话标题 | `session/title` 的 `data.title`；缺失时取首条 `user/message` 的文本 |
| 模型 / 提供方 | `assistant/message` 的 `data.message.source.model/provider`（备用 `request/context`、`request/header`） |
| 用量 | `assistant/message` 的 `data.usage.*Tokens`；兼容 `assistant/chunk` 且 `data.chunk.type === "usage"` |
| 工具调用 | `tool/call` 的 `data.name`，按 `data.turn` / `data.step` 与同一次补全配对 |

要点：

- **zstd 多 frame 容器**：`session.*.jsonl.zstd` 是多个完整 zstd frame 的拼接（每次耐久 append 一帧）。解码先走 frame 边界（magic → frame header → block header），再逐帧解压；尾部未写完的帧忽略，下次 append 自动续上。
- **格式版本去重**：同一会话目录可能同时有 `session.jsonl.zstd`、`session.v3.*`、`session.v4.*` 等完整历史的副本，只读最高版本，避免重复计数。
- **同 `(turn, step)` 替换语义**：流式 usage 会被同一步最终 `assistant/message.usage` 替换而不是相加。
- **增量缓存**：`$DSH_HOME/storages/usage-panel/cache.json` 记录每个会话已消费到的 frame 字节偏移；文件变大只解新增帧，文件变小 / 版本变化 / 帧边界丢失则全量重读。重启进程命中缓存。
- **维度口径**：按模型 / 对话 / 工作区是「每次补全 = 1 次调用」；**按工具**时，同一次补全（同一 turn/step）里请求的多个工具按 1/N 均摊该次 token，`调用次数` 是真实工具调用次数，未请求工具的补全归入「（无工具调用）」。四个维度的 token 总量恒等。
- **费用**：`(输入·p_in + 缓存读·p_cacheRead + 缓存写·p_cacheWrite + 输出·p_out) / 1e6 × 时段系数`，`时段系数 = 1`（高峰）或 `offPeakRatio`（空闲，默认 0.5）。高峰 = 北京时间周一至周五 09:00–12:00、14:00–18:00，且不在 `holidays` 内。

### 需要知道的限制

- **日志不含价格**：单价来自插件配置 `pricing`，随包默认值只是**示例值**（不是官方价目表），请按你的实际账单覆盖。未配置单价的模型不计入估算，并在说明里列出。
- **法定节假日**：DSH 运行时没有节假日数据源，插件提供 `holidays` 配置列表（默认空，只按工作日 + 时段判定）。
- **按工具的 token 是推导值**：日志只有「每次补全」的 usage，没有「每个工具」的 usage；本插件按同一 turn/step 的工具均摊。
- 插件不注册 `ctx.tools` 查询工具（profile 安装的 bundle 无法可靠 import Harness 内部的 `defineTool`）；对外查询面是 Host 的只读 HTTP 接口。

## 实现结构

```text
src/
├── shared/types.ts       Host↔Client 线格式
├── host/
│   ├── index.ts          apply(ctx, config)：ctx.effect 注册路由、预热扫描、卸载时落盘缓存
│   ├── log-reader.ts     多 frame zstd 走查 + JSONL 解码 + 版本识别
│   ├── scanner.ts        会话发现、单版本去重、增量 fold、cache.json 持久化
│   ├── aggregate.ts      窗口 / 维度 / 热力图 / 排行 / 下钻报告
│   ├── pricing.ts        北京时间高峰 / 空闲判定与费用
│   └── config.ts         config 校验与默认值
└── client/
    ├── entry.tsx          __ModuleLoader__ 工厂：注册 locale / styles / 三个 slot
    ├── dashboard.tsx      面板骨架、窗口 / 维度 / 图表类型切换、缩放控件、排行
    ├── charts.tsx         手写 SVG：堆叠柱状图、多折线图、52 周热力图、提示
    ├── zoom.ts            纵轴缩放纯函数
    └── api.ts / format.ts / locale.ts / style.ts / icon.tsx
lib/                      构建产物（安装后 Harness 加载这里）
scripts/                  构建、真日志聚合断言、增量回归、SSR 渲染冒烟、缩放断言
```

- Host 路由（`ctx.effect` 注册，卸载自动移除；**仅回环地址**）：`GET /api/usage-panel/report?window=7d|30d|90d|365d|all&dim=model|session|workspace|tool[&drill=<key>][&refresh=1]` 与 `GET /api/usage-panel/health`。
- Client 三个座位：`sidebar.panellist`（`usage-panel`，order 35）、`main`（keyed `usage-panel`）、`settings.section`（`usage-panel`，order 240）。
- Client 持久化：`localStorage['dsh-usage-panel:prefs.v1']` → `{ window, dimension, chart }`。

## 开发

```sh
npm install
npm run test        # 类型检查 + 构建 + 真日志聚合断言 + 增量缓存回归 + SSR 渲染冒烟 + 纵轴缩放断言
npm run report      # 打印每个窗口 × 维度的聚合结果
npm run build       # 产出 lib/host/index.js 与 lib/client.js
```

- `src/` 是 TypeScript 源码；`lib/` 是提交在仓库里的构建产物（安装时不需要构建工具链）。
- `scripts/render-smoke.tsx` 用 ReactDOMServer 把真实报告文档喂给各图表组件做渲染验证。
- `scripts/incremental-test.ts` 用合成日志验证 zstd frame 追加、同 step 替换、撕裂帧、缓存重启复用。

## 许可

MIT © qixiaev123
