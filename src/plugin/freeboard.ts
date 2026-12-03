/** Optional Freeboard regions and notes for flagged segments (design §10). The writer itself arrives in Task 18. */
import type { Assessment } from './store';

export interface FreeboardWriter {
  write(a: Assessment): Promise<void>;
}
