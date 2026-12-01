window.__ModuleLoader__.load({
  id: '@lichaoci-lcc/dsh-system-monitor',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useRef, useState } = React

    // The panel is portalled to the document body so the header's clipping and
    // the frame's stacking order cannot cut it. react-dom is a baseline module;
    // without it the panel still renders in place with fixed positioning.
    let createPortal = null
    try {
      const reactDom = require('react-dom')
      if (reactDom !== null && typeof reactDom.createPortal === 'function') createPortal = reactDom.createPortal
    } catch (error) {
      createPortal = null
    }

    const NS = 'system-monitor'
    /**
     * Connection endpoint of the Host half, document-relative like the Gateway's
     * own Remote calls so a mounted deployment keeps working.
     */
    const ROUTE = 'api/system-monitor/snapshot'
    const ENDPOINT = 'system-monitor/snapshot'
    const POLL_MS = 2000
    const HIDDEN_POLL_MS = 8000
    let rpcSequence = 0
    const PANEL_WIDTH = 348
    const PANEL_MAX_HEIGHT = 560
    const VIEWPORT_MARGIN = 12

    // Data inks: literal colors keep the chart readable in both themes, while
    // every surface, border and text color comes from theme tokens.
    const INK = {
      cpu: '#3b82f6',
      gpu: '#22c55e',
      down: '#3b82f6',
      up: '#a855f7',
      wired: '#64748b',
      active: '#2563eb',
      inactive: '#16a34a',
      compressed: '#db2777',
      other: 'rgba(100, 116, 139, 0.55)',
      free: 'rgba(148, 163, 184, 0.30)',
      good: '#16a34a',
      danger: '#ef4444',
      warn: '#f59e0b',
    }

    const CSS = `
.dsh-sysmon-anchor { display: inline-flex; align-items: center; }
.dsh-sysmon-chip {
  display: inline-flex; align-items: center; gap: 8px;
  flex: 0 1 auto; min-width: 0;
  height: 26px; margin: 0; padding: 0 10px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.35));
  border-radius: 999px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font: inherit; font-size: 11px; line-height: 1; white-space: nowrap;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}
.dsh-sysmon-chip[aria-expanded='true'] {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.12));
  color: var(--dsw-alias-label-primary, inherit);
}
@media (hover: hover) {
  .dsh-sysmon-chip:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.12)); }
}
.dsh-sysmon-chip:focus-visible {
  outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary, #3b82f6));
  outline-offset: 2px;
}
.dsh-sysmon-glyph { flex: none; width: 13px; height: 13px; opacity: 0.85; }
.dsh-sysmon-metric { display: inline-flex; align-items: baseline; gap: 3px; }
.dsh-sysmon-label {
  color: var(--dsw-alias-label-tertiary, inherit);
  font-size: 10px; letter-spacing: 0.02em;
}
.dsh-sysmon-value {
  color: var(--dsw-alias-label-primary, inherit);
  font-variant-numeric: tabular-nums; font-weight: 500;
}
.dsh-sysmon-value.is-muted { color: var(--dsw-alias-label-tertiary, inherit); font-weight: 400; }
.dsh-sysmon-sep {
  width: 1px; height: 10px; flex: none;
  background: var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.3));
}
@media (max-width: 1180px) {
  .dsh-sysmon-chip-extra, .dsh-sysmon-chip-extra-sep { display: none; }
}
@container (max-width: 900px) {
  .dsh-sysmon-chip-extra, .dsh-sysmon-chip-extra-sep { display: none; }
}
@media (max-width: 760px) {
  .dsh-sysmon-chip-gpu, .dsh-sysmon-chip-gpu-sep { display: none; }
}
@container (max-width: 560px) {
  .dsh-sysmon-chip-gpu, .dsh-sysmon-chip-gpu-sep { display: none; }
}
.dsh-sysmon-chip.is-stale .dsh-sysmon-value { opacity: 0.55; }
.dsh-sysmon-chip.is-stale::after {
  content: ''; flex: none; width: 5px; height: 5px; border-radius: 50%;
  background: var(--dsw-alias-state-warn-primary, #f59e0b);
}

.dsh-sysmon-panel {
  box-sizing: border-box;
  display: flex; flex-direction: column; gap: 0;
  padding: 12px 14px 10px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.24));
  border-radius: 16px;
  background: var(--dsw-specific-menu, var(--dsw-alias-bg-overlay, var(--dsw-alias-bg-layer-1, Canvas)));
  color: var(--dsw-alias-label-primary, CanvasText);
  box-shadow: var(--dsw-elevation-prominent, 0 10px 28px rgba(0, 0, 0, 0.22));
  font-size: 12px; line-height: 1.35;
  overflow-y: auto; overscroll-behavior: contain;
}
.dsh-sysmon-panel:focus { outline: none; }
.dsh-sysmon-head { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
.dsh-sysmon-title { font-size: 12px; font-weight: 600; }
.dsh-sysmon-host {
  flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  color: var(--dsw-alias-label-tertiary, inherit); font-size: 10px; text-align: right;
}
.dsh-sysmon-close {
  display: inline-flex; flex: none; align-items: center; justify-content: center;
  width: 20px; height: 20px; padding: 0; border: 0; border-radius: 6px;
  background: transparent; color: var(--dsw-alias-label-secondary, inherit);
  font-size: 14px; line-height: 1; cursor: pointer;
}
@media (hover: hover) {
  .dsh-sysmon-close:hover {
    background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.12));
    color: var(--dsw-alias-label-primary, inherit);
  }
}
.dsh-sysmon-close:focus-visible {
  outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary, #3b82f6));
  outline-offset: 1px;
}
.dsh-sysmon-section {
  display: flex; flex-direction: column; gap: 6px;
  padding: 9px 0;
  border-top: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.18));
}
.dsh-sysmon-section:first-of-type { border-top: 0; padding-top: 2px; }
.dsh-sysmon-row { display: flex; align-items: baseline; gap: 8px; }
.dsh-sysmon-row-end { margin-left: auto; }
.dsh-sysmon-name { color: var(--dsw-alias-label-secondary, inherit); font-size: 11px; }
.dsh-sysmon-number {
  font-size: 13px; font-weight: 600; font-variant-numeric: tabular-nums;
  color: var(--dsw-alias-label-primary, inherit);
}
.dsh-sysmon-note { color: var(--dsw-alias-label-tertiary, inherit); font-size: 10px; }
.dsh-sysmon-bar {
  display: flex; width: 100%; height: 6px; gap: 1px;
  border-radius: 999px; overflow: hidden;
  background: rgba(127, 127, 127, 0.18);
}
.dsh-sysmon-bar-fill {
  height: 100%; border-radius: 999px;
  transition: width 0.45s ease, background-color 0.3s ease;
}
.dsh-sysmon-bar-segment { height: 100%; }
.dsh-sysmon-sub {
  display: flex; align-items: baseline; gap: 8px;
  color: var(--dsw-alias-label-tertiary, inherit); font-size: 10px;
}
.dsh-sysmon-sub-end { margin-left: auto; font-variant-numeric: tabular-nums; }
.dsh-sysmon-legend {
  display: grid; grid-template-columns: 9px minmax(0, 1fr) auto;
  align-items: center; gap: 3px 7px;
  font-size: 10px; color: var(--dsw-alias-label-secondary, inherit);
}
.dsh-sysmon-legend-value { font-variant-numeric: tabular-nums; color: var(--dsw-alias-label-tertiary, inherit); }
.dsh-sysmon-dot { width: 8px; height: 8px; border-radius: 2px; }
@media (prefers-reduced-motion: reduce) {
  .dsh-sysmon-bar-fill { transition: none; }
}
.dsh-sysmon-spark { display: block; width: 100%; height: 34px; }
.dsh-sysmon-spark-empty { width: 100%; opacity: 0; }
.dsh-sysmon-two { display: flex; flex-direction: column; gap: 3px; }
.dsh-sysmon-foot {
  display: flex; flex-wrap: wrap; gap: 3px 10px;
  margin-top: 8px; padding-top: 8px;
  border-top: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.18));
  color: var(--dsw-alias-label-tertiary, inherit); font-size: 10px;
}
.dsh-sysmon-status { color: var(--dsw-alias-label-tertiary, inherit); font-size: 11px; padding: 10px 0 4px; }
.dsh-sysmon-error { color: var(--dsw-alias-state-error-primary, #dc2626); font-size: 10px; }
.dsh-sysmon-warn { color: var(--dsw-alias-state-warn-primary, #f59e0b); font-size: 10px; }
`

    const EN = {
      'chip.label': 'System status',
      'chip.tooltip': 'CPU, GPU, memory, temperature and network; click for disk and details',
      'chip.cpu': 'CPU',
      'chip.gpu': 'GPU',
      'chip.memory': 'RAM',
      'chip.temperature': 'Temp',
      'chip.network': 'Net',
      'chip.networkValue': '↓{down} ↑{up}',
      'chip.stale': 'stale sample',
      'panel.title': 'System status',
      'panel.close': 'Close',
      'section.cpu': 'CPU',
      'section.gpu': 'GPU',
      'section.temperature': 'Temperature',
      'section.memory': 'Memory',
      'section.disk': 'Disk',
      'section.network': 'Network',
      'cpu.loadDetail': 'Load {values} (1m · 5m · 15m)',
      'cpu.cores': '{count} cores',
      'cpu.performance': 'P cores',
      'cpu.efficiency': 'E cores',
      'gpu.unavailable': 'This system reports no GPU statistics.',
      'gpu.renderer': 'Renderer {value}',
      'gpu.tiler': 'Tiler {value}',
      'gpu.memory': '{value} in use',
      'memory.amount': '{used} / {total} GB',
      'memory.wired': 'Wired',
      'memory.used': 'Used',
      'memory.other': 'Other',
      'memory.definition': 'used = active + wired + compressed',
      'memory.active': 'Active',
      'memory.inactive': 'Inactive',
      'memory.compressed': 'Compressed',
      'memory.free': 'Free',
      'disk.amount': '{used} used · {free} free',
      'disk.capacity': '{total} total',
      'net.sinceBoot': 'Since boot ↓ {down} · ↑ {up}',
      'temperature.battery': 'Battery sensor',
      'temperature.thermal': 'Thermal',
      'temperature.none': 'This machine exposes no readable temperature sensor.',
      'temperature.pLabel': 'P',
      'temperature.eLabel': 'E',
      'temperature.gpuLabel': 'GPU',
      'temperature.chipSource': 'Chip die temperatures read from this machine\'s SMC.',
      'temperature.chipPending': 'Preparing the chip temperature reader…',
      'temperature.chipNoCompiler': 'Chip temperatures need Xcode Command Line Tools; showing the battery sensor.',
      'temperature.chipBuildFailed': 'The chip temperature reader could not be built; showing the battery sensor.',
      'temperature.chipNotPrivileged': 'This system requires administrator rights for chip temperatures; showing the battery sensor.',
      'temperature.chipReadFailed': 'Chip temperature read failed; showing the battery sensor.',
      'footer.uptime': 'Uptime {value}',
      'footer.source': 'Local sample',
      'footer.refresh': 'Refreshes every {seconds}s',
      'thermal.normal': 'normal',
      'thermal.limited': 'limited',
      'thermal.unknown': 'unknown',
      'duration.days': '{days}d {hours}h',
      'duration.hours': '{hours}h {minutes}m',
      'duration.minutes': '{minutes}m',
      'duration.seconds': '{seconds}s',
      'state.loading': 'Taking the first sample…',
      'state.error': 'Sampling is unavailable right now.',
      'state.stale': 'The latest sample failed; the values shown are the last good read.',
    }

    const ZH = {
      'chip.label': '系统状态',
      'chip.tooltip': 'CPU、GPU、内存、温度和网络；点击查看磁盘与详情',
      'chip.cpu': 'CPU',
      'chip.gpu': 'GPU',
      'chip.memory': '内存',
      'chip.temperature': '温度',
      'chip.network': '网络',
      'chip.networkValue': '↓{down} ↑{up}',
      'chip.stale': '数据已过期',
      'panel.title': '系统状态',
      'panel.close': '关闭',
      'section.cpu': 'CPU',
      'section.gpu': 'GPU',
      'section.temperature': '温度',
      'section.memory': '内存',
      'section.disk': '磁盘',
      'section.network': '网络',
      'cpu.loadDetail': '负载 {values}（1/5/15 分钟）',
      'cpu.cores': '{count} 核',
      'cpu.performance': 'P 核',
      'cpu.efficiency': 'E 核',
      'gpu.unavailable': '此系统不提供 GPU 统计。',
      'gpu.renderer': '渲染 {value}',
      'gpu.tiler': '平铺 {value}',
      'gpu.memory': '使用中 {value}',
      'memory.amount': '{used} / {total} GB',
      'memory.wired': '已锁定',
      'memory.used': '已用',
      'memory.other': '其他',
      'memory.definition': '已用 = 活跃 + 已锁定 + 已压缩',
      'memory.active': '活跃',
      'memory.inactive': '非活跃',
      'memory.compressed': '已压缩',
      'memory.free': '空闲',
      'disk.amount': '已用 {used} · 可用 {free}',
      'disk.capacity': '共 {total}',
      'net.sinceBoot': '自启动以来 ↓ {down} · ↑ {up}',
      'temperature.battery': '电池传感器',
      'temperature.thermal': '热量',
      'temperature.none': '此机型没有可读的温度传感器。',
      'temperature.pLabel': 'P 核',
      'temperature.eLabel': 'E 核',
      'temperature.gpuLabel': 'GPU',
      'temperature.chipSource': '芯片温度读取自本机 SMC。',
      'temperature.chipPending': '正在准备芯片温度读取…',
      'temperature.chipNoCompiler': '读取芯片温度需要 Xcode 命令行工具；当前显示电池温度传感器。',
      'temperature.chipBuildFailed': '芯片温度读取器构建失败；当前显示电池温度传感器。',
      'temperature.chipNotPrivileged': '此系统读取芯片温度需要管理员权限；当前显示电池温度传感器。',
      'temperature.chipReadFailed': '芯片温度读取失败；当前显示电池温度传感器。',
      'footer.uptime': '运行时间 {value}',
      'footer.source': '本机采样',
      'footer.refresh': '每 {seconds} 秒刷新',
      'thermal.normal': '正常',
      'thermal.limited': '限速',
      'thermal.unknown': '未知',
      'duration.days': '{days} 天 {hours} 小时',
      'duration.hours': '{hours} 小时 {minutes} 分',
      'duration.minutes': '{minutes} 分',
      'duration.seconds': '{seconds} 秒',
      'state.loading': '正在获取第一次采样…',
      'state.error': '当前无法采样。',
      'state.stale': '最近一次采样失败，以上是上一次成功的数据。',
    }

    /** Numbers only; anything else renders as an em dash. */
    function isNumber(value) {
      return typeof value === 'number' && Number.isFinite(value)
    }

    /** Clamp a value into a percentage width. */
    function clampPercent(value) {
      if (!isNumber(value)) return 0
      return Math.min(100, Math.max(0, value))
    }

    /** Render one percentage, or an em dash. */
    function percentText(value) {
      return isNumber(value) ? `${Math.round(clampPercent(value))}%` : '—'
    }

    /** Size-scaled byte label, for one-off values. */
    function formatBytes(bytes) {
      if (!isNumber(bytes) || bytes < 0) return '—'
      const units = ['B', 'KB', 'MB', 'GB', 'TB']
      let value = bytes
      let unit = 0
      while (value >= 1024 && unit < units.length - 1) {
        value /= 1024
        unit += 1
      }
      const digits = unit === 0 || value >= 100 ? 0 : 1
      return `${value.toFixed(digits)} ${units[unit]}`
    }

    /** Binary gigabyte label, matching how macOS states capacity. */
    function gibText(bytes) {
      return isNumber(bytes) ? (bytes / 1073741824).toFixed(1) : '—'
    }

    /** Byte-per-second label. */
    function formatRate(bytesPerSec) {
      if (!isNumber(bytesPerSec) || bytesPerSec < 0) return '—'
      return `${formatBytes(bytesPerSec)}/s`
    }

    /** Compact temperature label for the chip. */
    function temperatureText(celsius) {
      return isNumber(celsius) ? `${celsius.toFixed(1)}°` : '—'
    }

    /** Short rate label for the compact chip. */
    function compactRate(bytesPerSec) {
      if (!isNumber(bytesPerSec) || bytesPerSec < 0) return '—'
      if (bytesPerSec < 1024) return `${Math.round(bytesPerSec)}B`
      if (bytesPerSec < 1048576) return `${(bytesPerSec / 1024).toFixed(0)}K`
      return `${(bytesPerSec / 1048576).toFixed(1)}M`
    }

    /** Localized run-time span. */
    function durationText(seconds, t) {
      if (!isNumber(seconds) || seconds < 0) return '—'
      const days = Math.floor(seconds / 86400)
      const hours = Math.floor((seconds % 86400) / 3600)
      const minutes = Math.floor((seconds % 3600) / 60)
      if (days > 0) return t('duration.days', { days, hours })
      if (hours > 0) return t('duration.hours', { hours, minutes })
      if (minutes > 0) return t('duration.minutes', { minutes })
      return t('duration.seconds', { seconds: Math.round(seconds) })
    }

    /** Average of a slice of per-core percentages. */
    function average(values) {
      const known = values.filter(isNumber)
      if (known.length === 0) return null
      return known.reduce((total, value) => total + value, 0) / known.length
    }

    /** One horizontal track with a single fill. */
    function Meter({ value, color }) {
      return h('div', {
        className: 'dsh-sysmon-bar',
        role: 'presentation',
      }, h('div', {
        className: 'dsh-sysmon-bar-fill',
        style: { width: `${clampPercent(value)}%`, backgroundColor: color },
      }))
    }

    /** One segmented track, sized by segment shares of the total. */
    function StackedMeter({ segments }) {
      const total = segments.reduce((sum, segment) => sum + (isNumber(segment.value) && segment.value > 0 ? segment.value : 0), 0)
      return h('div', { className: 'dsh-sysmon-bar', role: 'presentation' },
        segments.map((segment) => {
          const share = total > 0 && isNumber(segment.value) ? (Math.max(0, segment.value) / total) * 100 : 0
          return h('div', {
            key: segment.key,
            className: 'dsh-sysmon-bar-segment',
            style: { width: `${share}%`, backgroundColor: segment.color },
          })
        }))
    }

    /** History sparkline for one or two series. */
    function Sparkline({ series, ceiling, label }) {
      const length = series.reduce((longest, entry) => Math.max(longest, entry.values.length), 0)
      if (length < 2) return h('div', { className: 'dsh-sysmon-spark-empty', style: { height: 34 }, 'aria-hidden': true })
      const top = isNumber(ceiling)
        ? Math.max(1, ceiling)
        : Math.max(1, ...series.flatMap((entry) => entry.values.filter(isNumber)))
      const height = 34
      const pointAt = (index, value) => {
        const x = (index / Math.max(1, length - 1)) * 100
        const normalized = isNumber(value) ? Math.max(0, Math.min(1, value / top)) : 0
        return `${x.toFixed(2)},${(height - normalized * (height - 2) - 1).toFixed(2)}`
      }
      return h('svg', {
        className: 'dsh-sysmon-spark',
        viewBox: `0 0 100 ${height}`,
        preserveAspectRatio: 'none',
        role: 'img',
        'aria-label': label,
      }, series.map((entry) => (entry.values.length < 2 ? null : h('polyline', {
        key: entry.key,
        points: entry.values.map((value, index) => pointAt(index, value)).join(' '),
        fill: 'none',
        stroke: entry.color,
        strokeWidth: 1.5,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        vectorEffect: 'non-scaling-stroke',
      }))))
    }

    /** The activity glyph that marks the chip. */
    function Glyph() {
      return h('svg', { className: 'dsh-sysmon-glyph', viewBox: '0 0 16 16', 'aria-hidden': true },
        h('polyline', {
          points: '1,10 4,10 5.5,5 7.5,12 9,8 10.5,8 12,4 15,4',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.4,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }))
    }

    /**
     * Read one snapshot from the Host half's Connection endpoint. This posts the
     * same Connection request envelope the Gateway posts, so the served page and
     * the Desktop shell carrier both route it to the Host half.
     * @param {AbortSignal} signal - Cancellation for this read.
     * @returns {Promise<object>} Snapshot value.
     */
    async function readSnapshot(signal) {
      rpcSequence += 1
      const rpcId = `system-monitor-${Date.now().toString(36)}-${rpcSequence}`
      // A stalled endpoint must not freeze polling: bound each read and let the
      // regular failure path surface it.
      const timeout = AbortSignal.timeout(POLL_MS * 2)
      const bounded = typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, timeout]) : signal
      const response = await fetch(ROUTE, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ type: 'client-request', rpcId, method: ENDPOINT, payload: { method: 'snapshot', payload: {} } }),
        signal: bounded,
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const envelope = await response.json()
      if (envelope === null || typeof envelope !== 'object' || envelope.rpcId !== rpcId) {
        throw new Error('invalid Connection response envelope')
      }
      const result = envelope.result
      if (result === null || typeof result !== 'object') throw new Error('invalid Connection result')
      if (result.ok !== true) {
        throw new Error(result.error !== null && result.error !== undefined && typeof result.error.message === 'string'
          ? result.error.message
          : 'sampling failed')
      }
      const value = result.value
      if (value === null || typeof value !== 'object') throw new Error('malformed sample')
      return value
    }

    /**
     * Poll the Host half for snapshots while mounted.
     * @returns {{ status: string, data: object | null, error: string | null }} Latest sampling state.
     */
    function useSnapshot() {
      const [state, setState] = useState({ status: 'loading', data: null, error: null })
      useEffect(() => {
        let cancelled = false
        let timer = null
        const controller = new AbortController()
        function schedule(delay) {
          if (cancelled) return
          timer = setTimeout(tick, delay)
        }
        async function tick() {
          if (cancelled) return
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
            schedule(HIDDEN_POLL_MS)
            return
          }
          try {
            const value = await readSnapshot(controller.signal)
            if (cancelled) return
            setState({ status: 'ready', data: value, error: null })
          } catch (error) {
            if (cancelled) return
            setState((previous) => ({
              status: previous.data === null ? 'error' : 'stale',
              data: previous.data,
              error: error instanceof Error ? error.message : String(error),
            }))
          }
          schedule(POLL_MS)
        }
        tick()
        return () => {
          cancelled = true
          controller.abort()
          if (timer !== null) clearTimeout(timer)
        }
      }, [])
      return state
    }

    /** Re-render the subtree whenever the active locale or a dictionary changes. */
    function useLocaleRevision(services) {
      const [, bump] = useState(0)
      useEffect(() => services.locale.subscribe(() => { bump((value) => value + 1) }), [services])
    }

    /** One labeled metric inside the compact chip; `variant` names its width tier. */
    function ChipMetric({ label, value, variant, muted }) {
      const classes = variant === undefined || variant === null
        ? 'dsh-sysmon-metric'
        : `dsh-sysmon-metric dsh-sysmon-chip-${variant}`
      return h('span', {
        className: classes,
      }, h('span', { className: 'dsh-sysmon-label' }, label),
      h('span', { className: muted === true ? 'dsh-sysmon-value is-muted' : 'dsh-sysmon-value' }, value))
    }

    /** The CPU section with load, core split and history. */
    function CpuSection({ data, t }) {
      const cpu = data.cpu ?? {}
      const cores = Array.isArray(cpu.cores) ? cpu.cores : []
      const performance = isNumber(cpu.performanceCores) ? cpu.performanceCores : 0
      const efficiency = isNumber(cpu.efficiencyCores) ? cpu.efficiencyCores : 0
      const splitAvailable = performance > 0 && efficiency > 0 && cores.length >= performance + efficiency
      const performanceUsage = splitAvailable ? average(cores.slice(0, performance)) : null
      const efficiencyUsage = splitAvailable ? average(cores.slice(performance, performance + efficiency)) : null
      const load = Array.isArray(data.load) ? data.load.filter(isNumber) : []
      return h('div', { className: 'dsh-sysmon-section' },
        h('div', { className: 'dsh-sysmon-row' },
          h('span', { className: 'dsh-sysmon-name' }, t('section.cpu')),
          h('span', { className: 'dsh-sysmon-number dsh-sysmon-row-end' }, percentText(cpu.usage))),
        h(Meter, { key: 'meter', value: cpu.usage, color: INK.cpu }),
        splitAvailable
          ? h('div', { className: 'dsh-sysmon-two' },
            h('div', { className: 'dsh-sysmon-sub' },
              h('span', null, t('cpu.performance')),
              h('span', { className: 'dsh-sysmon-sub-end' }, percentText(performanceUsage))),
            h(Meter, { key: 'p', value: performanceUsage, color: INK.cpu }),
            h('div', { className: 'dsh-sysmon-sub' },
              h('span', null, t('cpu.efficiency')),
              h('span', { className: 'dsh-sysmon-sub-end' }, percentText(efficiencyUsage))),
            h(Meter, { key: 'e', value: efficiencyUsage, color: INK.gpu }))
          : null,
        h('div', { className: 'dsh-sysmon-sub' },
          h('span', null, t('cpu.loadDetail', {
            values: load.length > 0 ? load.map((value) => value.toFixed(2)).join(' · ') : '—',
          })),
          h('span', { className: 'dsh-sysmon-sub-end' }, t('cpu.cores', { count: isNumber(cpu.coreCount) ? cpu.coreCount : '—' }))),
        h(Sparkline, {
          key: 'spark',
          series: [{ key: 'cpu', color: INK.cpu, values: historyOf(data, 'cpu') }],
          ceiling: 100,
          label: t('section.cpu'),
        }))
    }

    /** The GPU section, or the platform note when no accelerator reports. */
    function GpuSection({ data, t }) {
      const gpu = data.gpu ?? null
      if (gpu === null) {
        return h('div', { className: 'dsh-sysmon-section' },
          h('div', { className: 'dsh-sysmon-row' },
            h('span', { className: 'dsh-sysmon-name' }, t('section.gpu')),
            h('span', { className: 'dsh-sysmon-number dsh-sysmon-row-end' }, '—')),
          h('div', { className: 'dsh-sysmon-note' }, t('gpu.unavailable')))
      }
      const details = []
      if (isNumber(gpu.renderer)) details.push(t('gpu.renderer', { value: percentText(gpu.renderer) }))
      if (isNumber(gpu.tiler)) details.push(t('gpu.tiler', { value: percentText(gpu.tiler) }))
      if (isNumber(gpu.memoryUsedBytes)) details.push(t('gpu.memory', { value: formatBytes(gpu.memoryUsedBytes) }))
      return h('div', { className: 'dsh-sysmon-section' },
        h('div', { className: 'dsh-sysmon-row' },
          h('span', { className: 'dsh-sysmon-name' }, t('section.gpu')),
          h('span', { className: 'dsh-sysmon-number dsh-sysmon-row-end' }, percentText(gpu.usage))),
        h(Meter, { key: 'meter', value: gpu.usage, color: INK.gpu }),
        details.length > 0 ? h('div', { className: 'dsh-sysmon-sub' }, h('span', null, details.join(' · '))) : null,
        h(Sparkline, {
          key: 'spark',
          series: [{ key: 'gpu', color: INK.gpu, values: historyOf(data, 'gpu') }],
          ceiling: 100,
          label: t('section.gpu'),
        }))
    }

    /** Why the chip reader is unavailable, in the user's language. */
    function chipErrorText(chipError, t) {
      if (chipError === null || chipError === undefined) return t('temperature.chipPending')
      switch (chipError) {
        case 'no-compiler':
          return t('temperature.chipNoCompiler')
        case 'not-privileged':
          return t('temperature.chipNotPrivileged')
        case 'no-sensors':
        case 'read-failed':
        case 'no-apple-smc':
          return t('temperature.chipReadFailed')
        default:
          return t('temperature.chipBuildFailed')
      }
    }

    /** Chip die temperatures when readable, otherwise the battery sensor and thermal state. */
    function TemperatureSection({ data, t }) {
      const temperature = data.temperature ?? null
      const chip = temperature !== null ? temperature.chip ?? null : null
      const chipError = temperature !== null && typeof temperature.chipError === 'string'
        ? temperature.chipError
        : null
      const chipMax = chip !== null && isNumber(chip.max) ? chip.max : null
      const battery = temperature !== null && isNumber(temperature.batteryCelsius) ? temperature.batteryCelsius : null
      const thermalKey = typeof data.thermal === 'string' ? data.thermal : 'unknown'
      const thermal = t(`thermal.${thermalKey}`)
      const primary = chipMax ?? battery
      const tone = primary === null ? INK.wired : primary >= 85 ? INK.danger : primary >= 70 ? INK.warn : INK.good
      const clusters = chip === null
        ? []
        : [
          isNumber(chip.cpuP) ? `${t('temperature.pLabel')} ${Math.round(chip.cpuP)}°` : null,
          isNumber(chip.cpuE) ? `${t('temperature.eLabel')} ${Math.round(chip.cpuE)}°` : null,
          isNumber(chip.gpu) ? `${t('temperature.gpuLabel')} ${Math.round(chip.gpu)}°` : null,
        ].filter((entry) => entry !== null)
      return h('div', { className: 'dsh-sysmon-section' },
        h('div', { className: 'dsh-sysmon-row' },
          h('span', { className: 'dsh-sysmon-name' }, t('section.temperature')),
          h('span', { className: 'dsh-sysmon-number dsh-sysmon-row-end' },
            primary === null ? '—' : `${primary.toFixed(1)} °C`)),
        primary === null
          ? null
          : h(Meter, { key: 'meter', value: Math.min(100, (primary / 110) * 100), color: tone }),
        clusters.length > 0
          ? h('div', { key: 'clusters', className: 'dsh-sysmon-sub' }, h('span', null, clusters.join(' · ')))
          : null,
        h('div', { key: 'battery', className: 'dsh-sysmon-sub' },
          h('span', null, battery === null
            ? t('temperature.none')
            : `${t('temperature.battery')} ${battery.toFixed(1)} °C`),
          h('span', { className: 'dsh-sysmon-sub-end' }, `${t('temperature.thermal')} ${thermal}`)),
        h('div', { key: 'note', className: 'dsh-sysmon-note' },
          chip === null ? chipErrorText(chipError, t) : t('temperature.chipSource')))
    }

    /** The memory section with the macOS page breakdown, or a used/free split. */
    function MemorySection({ data, t }) {
      const memory = data.memory ?? null
      if (memory === null) return null
      const total = memory.totalBytes
      const used = memory.usedBytes
      const usedPercent = isNumber(used) && isNumber(total) && total > 0 ? (used / total) * 100 : null
      const breakdown = isNumber(memory.wiredBytes) && isNumber(memory.activeBytes)
        && isNumber(memory.inactiveBytes) && isNumber(memory.compressorBytes)
      const known = breakdown
        ? [
          { key: 'wired', value: memory.wiredBytes, color: INK.wired, label: t('memory.wired') },
          { key: 'active', value: memory.activeBytes, color: INK.active, label: t('memory.active') },
          { key: 'inactive', value: memory.inactiveBytes, color: INK.inactive, label: t('memory.inactive') },
          { key: 'compressed', value: memory.compressorBytes, color: INK.compressed, label: t('memory.compressed') },
          { key: 'free', value: memory.freeBytes, color: INK.free, label: t('memory.free') },
        ]
        : [
          { key: 'used', value: used, color: INK.active, label: t('memory.used') },
          { key: 'free', value: memory.freeBytes, color: INK.free, label: t('memory.free') },
        ]
      // Keep the legend adding up to the physical total instead of silently
      // normalizing the bar: whatever the page counters do not attribute is
      // its own slice.
      const attributed = known.reduce((sum, segment) => sum + (isNumber(segment.value) ? segment.value : 0), 0)
      const residual = isNumber(total) ? total - attributed : 0
      const segments = residual > 0 && total > 0 && residual / total > 0.002
        ? [...known.slice(0, known.length - 1), { key: 'other', value: residual, color: INK.other, label: t('memory.other') }, known[known.length - 1]]
        : known
      return h('div', { className: 'dsh-sysmon-section' },
        h('div', { className: 'dsh-sysmon-row' },
          h('span', { className: 'dsh-sysmon-name' }, t('section.memory')),
          h('span', { className: 'dsh-sysmon-number dsh-sysmon-row-end' }, percentText(usedPercent))),
        h('div', { className: 'dsh-sysmon-sub' },
          h('span', null, t('memory.amount', { used: gibText(used), total: gibText(total) })),
          h('span', { className: 'dsh-sysmon-sub-end' }, t('memory.definition'))),
        h(StackedMeter, { key: 'meter', segments }),
        h('div', { key: 'legend', className: 'dsh-sysmon-legend' },
          segments.flatMap((segment) => [
            h('span', { key: `${segment.key}-dot`, className: 'dsh-sysmon-dot', style: { backgroundColor: segment.color } }),
            h('span', { key: `${segment.key}-label` }, segment.label),
            h('span', { key: `${segment.key}-value`, className: 'dsh-sysmon-legend-value' }, formatBytes(segment.value)),
          ])))
    }

    /** The data volume's capacity. */
    function DiskSection({ data, t }) {
      const disk = data.disk ?? null
      if (disk === null) return null
      const usedPercent = isNumber(disk.usedBytes) && isNumber(disk.totalBytes) && disk.totalBytes > 0
        ? (disk.usedBytes / disk.totalBytes) * 100
        : null
      const color = usedPercent !== null && usedPercent >= 90
        ? INK.danger
        : usedPercent !== null && usedPercent >= 75 ? INK.warn : INK.active
      return h('div', { className: 'dsh-sysmon-section' },
        h('div', { className: 'dsh-sysmon-row' },
          h('span', { className: 'dsh-sysmon-name' }, t('section.disk')),
          h('span', { className: 'dsh-sysmon-number dsh-sysmon-row-end' }, percentText(usedPercent))),
        h(Meter, { key: 'meter', value: usedPercent, color }),
        h('div', { className: 'dsh-sysmon-sub' },
          h('span', null, t('disk.amount', { used: formatBytes(disk.usedBytes), free: formatBytes(disk.freeBytes) })),
          h('span', { className: 'dsh-sysmon-sub-end' }, t('disk.capacity', { total: formatBytes(disk.totalBytes) }))))
    }

    /** Current network rates with a two-line history. */
    function NetworkSection({ data, t }) {
      const net = data.net ?? null
      if (net === null) return null
      return h('div', { className: 'dsh-sysmon-section' },
        h('div', { className: 'dsh-sysmon-row' },
          h('span', { className: 'dsh-sysmon-name' }, t('section.network')),
          h('span', { className: 'dsh-sysmon-number dsh-sysmon-row-end' },
            `↓ ${formatRate(net.rxBytesPerSec)}`)),
        h('div', { className: 'dsh-sysmon-sub' },
          h('span', null, `↑ ${formatRate(net.txBytesPerSec)}`),
          h('span', { className: 'dsh-sysmon-sub-end' }, t('net.sinceBoot', {
            down: formatBytes(net.rxTotalBytes),
            up: formatBytes(net.txTotalBytes),
          }))),
        h(Sparkline, {
          key: 'spark',
          series: [
            { key: 'down', color: INK.down, values: historyOf(data, 'netIn') },
            { key: 'up', color: INK.up, values: historyOf(data, 'netOut') },
          ],
          label: t('section.network'),
        }))
    }

    /** Read one history series off a snapshot. */
    function historyOf(data, key) {
      const history = data.history
      if (history === null || history === undefined) return []
      const series = history[key]
      return Array.isArray(series) ? series : []
    }

    /** Everything the popover shows. */
    function MonitorPanel({ data, state, t, onClose, panelRef, style }) {
      const body = data === null
        ? h('div', { className: 'dsh-sysmon-status' }, state.status === 'error' ? t('state.error') : t('state.loading'))
        : h(React.Fragment, null,
          h(CpuSection, { key: 'cpu', data, t }),
          h(GpuSection, { key: 'gpu', data, t }),
          h(TemperatureSection, { key: 'temperature', data, t }),
          h(MemorySection, { key: 'memory', data, t }),
          h(DiskSection, { key: 'disk', data, t }),
          h(NetworkSection, { key: 'net', data, t }))
      return h('div', {
        className: 'dsh-sysmon-panel',
        role: 'dialog',
        'aria-label': t('panel.title'),
        tabIndex: -1,
        ref: panelRef,
        style,
      },
      h('div', { className: 'dsh-sysmon-head' },
        h('span', { className: 'dsh-sysmon-title' }, t('panel.title')),
        h('span', { className: 'dsh-sysmon-host' }, data !== null && typeof data.hostname === 'string' ? data.hostname : ''),
        h('button', {
          type: 'button',
          className: 'dsh-sysmon-close',
          'aria-label': t('panel.close'),
          title: t('panel.close'),
          onClick: onClose,
        }, '×')),
      body,
      h('div', { className: 'dsh-sysmon-foot' },
        data !== null
          ? h(React.Fragment, null,
            h('span', { key: 'uptime' }, t('footer.uptime', { value: durationText(data.uptimeSeconds, t) })),
            h('span', { key: 'source' }, t('footer.source')),
            h('span', { key: 'refresh' }, t('footer.refresh', { seconds: Math.round(POLL_MS / 1000) })))
          : null,
        state.status !== 'ready'
          ? h('span', {
            key: 'status',
            role: 'status',
            className: 'dsh-sysmon-warn',
            title: state.error === null || state.error === undefined ? undefined : state.error,
          }, data === null ? t('state.error') : t('state.stale'))
          : null))
    }

    /** The header chip plus its detail popover. */
    function SystemMonitorChip({ services }) {
      useLocaleRevision(services)
      const t = services.t
      const state = useSnapshot()
      const [open, setOpen] = useState(false)
      const [position, setPosition] = useState(null)
      const triggerRef = useRef(null)
      const panelRef = useRef(null)
      const focusedForOpen = useRef(false)

      const data = state.data
      const cpu = data !== null && data.cpu !== null && data.cpu !== undefined ? data.cpu : null
      const gpu = data !== null ? data.gpu ?? null : null
      const memory = data !== null ? data.memory ?? null : null
      const net = data !== null ? data.net ?? null : null
      const temperature = data !== null ? data.temperature ?? null : null
      const battery = temperature !== null && isNumber(temperature.batteryCelsius)
        ? temperature.batteryCelsius
        : null
      const chipMax = temperature !== null && temperature.chip !== null && temperature.chip !== undefined
        && isNumber(temperature.chip.max)
        ? temperature.chip.max
        : null
      const temperatureValue = chipMax ?? battery
      const memoryPercent = memory !== null && isNumber(memory.totalBytes) && isNumber(memory.usedBytes) && memory.totalBytes > 0
        ? (memory.usedBytes / memory.totalBytes) * 100
        : null
      const netText = net !== null
        ? t('chip.networkValue', { down: compactRate(net.rxBytesPerSec), up: compactRate(net.txBytesPerSec) })
        : '—'

      /** Place the panel under the chip, flipping above when the viewport is short. */
      const measure = useCallback(() => {
        const element = triggerRef.current
        if (element === null || typeof window === 'undefined') return null
        const rect = element.getBoundingClientRect()
        const width = Math.min(PANEL_WIDTH, window.innerWidth - VIEWPORT_MARGIN * 2)
        const left = Math.max(
          VIEWPORT_MARGIN,
          Math.min(rect.right - width, window.innerWidth - width - VIEWPORT_MARGIN),
        )
        const below = window.innerHeight - rect.bottom - VIEWPORT_MARGIN - 8
        const above = rect.top - VIEWPORT_MARGIN - 8
        if (below >= 300 || below >= above) {
          return {
            left,
            width,
            top: rect.bottom + 8,
            maxHeight: Math.max(140, Math.min(PANEL_MAX_HEIGHT, below)),
          }
        }
        return {
          left,
          width,
          bottom: window.innerHeight - rect.top + 8,
          maxHeight: Math.max(140, Math.min(PANEL_MAX_HEIGHT, above)),
        }
      }, [])

      useEffect(() => {
        if (!open) {
          setPosition(null)
          return undefined
        }
        const update = () => {
          const next = measure()
          setPosition((previous) => {
            if (previous === null || next === null) return next
            if (previous.left === next.left && previous.top === next.top
              && previous.bottom === next.bottom && previous.width === next.width
              && previous.maxHeight === next.maxHeight) return previous
            return next
          })
        }
        update()
        window.addEventListener('resize', update)
        window.addEventListener('scroll', update, true)
        return () => {
          window.removeEventListener('resize', update)
          window.removeEventListener('scroll', update, true)
        }
      }, [open, measure])

      useEffect(() => {
        if (!open) return undefined
        const onPointerDown = (event) => {
          const target = event.target
          if (panelRef.current !== null && panelRef.current.contains(target)) return
          if (triggerRef.current !== null && triggerRef.current.contains(target)) return
          setOpen(false)
        }
        const onKeyDown = (event) => {
          if (event.key !== 'Escape') return
          event.preventDefault()
          setOpen(false)
          if (triggerRef.current !== null) triggerRef.current.focus()
        }
        document.addEventListener('pointerdown', onPointerDown, true)
        document.addEventListener('keydown', onKeyDown, true)
        return () => {
          document.removeEventListener('pointerdown', onPointerDown, true)
          document.removeEventListener('keydown', onKeyDown, true)
        }
      }, [open])

      useEffect(() => {
        if (!open) {
          focusedForOpen.current = false
          return
        }
        if (!focusedForOpen.current && position !== null && panelRef.current !== null) {
          panelRef.current.focus()
          focusedForOpen.current = true
        }
      }, [open, position])

      const chipSummary = [
        `${t('chip.cpu')} ${percentText(cpu === null ? null : cpu.usage)}`,
        `${t('chip.gpu')} ${percentText(gpu === null ? null : gpu.usage)}`,
        `${t('chip.memory')} ${percentText(memoryPercent)}`,
        `${t('chip.temperature')} ${temperatureText(temperatureValue)}`,
        `${t('chip.network')} ${netText}`,
      ].join(', ')

      const chip = h('div', { className: 'dsh-sysmon-anchor' },
        h('button', {
          ref: triggerRef,
          type: 'button',
          className: state.status === 'ready' ? 'dsh-sysmon-chip' : 'dsh-sysmon-chip is-stale',
          'aria-haspopup': 'dialog',
          'aria-expanded': open,
          'aria-label': state.status === 'ready'
            ? `${t('chip.label')}: ${chipSummary}`
            : `${t('chip.label')}: ${chipSummary} — ${t('chip.stale')}`,
          title: t('chip.tooltip'),
          onClick: () => { setOpen((current) => !current) },
        },
        h(Glyph, { key: 'glyph' }),
        h(ChipMetric, {
          key: 'cpu', label: t('chip.cpu'), value: percentText(cpu === null ? null : cpu.usage), muted: cpu === null,
        }),
        h('span', { key: 'sep-1', className: 'dsh-sysmon-sep', 'aria-hidden': true }),
        h(ChipMetric, {
          key: 'gpu',
          label: t('chip.gpu'),
          value: percentText(gpu === null ? null : gpu.usage),
          muted: gpu === null,
          variant: 'gpu',
        }),
        h('span', { key: 'sep-2', className: 'dsh-sysmon-sep dsh-sysmon-chip-gpu-sep', 'aria-hidden': true }),
        h(ChipMetric, {
          key: 'memory', label: t('chip.memory'), value: percentText(memoryPercent), muted: memoryPercent === null,
        }),
        h('span', { key: 'sep-3', className: 'dsh-sysmon-sep dsh-sysmon-chip-gpu-sep', 'aria-hidden': true }),
        h(ChipMetric, {
          key: 'temperature',
          label: t('chip.temperature'),
          value: temperatureText(temperatureValue),
          muted: temperatureValue === null,
          variant: 'gpu',
        }),
        h('span', { key: 'sep-4', className: 'dsh-sysmon-sep dsh-sysmon-chip-extra-sep', 'aria-hidden': true }),
        h(ChipMetric, {
          key: 'net',
          label: t('chip.network'),
          value: netText,
          muted: net === null,
          variant: 'extra',
        })))

      const panel = open && position !== null
        ? h(MonitorPanel, {
          key: 'panel',
          data,
          state,
          t,
          panelRef,
          style: {
            position: 'fixed',
            left: `${position.left}px`,
            top: position.top !== undefined ? `${position.top}px` : undefined,
            bottom: position.bottom !== undefined ? `${position.bottom}px` : undefined,
            width: `${position.width}px`,
            maxHeight: `${position.maxHeight}px`,
            zIndex: 1100,
          },
          onClose: () => {
            setOpen(false)
            if (triggerRef.current !== null) triggerRef.current.focus()
          },
        })
        : null

      const portal = panel !== null && createPortal !== null ? createPortal(panel, document.body) : panel
      return h(React.Fragment, null,
        h('style', { key: 'style' }, CSS),
        chip,
        portal)
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const services = {
          t: ctx.locale.bind(NS),
          locale: ctx.locale,
        }
        ctx.effect(
          () => ctx.locale.register(NS, { en: EN, zh: ZH }),
          'system-monitor: client locale',
        )
        ctx.effect(
          () => ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
            name: 'conversation.session.header.utilities',
            id: 'system-monitor',
            order: 20,
            label: () => services.t('chip.label'),
          }, (props) => h(SystemMonitorChip, { ...props, services }))),
          'system-monitor: header chip',
        )
      },
    }
  },
})
