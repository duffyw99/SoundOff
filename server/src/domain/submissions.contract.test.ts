import { MemoryDb } from '../db/memoryDb';
import { submissionsContract } from './submissionsContract';

submissionsContract(() => new MemoryDb());
