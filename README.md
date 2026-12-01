# 系统状态 · DSH System Monitor

中文 | [English](#english)

为 **macOS 上的 DeepSeek Harness（DSH）桌面端** 定制的系统监视插件：在对话标题栏右侧常驻一条紧凑的状态条，点开即可看到这台机器的 CPU、GPU、内存、磁盘、网络和芯片温度。

![状态条与详情面板](docs/preview.svg)

> 适配范围：macOS + DSH 桌面端（Web 界面）。插件通过 DSH 的 `/api` 通道取数，因此需要带 Web 载体的 DSH；纯 CLI/TUI 环境不会显示界面。

## 功能

- **顶部状态条**（对话标题栏右侧，会话标题同一行）：`CPU · GPU · 内存 · 温度 · 网络`，每 2 秒刷新；窗口隐藏时自动放慢到 8 秒。
- **点击展开详情面板**：
  - CPU：总占用、P 核 / E 核分簇占用、1/5/15 分钟负载、历史曲线；
  - GPU：占用率、渲染 / 平铺占用、GPU 内存占用、历史曲线；
  - 温度：芯片最高温、P 核 / E 核 / GPU 分簇温度、电池温度、系统热量状态；
  - 内存：已用 / 总量、已锁定 / 活跃 / 非活跃 / 已压缩 / 空闲 / 其他 分项条与图例；
  - 磁盘：数据卷已用 / 可用 / 总容量；
  - 网络：上下行速率 + 双线历史曲线、自启动以来的累计流量；
  - 底部：运行时间、刷新频率，采样失败时提示"显示的是上一次成功数据"。
- **中英文界面**：跟随 DSH 的语言设置（`设置 → 通用 → 语言`）自动切换，无需重启。
- **本机采样**：数据只在本机读取、不联网、不上传；无需管理员权限。
- **失败可见**：状态条变暗并带黄点，面板底部说明原因，不会静默显示旧数据。

## 温度是怎么读的

Apple Silicon 的芯片二极管温度不在 `powermetrics` 之外公开提供，但 `AppleSMC` 用户客户端在当前 macOS 上**无需 root** 即可读取。插件因此：

1. 附带一个 C 读取器 [smc-helper.c](smc-helper.c)，首次使用时用本机 `clang` 编译一次（约 1 秒，含首次键枚举），二进制与键名缓存到 `~/.dsh/cache/dsh-system-monitor/`；
2. 之后每次只读缓存中的代表键（约 40–60 ms），4 秒刷新一次；
3. 需要 **Xcode Command Line Tools**（`xcode-select --install`）。没有编译器、构建失败或系统拒绝读取时，面板会退回电池温度并写明原因，不会假装有芯片温度。

## 安装

**从 npm 安装（推荐）**

```sh
dsh plugin add @lichaoci-lcc/dsh-system-monitor
```

**从本地目录安装**

1. 把本仓库克隆或下载到任意目录；
2. 打开 DSH 桌面端 → 侧边栏 **插件（Plugins）** → **添加插件（Add plugin）** → 选择该目录；
3. 启用后，对话标题栏右侧出现状态条（无需重启）。

也可以在 DSH 里让 agent 用 `plugin_manager install_bundle` 安装本地目录。

## 数据与隐私

- 只读本机公开指标（`os`、`vm_stat`、`netstat`、`ioreg`、`pmset`、AppleSMC）；
- 不写 SMC、不修改系统文件、不安装后台常驻服务、不申请管理员权限；
- 插件只有两个半：Host 采样 + Client 渲染，采样端点仅本机已认证的 DSH 页面可读。

## 已知限制

- 温度键名随芯片型号变化：已在 Apple Silicon（M1 Max，macOS 26）验证；其他 Apple Silicon / Intel 机型应能运行，但 GPU 或分簇温度可能缺失（会显示 `—` 并说明）；
- 非 macOS 系统只显示 CPU、内存、磁盘，GPU / 内存分项 / 网络 / 温度留空；
- 目前没有 `Config` 配置项，刷新频率等常量为代码内设定；
- 需要 DSH 桌面端或带 `/api` 的 Web 载体；纯 CLI/TUI 不显示界面。

## 目录结构

```
index.js            Host 半：采样 CPU / GPU / 内存 / 磁盘 / 网络，注册采样端点
chip-temperature.js Host 半：编译并调用 SMC 读取器（带缓存与回退）
smc-helper.c        AppleSMC 温度读取器（C，首次使用时本机编译）
client.js           Client 半：顶部状态条 + 详情面板（React.createElement，无构建步骤）
cordis.patch.yml    DSH 插件行声明
locale/{en,zh}.json 插件显示名与介绍（中英文）
docs/               详情文档与示意图
```

## 开发

- 无依赖、无构建步骤：Host 是 ES module，Client 是 DSH 模块加载器格式的单文件；
- 修改后，在 DSH 里把插件行禁用再启用即可加载新代码（Client 半支持 HMR）；
- 编译缓存位于 `~/.dsh/cache/dsh-system-monitor/`，删掉即会在下次读取时重新编译。

## License

[MIT](LICENSE)

---

<a id="english"></a>

# DSH System Monitor

[中文](#系统状态--dsh-system-monitor) | English

A system-monitor plugin for **DeepSeek Harness (DSH) on macOS**: a compact chip sits on the right of the conversation header, and clicking it opens a detail panel with this machine's CPU, GPU, memory, disk, network and chip temperatures.

![Chip and detail panel](docs/preview.svg)

> Scope: macOS + DSH desktop (Web UI). The plugin reads its data through DSH's `/api` channel, so it needs a DSH build with the Web carrier; a pure CLI/TUI has no place to render it.

## What it shows

- **Header chip** (right of the Session title row): `CPU · GPU · RAM · Temp · Net`, refreshed every 2 seconds and slowed to 8 seconds while the window is hidden.
- **Detail panel on click**:
  - CPU: total utilization, P-core / E-core clusters, 1/5/15-minute load, history sparkline;
  - GPU: utilization, renderer/tiler, GPU memory, history sparkline;
  - Temperature: hottest chip die, P/E/GPU cluster temperatures, battery sensor, system thermal state;
  - Memory: used / total, wired / active / inactive / compressed / free / other breakdown with legend;
  - Disk: data volume used / available / total;
  - Network: up/down rates with a two-line history and totals since boot;
  - Footer: uptime, refresh cadence, and a notice when a sample fails (the shown values are the last good read).
- **English and Chinese UI**: follows DSH's language setting (`Settings → General → Language`) without a reload.
- **Local only**: samples are read on this machine, never uploaded, and need no administrator rights.
- **Honest failure states**: the chip dims with a warning dot and the panel explains the reason instead of silently showing stale data.

## How the temperature is read

Apple Silicon die temperatures are not available through public tools, but the `AppleSMC` user client is readable **without root** on current macOS. The plugin therefore:

1. ships a small C reader ([smc-helper.c](smc-helper.c)) that is compiled once on first use with the local `clang` (about a second, including the first key enumeration); the binary and the discovered key names are cached under `~/.dsh/cache/dsh-system-monitor/`;
2. afterwards reads only the cached representative keys (about 40–60 ms) and refreshes every 4 seconds;
3. needs **Xcode Command Line Tools** (`xcode-select --install`). Without a compiler, on a failed build, or when the system refuses SMC access, the panel falls back to the battery sensor and states the reason — it never pretends to have chip temperatures.

## Install

**From npm (recommended)**

```sh
dsh plugin add @lichaoci-lcc/dsh-system-monitor
```

**From a local directory**

1. Clone or download this repository into any directory;
2. Open the DSH desktop app → **Plugins** → **Add plugin** → select that directory;
3. Enable it; the chip appears on the right of the conversation header (no restart needed).

An agent in DSH can also install the local directory with `plugin_manager install_bundle`.

## Data and privacy

- Reads only public local metrics (`os`, `vm_stat`, `netstat`, `ioreg`, `pmset`, AppleSMC);
- never writes SMC keys, never modifies system files, installs no background service and requests no administrator rights;
- the sampling endpoint is reachable only by this machine's authenticated DSH page.

## Known limitations

- SMC key names vary by chip: verified on Apple Silicon (M1 Max, macOS 26). Other Apple Silicon and Intel Macs should run, but GPU or per-cluster temperatures may be missing (shown as `—` with an explanation).
- On non-macOS systems only CPU, memory and disk appear; GPU, the memory breakdown, network and temperature stay empty.
- There is no `Config` schema yet; refresh cadence and similar constants live in the code.
- Requires the DSH desktop app or a Web carrier that serves `/api`; a pure CLI/TUI shows no UI.

## Layout

```
index.js            Host half: samples CPU / GPU / memory / disk / network, registers the sampling endpoint
chip-temperature.js Host half: builds and drives the SMC reader (caching and fallbacks)
smc-helper.c        AppleSMC temperature reader (C, compiled locally on first use)
client.js           Client half: header chip and detail panel (React.createElement, no build step)
cordis.patch.yml    DSH plugin row declaration
locale/{en,zh}.json Plugin title and description (Chinese and English)
docs/               Detail document and illustration
```

## Development

- No dependencies and no build step: the Host half is an ES module, the Client half is a single DSH module-loader file;
- after an edit, disable and re-enable the plugin row in DSH to load new code (the Client half also supports HMR);
- the compile cache lives at `~/.dsh/cache/dsh-system-monitor/`; delete it to force a rebuild on the next read.

## License

[MIT](LICENSE)
