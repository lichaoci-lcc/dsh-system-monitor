/**
 * Apple SMC chip-temperature reader for the system monitor.
 *
 * Compiles the bundled `smc-helper.c` once with the local toolchain, caches the
 * binary under the Harness home, then reads CPU cluster and GPU die
 * temperatures through it. The AppleSMC user client is readable without root on
 * current Apple Silicon Macs; when a system refuses that access the reader
 * reports a stable reason instead of failing the whole snapshot.
 */

import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Compile timeout; the helper is a few hundred lines of C. */
const BUILD_TIMEOUT_MS = 45_000
/** Read timeout; one SMC enumeration plus ~70 key reads. */
const READ_TIMEOUT_MS = 3_000
/** Chip temperatures are read at most this often. */
const CHIP_TTL_MS = 4_000

/**
 * Run one command and resolve to `{ code, stdout, stderr }`, never rejecting.
 * @param {string} command - Executable path.
 * @param {string[]} args - Arguments.
 * @param {number} timeout - Bound in milliseconds.
 * @returns {Promise<{ code: number, stdout: string, stderr: string }>} Outcome.
 */
function run(command, args, timeout) {
  return new Promise((resolve) => {
    execFile(command, args, { timeout, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      const code = error === null || error === undefined ? 0 : (typeof error.code === 'number' ? error.code : 1)
      resolve({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') })
    })
  })
}

/**
 * Create the compile-on-first-use chip temperature reader.
 * @returns {{ read: () => Promise<{ temperatures: object | null, error: string | null }>, dispose: () => void }} Reader.
 */
export function createChipTemperature() {
  const home = process.env.DSH_HOME !== undefined && process.env.DSH_HOME !== ''
    ? process.env.DSH_HOME
    : join(homedir(), '.dsh')
  const cacheDir = join(home, 'cache', 'dsh-system-monitor')
  const binaryPath = join(cacheDir, 'smc-temp')
  let sourcePath = null
  try {
    sourcePath = fileURLToPath(new URL('./smc-helper.c', import.meta.url))
  } catch {
    sourcePath = null
  }
  let build = null
  let buildError = null
  let cached = null
  let cachedAt = 0
  let inflight = null
  let disposed = false

  /**
   * Locate a C compiler; Command Line Tools provide `clang`.
   * @returns {Promise<string | null>} Compiler path, or null without one.
   */
  async function findCompiler() {
    for (const candidate of ['/usr/bin/clang', '/usr/local/bin/clang', '/opt/homebrew/bin/clang']) {
      if (existsSync(candidate)) return candidate
    }
    const found = await run('/usr/bin/xcrun', ['--find', 'clang'], 5_000)
    if (found.code === 0 && found.stdout.trim() !== '') return found.stdout.trim()
    return null
  }

  /**
   * Compile the bundled helper into the cache directory, at most once per process.
   * @returns {Promise<string | null>} Binary path, or null with `buildError` set.
   */
  function compile() {
    if (build !== null) return build
    if (buildError !== null) return Promise.resolve(null)
    build = (async () => {
      if (sourcePath === null || !existsSync(sourcePath)) {
        buildError = 'no-source'
        return null
      }
      const compiler = await findCompiler()
      if (compiler === null) {
        buildError = 'no-compiler'
        return null
      }
      try {
        mkdirSync(cacheDir, { recursive: true })
      } catch {
        buildError = 'cache-unwritable'
        return null
      }
      const temporary = `${binaryPath}.${process.pid}.tmp`
      const result = await run(compiler, [
        '-O2',
        '-o', temporary,
        sourcePath,
        '-framework', 'IOKit',
        '-framework', 'CoreFoundation',
      ], BUILD_TIMEOUT_MS)
      if (result.code !== 0) {
        buildError = 'compile-failed'
        console.error('[system-monitor] SMC helper build failed:', result.stderr.slice(0, 600))
        return null
      }
      try {
        renameSync(temporary, binaryPath)
      } catch {
        buildError = 'cache-unwritable'
        return null
      }
      return binaryPath
    })().finally(() => { build = null })
    return build
  }

  /**
   * Reuse a binary that is newer than the bundled source; otherwise rebuild.
   * @returns {Promise<string | null>} Binary path, or null with `buildError` set.
   */
  async function ensureBinary() {
    if (existsSync(binaryPath)) {
      try {
        const upToDate = sourcePath === null
          || statSync(binaryPath).mtimeMs >= statSync(sourcePath).mtimeMs
        if (upToDate) return binaryPath
      } catch {
        // Fall through to a rebuild.
      }
    }
    return await compile()
  }

  /**
   * Run the helper once and parse its JSON line.
   * @returns {Promise<{ temperatures: object | null, error: string | null }>} Sensor values or a reason.
   */
  async function sample() {
    const binary = await ensureBinary()
    if (binary === null) return { temperatures: null, error: buildError ?? 'unavailable' }
    const result = await run(binary, [join(cacheDir, 'smc-keys.txt')], READ_TIMEOUT_MS)
    if (result.code === 2 || result.stdout.includes('not-privileged')) {
      return { temperatures: null, error: 'not-privileged' }
    }
    if (result.code !== 0) return { temperatures: null, error: 'read-failed' }
    let payload = null
    try {
      payload = JSON.parse(result.stdout.trim())
    } catch {
      return { temperatures: null, error: 'read-failed' }
    }
    if (payload === null || typeof payload !== 'object' || payload.error !== undefined) {
      return { temperatures: null, error: typeof payload?.error === 'string' ? payload.error : 'read-failed' }
    }
    const numbers = ['cpuP', 'cpuE', 'gpu', 'cpu', 'battery']
    /** @type {Record<string, number | null>} */
    const values = {}
    for (const key of numbers) {
      const value = payload[key]
      values[key] = typeof value === 'number' && Number.isFinite(value) ? Math.round(value * 10) / 10 : null
    }
    const present = [values.cpuP, values.cpuE, values.cpu, values.gpu].filter((value) => value !== null)
    if (present.length === 0) return { temperatures: null, error: 'no-sensors' }
    return {
      temperatures: {
        cpuP: values.cpuP,
        cpuE: values.cpuE,
        gpu: values.gpu,
        cpu: values.cpu,
        battery: values.battery,
        max: Math.max(...present),
        sensors: typeof payload.sensors === 'number' ? payload.sensors : present.length,
      },
      error: null,
    }
  }

  /**
   * Cached chip temperature reading shared by concurrent callers.
   * @returns {Promise<{ temperatures: object | null, error: string | null }>} Reading.
   */
  async function read() {
    if (disposed) return { temperatures: null, error: 'unavailable' }
    const now = Date.now()
    if (cached !== null && now - cachedAt < CHIP_TTL_MS) return cached
    if (inflight === null) {
      inflight = sample()
        .catch((error) => {
          console.error('[system-monitor] chip temperature read failed:', error)
          return { temperatures: null, error: 'read-failed' }
        })
        .then((value) => {
          inflight = null
          if (!disposed) {
            cached = value
            cachedAt = Date.now()
          }
          return value
        })
    }
    return inflight
  }

  return {
    read,
    dispose() {
      disposed = true
      cached = null
      inflight = null
    },
  }
}
