export const OPENMONTAGE_PROTOCOL_VERSION = 1 as const
export const BRIDGE_MAX_MESSAGE_BYTES = 4 * 1024 * 1024
export const BRIDGE_REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/
export const PROJECT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
export const RUN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
export const BRIDGE_EVENT_TYPE_PATTERN = /^[a-z][a-z0-9_.-]{0,63}$/

export const BRIDGE_ALLOWED_METHODS = [
  'hello',
  'health',
  'capabilities.list',
  'pipelines.list',
  'pipelines.get',
  'project.init',
  'project.read',
  'artifact.validate',
  'artifact.list',
  'tool.estimate',
  'tool.execute',
  'tool.status',
  'checkpoint.read',
  'checkpoint.write',
  'run.cancel',
] as const

export type BridgeMethod = (typeof BRIDGE_ALLOWED_METHODS)[number]

export interface BridgeRequest {
  protocolVersion: typeof OPENMONTAGE_PROTOCOL_VERSION
  requestId: string
  method: BridgeMethod
  params: Record<string, unknown>
}

export interface BridgeError {
  code: string
  message: string
  retryable: boolean
}

export interface BridgeReply {
  requestId: string
  ok: boolean
  result?: unknown
  error?: BridgeError
}

export interface BridgeEvent {
  projectId: string
  runId: string
  seq: number
  type: string
  ts: string
  payload: Record<string, unknown>
}

export interface BridgeHelloResult {
  protocolVersion: number
  bridgeVersion: string
  engineCommit: string | null
  pythonVersion?: string
  maxMessageBytes?: number
  whitelistedTools?: string[]
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasOnlyKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(value).every((key) => allowed.includes(key))
}

export function isBridgeMethod(value: unknown): value is BridgeMethod {
  return typeof value === 'string' && (BRIDGE_ALLOWED_METHODS as readonly string[]).includes(value)
}

export function isBridgeError(value: unknown): value is BridgeError {
  if (!isPlainObject(value)) return false
  if (!hasOnlyKeys(value, ['code', 'message', 'retryable'])) return false
  return (
    typeof value.code === 'string' &&
    /^[A-Z][A-Z0-9_]{1,63}$/.test(value.code) &&
    typeof value.message === 'string' &&
    typeof value.retryable === 'boolean'
  )
}

export function isBridgeReply(value: unknown): value is BridgeReply {
  if (!isPlainObject(value)) return false
  if (!hasOnlyKeys(value, ['requestId', 'ok', 'result', 'error'])) return false
  if (typeof value.requestId !== 'string' || !BRIDGE_REQUEST_ID_PATTERN.test(value.requestId)) return false
  if (typeof value.ok !== 'boolean') return false
  if (value.ok) return 'result' in value && !('error' in value)
  return isBridgeError(value.error) && !('result' in value)
}

export function isBridgeEvent(value: unknown): value is BridgeEvent {
  if (!isPlainObject(value)) return false
  if (!hasOnlyKeys(value, ['projectId', 'runId', 'seq', 'type', 'ts', 'payload'])) return false
  if (typeof value.projectId !== 'string' || !PROJECT_ID_PATTERN.test(value.projectId)) return false
  if (typeof value.runId !== 'string' || !RUN_ID_PATTERN.test(value.runId)) return false
  if (typeof value.seq !== 'number' || !Number.isInteger(value.seq) || value.seq < 1) return false
  if (typeof value.type !== 'string' || !BRIDGE_EVENT_TYPE_PATTERN.test(value.type)) return false
  if (typeof value.ts !== 'string' || Number.isNaN(Date.parse(value.ts))) return false
  return isPlainObject(value.payload)
}

export function isBridgeHelloResult(value: unknown): value is BridgeHelloResult {
  if (!isPlainObject(value)) return false
  return (
    typeof value.protocolVersion === 'number' &&
    Number.isInteger(value.protocolVersion) &&
    typeof value.bridgeVersion === 'string' &&
    (value.engineCommit === null || typeof value.engineCommit === 'string')
  )
}
