import type { StorageDomains } from '@mastra/core/storage';
import { MastraStorage } from '@mastra/core/storage';

import { MemoryFirestore } from './domains/memory';
import { ScoresFirestore } from './domains/scores';
import { WorkflowsFirestore } from './domains/workflows';
import type { FirestoreConfig } from './types';
import { isClientConfig } from './types';

// Export domain classes for direct use with MastraStorage composition
export { MemoryFirestore, ScoresFirestore, WorkflowsFirestore };
export type { FirestoreDomainConfig } from './db';
export type { FirestoreConfig } from './types';

/**
 * Firestore storage adapter for Mastra.
 *
 * Access domain-specific storage via `getStore()`:
 *
 * @example
 * ```typescript
 * import { Firestore } from '@google-cloud/firestore';
 *
 * // Option 1: Pass a pre-configured client
 * const client = new Firestore({ projectId: 'my-project' });
 * const storage = new FirestoreStore({ id: 'my-store', client });
 *
 * // Option 2: Pass config to create client internally
 * const storage = new FirestoreStore({
 *   id: 'my-store',
 *   projectId: 'my-project',
 *   keyFilename: './service-account.json',
 * });
 *
 * // Access memory domain
 * const memory = await storage.getStore('memory');
 * await memory?.saveThread({ thread });
 * ```
 */
export class FirestoreStore extends MastraStorage {
  stores: StorageDomains;

  constructor(config: FirestoreConfig) {
    super({ id: config.id, name: 'FirestoreStore', disableInit: config.disableInit });

    // Build domain config from store config
    const domainConfig = isClientConfig(config)
      ? { client: config.client, organisationId: config.organisationId }
      : {
          projectId: config.projectId,
          keyFilename: config.keyFilename,
          credentials: config.credentials,
          organisationId: config.organisationId,
        };

    const memory = new MemoryFirestore(domainConfig);
    const scores = new ScoresFirestore(domainConfig);
    const workflows = new WorkflowsFirestore(domainConfig);

    this.stores = {
      memory,
      scores,
      workflows,
      // observability and agents are not implemented
    } as StorageDomains;
  }
}
