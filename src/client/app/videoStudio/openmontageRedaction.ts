const SECRET_KEY_PATTERN = /(api[_-]?key|access[_-]?token|refresh[_-]?token|\btoken\b|secret|password|passwd|authorization|cookie|private[_-]?key|credential|x-harness-auth)/i
const MAX_REDACTED_STRING = 800

export function redactSensitiveText(value: string): string {
  if (!value) return value
  let text = value
  text = text.replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
  text = text.replace(
    /((?:api[_-]?key|access[_-]?token|refresh[_-]?token|\btoken\b|secret|password|passwd|authorization|cookie|private[_-]?key|credential|x-harness-auth)["']?\s*[:=]\s*["']?)([^"'\s,;&}]+)/gi,
    '$1[REDACTED]',
  )
  text = text.replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, '[REDACTED]')
  return text
}

export function redactForDisplay(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') {
    const redacted = redactSensitiveText(value)
    return redacted.length > MAX_REDACTED_STRING ? `${redacted.slice(0, MAX_REDACTED_STRING)}…` : redacted
  }
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value)
  if (typeof value === 'boolean' || value === null || value === undefined) return value ?? null
  if (depth >= 6) return '[TRUNCATED]'
  if (Array.isArray(value)) {
    return value.slice(0, 80).map((item) => redactForDisplay(item, depth + 1))
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(value as Record<string, unknown>).slice(0, 80)) {
      if (SECRET_KEY_PATTERN.test(key)) {
        out[key] = '[REDACTED]'
        continue
      }
      out[key] = redactForDisplay((value as Record<string, unknown>)[key], depth + 1)
    }
    return out
  }
  return String(value)
}

export function stringifyRedacted(value: unknown, space = 2): string {
  try {
    return JSON.stringify(redactForDisplay(value), null, space)
  } catch {
    return redactSensitiveText(String(value))
  }
}
