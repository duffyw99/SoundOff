import { describe, expect, it } from 'vitest';
import { cloudLoggerOptions, toSeverity } from './logging';

describe('toSeverity', () => {
  it.each([
    ['trace', 'DEBUG'],
    ['debug', 'DEBUG'],
    ['info', 'INFO'],
    ['warn', 'WARNING'],
    ['error', 'ERROR'],
    ['fatal', 'CRITICAL'],
    ['something-else', 'DEFAULT'],
  ])('%s -> %s', (level, severity) => {
    expect(toSeverity(level)).toBe(severity);
  });
});

describe('cloudLoggerOptions', () => {
  it('uses the message key and a severity field', () => {
    const options = cloudLoggerOptions('debug');
    expect(options.level).toBe('debug');
    expect(options.messageKey).toBe('message');
    expect(options.formatters.level('warn')).toEqual({ severity: 'WARNING' });
  });
});
