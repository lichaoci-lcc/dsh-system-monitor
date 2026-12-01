/**
 * Host half of the DSH system monitor.
 *
 * Samples CPU, GPU, memory, disk and network on the machine that runs this
 * Harness, then serves the latest sample over one owner-only endpoint on the
 * carrier-neutral Connection `/api` channel that both the served Web app and
 * the Desktop shell can reach. Everything stays on this machine: no sample
 * leaves the process, and the Client only receives numbers.
 */

import { execFile } from 'node:child_process'
import { statfsSync } from 'node:fs'
import {
  availableParallelism,
  cpus,
  freemem,
  hostname,
  loadavg,
  platform,
  totalmem,
  uptime,
} from 'node:os'
import { createChipTemperature } from './chip-temperature.js'

/** Endpoint below the Connection `/api` channel that the Client half calls. */
const ENDPOINT = 'system-monitor/snapshot'
/** Absolute exact route the Connection Fetch registry mounts for the endpoint. */
const ROUTE_PATH = `/api/${ENDPOINT}`
/** Snapshot history kept for the Client's sparklines (about one minute). */
const HISTORY_LIMIT = 30
/** Concurrent callers share one sample taken within this window. */
const CACHE_TTL_MS = 900
/** Bound on each platform probe. */
const COMMAND_TIMEOUT_MS = 1500
/** Bound on probe stdout. */
const MAX_BUFFER_BYTES = 4 * 1024 * 1024
/** Baseline window used for the very first CPU sample. */
const FIRST_SAMPLE_WINDOW_MS = 120
/** Sampling cadence the Client polls at; reported in the panel footer. */
const REPORTED_INTERVAL_MS = 2000
/** Battery temperature changes slowly, so it is read less often than the rest. */
const BATTERY_TTL_MS = 10_000
/** Volumes whose statistics describe real user storage rather than a sealed system volume. */
const DATA_VOLUMES = ['/System/Volumes/Data', '/']
/** Interfaces excluded from the total: loopback and tunnels that would double-count. */
const IGNORED_INTERFACE = /^(lo|utun|gip|gif|stf|bridge|ap\d|anpi|p2p|ipsec|vmenet|awdl|llw)/

/**
 * Run one probe, resolving to its stdout or to an empty string on failure.
 * @param {string} command - Absolute executable path.
 * @param {string[]} args - Arguments.
 * @returns {Promise<string>} Probe output, empty when unavailable.
 */
function probe(command, args) {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: COMMAND_TIMEOUT_MS, maxBuffer: MAX_BUFFER_BYTES }, (error, stdout) => {
      resolve(error == null ? String(stdout) : String(stdout ?? ''))
    })
  })
}

/**
 * Parse one `vm_stat` report.
 * @param {string} text - `vm_stat` output.
 * @returns {{ pageSize: number, pages: Record<string, number> }} Page size and counted pages.
 */
function parseVmStat(text) {
  const pageMatch = /page size of (\d+) bytes/.exec(text)
  const pages = {}
  for (const line of text.split('\n')) {
    const match = /^([A-Za-z][^:]*):\s+(\d+)\.?\s*$/.exec(line)
    if (match !== null) pages[match[1].trim()] = Number(match[2])
  }
  return { pageSize: pageMatch === null ? 4096 : Number(pageMatch[1]), pages }
}

/**
 * Normalize a cumulative CPU-time list into busy percentages against a baseline.
 * @param {{ user: number, nice: number, sys: number, idle: number, irq: number }[]} current - Current `os.cpus()` times.
 * @param {{ user: number, nice: number, sys: number, idle: number, irq: number }[] | null} previous - Baseline times.
 * @returns {{ usage: number | null, cores: number[] }} Whole-machine and per-core busy percentages.
 */
