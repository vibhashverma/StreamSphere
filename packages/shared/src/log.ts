/** One JSON object per line. Tokens, signed URLs, passwords and e-mail addresses are redacted. */
const SECRET_KEY = /(token|secret|password|authorization|cookie|email|devicekey|signature)/i;

export function redact(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') {
    return value.replace(/v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[playback-token]').replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[jwt]');
  }
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (value && typeof value === 'object' && depth < 5) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, SECRET_KEY.test(k) ? '[redacted]' : redact(v, depth + 1)]));
  }
  return value;
}

export function createLogger(service: string) {
  const write = (level: string, message: string, fields: Record<string, unknown> = {}) => {
    if (process.env.LOG_SILENT === '1') return;
    process.stdout.write(`${JSON.stringify({ time: new Date().toISOString(), level, service, message, ...(redact(fields) as object) })}\n`);
  };
  return {
    info: (message: string, fields?: Record<string, unknown>) => write('info', message, fields),
    warn: (message: string, fields?: Record<string, unknown>) => write('warn', message, fields),
    error: (message: string, fields?: Record<string, unknown>) => write('error', message, fields),
  };
}

/** Minimal Prometheus-style registry. */
export function createMetrics() {
  const counters = new Map<string, number>();
  const gauges = new Map<string, () => number | Promise<number>>();
  return {
    inc(name: string, by = 1) {
      counters.set(name, (counters.get(name) ?? 0) + by);
    },
    value: (name: string) => counters.get(name) ?? 0,
    gauge(name: string, read: () => number | Promise<number>) {
      gauges.set(name, read);
    },
    async render(): Promise<string> {
      const lines = [...counters].map(([k, v]) => `${k} ${v}`);
      for (const [name, read] of gauges) {
        try {
          lines.push(`${name} ${await read()}`);
        } catch {
          lines.push(`${name} NaN`);
        }
      }
      return `${lines.sort().join('\n')}\n`;
    },
  };
}
