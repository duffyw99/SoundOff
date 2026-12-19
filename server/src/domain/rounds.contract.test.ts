import { MemoryDb } from '../db/memoryDb';
import { roundsContract } from './roundsContract';

roundsContract(() => new MemoryDb());