function cpuUsage(current, previous) {
  if (previous === null || previous.length !== current.length) return { usage: null, cores: [] }
  const cores = []
  let busy = 0
  let total = 0
  for (let index = 0; index < current.length; index += 1) {
    const now = current[index].times
    const before = previous[index].times
    const idleDelta = now.idle - before.idle
    const allDelta = (now.user - before.user) + (now.nice - before.nice) + (now.sys - before.sys)
      + (now.irq - before.irq) + (now.idle - before.idle)
    if (allDelta <= 0) {
      cores.push(0)
      continue
    }
    cores.push(Math.min(100, Math.max(0, Math.round(((allDelta - idleDelta) / allDelta) * 100))))
    busy += allDelta - idleDelta
    total += allDelta
  }
  return { usage: total > 0 ? Math.min(100, Math.max(0, Math.round((busy / total) * 100))) : null, cores }
}

/**
 * Sum interface byte counters from `netstat -ibn` link rows.
 * @param {string} text - `netstat` output.
 * @returns {{ rx: number, tx: number }} Cumulative received and sent bytes.
 */
function parseNetstat(text) {
  let rx = 0
  let tx = 0
  for (const line of text.split('\n')) {
    const columns = line.trim().split(/\s+/)
    if (columns.length < 10 || !columns[2].startsWith('<Link')) continue
    if (IGNORED_INTERFACE.test(columns[0])) continue
    const counters = columns.slice(-7).map(Number)
    if (counters.length !== 7 || !counters.every(Number.isFinite)) continue
    rx += counters[2]
    tx += counters[5]
  }
  return { rx, tx }
}

/**
 * Read GPU utilization from the accelerator's performance statistics.
 * @param {string} text - `ioreg` output.
 * @returns {{ usage: number, renderer: number | null, tiler: number | null, memoryUsedBytes: number | null } | null} Utilization and unified memory in use, or null without an accelerator.
 */
function parseGpu(text) {
  const usage = /"Device Utilization %"=(\d+)/.exec(text)
  if (usage === null) return null
  const renderer = /"Renderer Utilization %"=(\d+)/.exec(text)
  const tiler = /"Tiler Utilization %"=(\d+)/.exec(text)
  const memory = /"In use system memory"=(\d+)/.exec(text)
  return {
    usage: Number(usage[1]),
    renderer: renderer === null ? null : Number(renderer[1]),
    tiler: tiler === null ? null : Number(tiler[1]),
    memoryUsedBytes: memory === null ? null : Number(memory[1]),
  }
}

/**
 * Read one volume's capacity.
 * @param {string} path - Mount path to measure.
 * @returns {{ path: string, totalBytes: number, usedBytes: number, freeBytes: number }} Capacity facts.
 */
function readDisk(path) {
  const stats = statfsSync(path)
  const blockSize = Number(stats.bsize)
  const total = Number(stats.blocks) * blockSize
  const free = Number(stats.bavail) * blockSize
  return {
    path,
    totalBytes: Math.max(0, total),
    usedBytes: Math.max(0, total - free),
    freeBytes: Math.max(0, free),
  }
}

/**
 * Measure the first mounted data volume that reports capacity.
 * @returns {{ path: string, totalBytes: number, usedBytes: number, freeBytes: number } | null} Volume capacity, or null when none is readable.
 */
function measureDisk() {
  for (const path of DATA_VOLUMES) {
    try {
      const disk = readDisk(path)
      if (disk.totalBytes > 0) return disk
    } catch {
      // Try the next candidate volume.
    }
  }
  return null
}

/**
 * Read a coarse thermal state from `pmset -g therm`.
 * @param {string} text - `pmset` output.
 * @returns {'normal' | 'limited' | 'unknown'} Whether the system reports clock limiting.
 */
function parseThermal(text) {
  if (text.trim() === '') return 'unknown'
  const limit = /CPU_Speed_Limit\s*=\s*(\d+)/.exec(text)
  if (limit !== null) return Number(limit[1]) >= 100 ? 'normal' : 'limited'
  // Without a speed limit, pmset only states that no warning has been recorded.
  if (/No thermal warning level has been recorded/i.test(text)) return 'normal'
  return 'unknown'
}

/**
 * Read the battery's own temperature sensor.
 * @param {string} text - `ioreg -c AppleSmartBattery` output.
 * @returns {number | null} Battery temperature in Celsius, or null without one.
 */
function parseBatteryTemperature(text) {
  if (!/"BatteryInstalled"\s*=\s*Yes/.test(text)) return null
  const raw = /"Temperature"\s*=\s*(\d+)/.exec(text)
  if (raw === null) return null
  const celsius = Number(raw[1]) / 100
  return celsius >= 0 && celsius <= 120 ? Math.round(celsius * 10) / 10 : null
}

