import { describe, expect, it } from 'vitest';
import { MemoryDb } from '../db/memoryDb';
import { TICK_INTERVAL_MS, processTick } from './processTick';
import { tickContract } from './tickContract';

describe('processTick (in-memory)', () => {
  tickContract(() => new MemoryDb());

  it('derives the slot from the time', async () => {
    const t = new Date(Date.UTC(2026, 11, 8, 12, 7, 31));
    const result = await processTick(new MemoryDb(), t);
    expect(result.slot).toBe(Math.floor(t.getTime() / TICK_INTERVAL_MS));
  });
});
