/** Maps pino level names to Google Cloud Logging severities. */
const SEVERITY: Record<string, string> = {
  trace: 'DEBUG',
  debug: 'DEBUG',
  info: 'INFO',
  warn: 'WARNING',
  error: 'ERROR',
  fatal: 'CRITICAL',
};

export function toSeverity(level: string): string {
  return SEVERITY[level] ?? 'DEFAULT';
}

/** Fastify logger options that Cloud Logging understands (a `severity` and a `message` field). */
export function cloudLoggerOptions(level = 'info') {
  return {
    level,
    messageKey: 'message',
    formatters: {
      level: (label: string) => ({ severity: toSeverity(label) }),
    },
  };
}