/**
 * Round a possibly missing number for the wire.
 * @param {number | null | undefined} value - Raw value.
 * @param {number} digits - Decimal places.
 * @returns {number | null} Rounded value or null.
 */
function roundOrNull(value, digits = 0) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  const scale = 10 ** digits
  return Math.round(value * scale) / scale
}

/**
 * Create the sampler that backs the snapshot endpoint.
 * @returns {{ snapshot: () => Promise<object>, dispose: () => void }} Sampling facade.
 */
function createMonitor(chipTemperature) {
  const intervalMs = REPORTED_INTERVAL_MS
  const history = { cpu: [], gpu: [], netIn: [], netOut: [] }
  let previousCpu = cpus()
  let previousNet = null
  let previousNetAt = 0
  let cached = null
  let cachedAt = 0
  let inflight = null
  let disposed = false
  let perfLevels = undefined
  let batteryCelsius = null
  let batteryAt = 0

  /**
   * Read the performance/efficiency core split once; Apple Silicon reports it
   * through `hw.perflevel*`, and other machines simply have no split.
   * @returns {Promise<{ performance: number, efficiency: number } | null>} Core counts, or null.
   */
  async function readPerfLevels() {
    if (perfLevels !== undefined) return perfLevels
    if (platform() !== 'darwin') {
      perfLevels = null
      return perfLevels
    }
    const text = await probe('/usr/sbin/sysctl', ['-n', 'hw.perflevel0.logicalcpu', 'hw.perflevel1.logicalcpu'])
    const counts = text.trim().split(/\s+/).map(Number)
    perfLevels = counts.length === 2 && counts.every(Number.isFinite) && counts[0] > 0 && counts[1] > 0
      ? { performance: counts[0], efficiency: counts[1] }
      : null
    return perfLevels
  }

  /**
   * Append one point to a bounded history series.
   * @param {number[]} series - Target series.
   * @param {number | null} value - New point, ignored when null.
   * @returns {void}
   */
  const push = (series, value) => {
    if (value === null) return
    series.push(value)
    if (series.length > HISTORY_LIMIT) series.splice(0, series.length - HISTORY_LIMIT)
  }

  /**
   * Run every probe once and fold the results into one snapshot.
   * @returns {Promise<object>} Snapshot value sent to the Client.
   */
  async function collect() {
    const sampledAt = Date.now()
    const isDarwin = platform() === 'darwin'
    const batteryFresh = isDarwin && Date.now() - batteryAt > BATTERY_TTL_MS
    const [vmStatText, netstatText, ioregText, thermalText, batteryText] = await Promise.all([
      isDarwin ? probe('/usr/bin/vm_stat', []) : Promise.resolve(''),
      isDarwin ? probe('/usr/sbin/netstat', ['-ibn']) : Promise.resolve(''),
      isDarwin ? probe('/usr/sbin/ioreg', ['-r', '-d', '1', '-w', '0', '-c', 'IOAccelerator']) : Promise.resolve(''),
      isDarwin ? probe('/usr/bin/pmset', ['-g', 'therm']) : Promise.resolve(''),
      batteryFresh ? probe('/usr/sbin/ioreg', ['-r', '-c', 'AppleSmartBattery', '-d', '1', '-w', '0']) : Promise.resolve(''),
    ])
    if (batteryFresh) {
      batteryCelsius = parseBatteryTemperature(batteryText)
      batteryAt = Date.now()
    }
    if (disposed) return null

    const currentCpu = cpus()
    const cpu = cpuUsage(currentCpu, previousCpu)
    previousCpu = currentCpu
    if (cpu.usage === null) {
      // First sample carries no baseline; measure over a short window instead.
      await new Promise((resolve) => setTimeout(resolve, FIRST_SAMPLE_WINDOW_MS))
      const afterCpu = cpus()
      const first = cpuUsage(afterCpu, currentCpu)
      previousCpu = afterCpu
      cpu.usage = first.usage
      cpu.cores = first.cores
    }

    const memoryTotal = totalmem()
    let memory = null
    if (vmStatText !== '') {
      const { pageSize, pages } = parseVmStat(vmStatText)
      const freePages = (pages['Pages free'] ?? 0) + (pages['Pages speculative'] ?? 0)
      const inactivePages = pages['Pages inactive'] ?? 0
      const wiredPages = pages['Pages wired down'] ?? 0
      const activePages = pages['Pages active'] ?? 0
      const compressorPages = pages['Pages occupied by compressor'] ?? 0
      const wiredBytes = wiredPages * pageSize
      const activeBytes = activePages * pageSize
      const compressorBytes = compressorPages * pageSize
      memory = {
        totalBytes: memoryTotal,
        // "Used" follows Activity Monitor: active, wired and compressed, leaving
        // inactive file cache out of it.
        usedBytes: activeBytes + wiredBytes + compressorBytes,
        freeBytes: freePages * pageSize,
        wiredBytes,
        activeBytes,
        compressorBytes,
        inactiveBytes: inactivePages * pageSize,
        // Physical memory the page counters do not attribute to any category.
        otherBytes: Math.max(0, memoryTotal - (activeBytes + wiredBytes + compressorBytes
          + inactivePages * pageSize + freePages * pageSize)),
      }
    } else {
      // Generic platforms: only a used/free split is portable.
      const freeBytes = Math.max(0, freemem())
      memory = {
        totalBytes: memoryTotal,
        usedBytes: Math.max(0, memoryTotal - freeBytes),
        freeBytes,
        wiredBytes: null,
        activeBytes: null,
        compressorBytes: null,
        inactiveBytes: null,
      }
    }

    // Only macOS reports interface byte counters here; elsewhere the section stays empty.
    const netTotals = isDarwin ? parseNetstat(netstatText) : null
    let net = null
    if (netTotals !== null) {
      if (previousNet !== null && netTotals.rx >= previousNet.rx && netTotals.tx >= previousNet.tx) {
        const seconds = Math.max(0.2, (sampledAt - previousNetAt) / 1000)
        net = {
          rxBytesPerSec: Math.max(0, Math.round((netTotals.rx - previousNet.rx) / seconds)),
          txBytesPerSec: Math.max(0, Math.round((netTotals.tx - previousNet.tx) / seconds)),
          rxTotalBytes: netTotals.rx,
          txTotalBytes: netTotals.tx,
        }
      } else if (previousNet !== null) {
        net = { rxBytesPerSec: 0, txBytesPerSec: 0, rxTotalBytes: netTotals.rx, txTotalBytes: netTotals.tx }
      }
      previousNet = netTotals
      previousNetAt = sampledAt
    }

    const gpu = parseGpu(ioregText)
    const disk = measureDisk()
    const loads = loadavg()
    const perfLevels = await readPerfLevels()
    const chip = await chipTemperature.read()

    push(history.cpu, cpu.usage)
    push(history.gpu, gpu === null ? null : gpu.usage)
    push(history.netIn, net === null ? null : Math.round(net.rxBytesPerSec))
    push(history.netOut, net === null ? null : Math.round(net.txBytesPerSec))

    const snapshot = {
      sampledAt,
      intervalMs,
      platform: platform(),
      hostname: hostname(),
      uptimeSeconds: Math.round(uptime()),
      load: [roundOrNull(loads[0], 2), roundOrNull(loads[1], 2), roundOrNull(loads[2], 2)],
      thermal: parseThermal(thermalText),
      temperature: {
        batteryCelsius,
        // Die temperatures come from a locally built Apple SMC reader; `chipError`
        // explains why they are missing when the build or the kernel refuses.
        chip: chip.temperatures,
        chipError: chip.error,
      },
      cpu: {
        usage: cpu.usage,
        cores: cpu.cores,
        coreCount: currentCpu.length,
        logicalCount: availableParallelism(),
        model: currentCpu.length > 0 ? currentCpu[0].model : null,
        performanceCores: perfLevels === null ? null : perfLevels.performance,
        efficiencyCores: perfLevels === null ? null : perfLevels.efficiency,
      },
      gpu,
      memory,
      disk,
      net,
      history: {
        cpu: history.cpu.slice(),
        gpu: history.gpu.slice(),
        netIn: history.netIn.slice(),
        netOut: history.netOut.slice(),
      },
    }

    return snapshot
  }

  /**
   * Cached snapshot for the Client, coalescing concurrent callers.
   * @returns {Promise<object | null>} Latest snapshot, or null after disposal.
   */
  async function snapshot() {
    if (disposed) return null
    const now = Date.now()
    if (cached !== null && now - cachedAt < CACHE_TTL_MS) return cached
    if (inflight === null) {
      inflight = collect()
        .catch((error) => {
          console.error('[system-monitor] sampling failed:', error)
          return null
        })
        .then((value) => {
          inflight = null
          if (value !== null && !disposed) {
            cached = value
            cachedAt = Date.now()
          }
          return value
        })
    }
    return inflight
  }

  return {
    snapshot,
    dispose() {
      disposed = true
      cached = null
      inflight = null
    },
  }
}

/**
 * Write one Connection RPC result envelope.
 * @param {string} rpcId - Correlation id echoed from the request.
 * @param {object} result - `{ ok: true, value }` or `{ ok: false, error }`.
 * @returns {Response} JSON response carrying the envelope.
 */
function rpcResponse(rpcId, result) {
  return Response.json(
    { type: 'server-response', rpcId, result },
    { headers: { 'cache-control': 'no-store' } },
  )
}

/**
 * Build one Connection RPC failure result.
 * @param {string} code - Stable failure code.
 * @param {string} message - Human-readable reason.
 * @returns {{ ok: false, error: { code: string, message: string, details: object } }} Failure result.
 */
function rpcFailure(code, message) {
  return { ok: false, error: { code, message, details: {} } }
}

/** Stable plugin name for diagnostics. */
export const name = 'system-monitor'

/** The carrier-neutral Connection RPC and Fetch registries. */
export const inject = ['connection']

/**
 * Register the sampler's owner-only endpoint with the running Harness.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host plugin context.
 * @param {Record<string, unknown>} config - Plugin row config.
 * @returns {void}
 */
export function apply(ctx) {
  const chipTemperature = createChipTemperature()
  const monitor = createMonitor(chipTemperature)
  ctx.effect(() => () => {
    monitor.dispose()
    chipTemperature.dispose()
  }, 'system-monitor: sampler lifetime')

  ctx.effect(() => {
    try {
      return ctx.connection.fetch.register({
        path: ROUTE_PATH,
        methods: ['POST'],
        requestBody: 'buffered',
        async fetch(request) {
          // Connection has already applied browser authentication and the Host
          // and Origin trust fence; exact routes reject non-owner Peers.
          if (request.method !== 'POST') return new Response('method not allowed', { status: 405 })
          const mediaType = request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
          if (mediaType !== 'application/json') return new Response('content type must be application/json', { status: 415 })
          let message
          try {
            message = await request.json()
          } catch {
            return rpcResponse('invalid-request', rpcFailure('system-monitor/bad-request', 'the request body is not JSON'))
          }
          const rpcId = typeof message?.rpcId === 'string' ? message.rpcId : 'invalid-request'
          if (message?.type !== 'client-request' || message?.method !== ENDPOINT || typeof message?.rpcId !== 'string') {
            return rpcResponse(rpcId, rpcFailure('system-monitor/bad-request', 'malformed Connection request envelope'))
          }
          try {
            const value = await monitor.snapshot()
            if (value === null) {
              return rpcResponse(rpcId, rpcFailure('system-monitor/unavailable', 'the sampler is not running'))
            }
            return rpcResponse(rpcId, { ok: true, value })
          } catch (error) {
            console.error('[system-monitor] snapshot failed:', error)
            return rpcResponse(rpcId, rpcFailure('system-monitor/sample-failed', 'sampling failed on this machine'))
          }
        },
      })
    } catch (error) {
      // A stale registration from an earlier generation can still own this path
      // until the Harness restarts. Keep the UI alive so the chip explains the
      // failure instead of silently disappearing.
      console.warn('[system-monitor] snapshot endpoint is unavailable:', error)
      return () => {}
    }
  }, 'system-monitor: snapshot endpoint')
}
