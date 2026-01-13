import crypto from 'node:crypto';

import type { DocumentData, DocumentReference, Query, UpdateData } from '@google-cloud/firestore';
import { Firestore } from '@google-cloud/firestore';
import { MastraBase } from '@mastra/core/base';
import { TABLE_WORKFLOW_SNAPSHOT } from '@mastra/core/storage';
import type { TABLE_NAMES } from '@mastra/core/storage';

import type { EqualityFilter } from '../types';
import { isClientConfig } from '../types';

// Firestore batch limit
const BATCH_SIZE = 500;

/**
 * Configuration for standalone domain usage.
 * Accepts either:
 * 1. An existing Firestore client
 * 2. Config to create a new client internally
 *
 * organisationId is required in production for multi-tenant isolation.
 * In development/test, it defaults to process.env.DEFAULT_ORG_ID or 'default'.
 */
export type FirestoreDomainConfig = (FirestoreDomainClientConfig | FirestoreDomainRestConfig) & {
  organisationId?: string;
};

/**
 * Pass an existing Firestore client
 */
export interface FirestoreDomainClientConfig {
  client: Firestore;
}

/**
 * Pass config to create a new Firestore client internally
 */
export interface FirestoreDomainRestConfig {
  projectId?: string;
  keyFilename?: string;
  credentials?: {
    client_email: string;
    private_key: string;
  };
}

/**
 * Resolves FirestoreDomainConfig to a Firestore client.
 * Handles creating a new client if config is provided.
 */
export function resolveFirestoreConfig(config: FirestoreDomainConfig): Firestore {
  // Existing client
  if ('client' in config) {
    return config.client;
  }

  // Config to create new client
  return new Firestore({
    projectId: config.projectId,
    keyFilename: config.keyFilename,
    credentials: config.credentials,
    ignoreUndefinedProperties: true,
  });
}

/**
 * Resolves FirestoreConfig (from types.ts) to a Firestore client.
 */
export function resolveFirestoreStoreConfig(config: {
  client?: Firestore;
  projectId?: string;
  keyFilename?: string;
  credentials?: { client_email: string; private_key: string };
}): Firestore {
  if (isClientConfig(config as any)) {
    return (config as any).client;
  }

  return new Firestore({
    projectId: config.projectId,
    keyFilename: config.keyFilename,
    credentials: config.credentials,
    ignoreUndefinedProperties: true,
  });
}

type BatchOperation =
  | { type: 'set'; ref: DocumentReference; data: DocumentData }
  | {
      type: 'update';
      ref: DocumentReference;
      data: UpdateData<DocumentData>;
    }
  | { type: 'delete'; ref: DocumentReference };

async function executeBatchedWrites(db: Firestore, operations: BatchOperation[]): Promise<void> {
  for (let i = 0; i < operations.length; i += BATCH_SIZE) {
    const chunk = operations.slice(i, i + BATCH_SIZE);
    const batch = db.batch();
    for (const op of chunk) {
      if (op.type === 'delete') {
        batch.delete(op.ref);
      } else if (op.type === 'update') {
        batch.update(op.ref, op.data);
      } else {
        batch.set(op.ref, op.data);
      }
    }
    await batch.commit();
  }
}

export class FirestoreDB extends MastraBase {
  readonly #organisationId: string;

  constructor(
    private readonly client: Firestore,
    organisationId?: string,
  ) {
    super({ name: 'firestore-db' });

    const resolvedOrgId = organisationId ?? process.env.DEFAULT_ORG_ID ?? 'default';

    if (resolvedOrgId === 'default' && process.env.NODE_ENV === 'production') {
      throw new Error(
        'organisationId is required in production. ' +
          'Either pass organisationId in config or set DEFAULT_ORG_ID environment variable.',
      );
    }

    this.#organisationId = resolvedOrgId;
  }

  async hasColumn(_table: string, _column: string): Promise<boolean> {
    return true;
  }

  async clearTable({ tableName }: { tableName: TABLE_NAMES }): Promise<void> {
    const collectionRef = this.client.collection(tableName);
    let hasMore = true;

    while (hasMore) {
      const snapshot = await collectionRef.limit(BATCH_SIZE).get();

      if (snapshot.empty) {
        hasMore = false;
        break;
      }

      const operations: BatchOperation[] = snapshot.docs.map(doc => ({
        type: 'delete' as const,
        ref: doc.ref,
      }));

      await executeBatchedWrites(this.client, operations);

      hasMore = snapshot.docs.length === BATCH_SIZE;
    }
  }

  async dropTable({ tableName }: { tableName: TABLE_NAMES }): Promise<void> {
    // In Firestore, dropping a table is the same as clearing it
    await this.clearTable({ tableName });
  }

  async insert({ tableName, record }: { tableName: TABLE_NAMES; record: Record<string, any> }): Promise<void> {
    const normalized = this.normalizeRecord(tableName, record);
    normalized.organisationId = this.#organisationId;
    await this.client.collection(tableName).doc(normalized.id).set(normalized, { merge: true });
  }

  async batchInsert({ tableName, records }: { tableName: TABLE_NAMES; records: Record<string, any>[] }): Promise<void> {
    if (records.length === 0) return;

    const operations: BatchOperation[] = records.map(record => {
      const normalized = this.normalizeRecord(tableName, record);
      normalized.organisationId = this.#organisationId;
      return {
        type: 'set' as const,
        ref: this.client.collection(tableName).doc(normalized.id),
        data: normalized,
      };
    });

    await executeBatchedWrites(this.client, operations);
  }

  async load<R>({ tableName, keys }: { tableName: TABLE_NAMES; keys: Record<string, any> }): Promise<R | null> {
    // Assume 'id' is the primary key
    const id = keys.id;
    if (!id) return null;

    const doc = await this.client.collection(tableName).doc(id).get();

    if (!doc.exists) return null;

    const data = doc.data();

    // Verify organisationId for tenant isolation
    if (data && data.organisationId !== this.#organisationId) {
      return null;
    }

    return data as R;
  }

  public async queryTable<R>(tableName: TABLE_NAMES, filters?: EqualityFilter[]): Promise<R[]> {
    let query: Query = this.client.collection(tableName);

    // Always filter by organisationId for tenant isolation
    query = query.where('organisationId', '==', this.#organisationId);

    if (filters && filters.length > 0) {
      for (const filter of filters) {
        query = query.where(filter.field, '==', filter.value);
      }
    }

    const snapshot = await query.get();

    return snapshot.docs.map(doc => doc.data() as R);
  }

  public async deleteMany(tableName: TABLE_NAMES, ids: string[]): Promise<void> {
    if (ids.length === 0) return;

    const operations: BatchOperation[] = ids.map(id => ({
      type: 'delete' as const,
      ref: this.client.collection(tableName).doc(id),
    }));

    await executeBatchedWrites(this.client, operations);
  }

  private normalizeRecord(tableName: TABLE_NAMES, record: Record<string, any>): Record<string, any> {
    const normalized: Record<string, any> = { ...record };

    if (tableName === TABLE_WORKFLOW_SNAPSHOT && !normalized.id) {
      const runId = normalized.run_id || normalized.runId;
      const workflowName = normalized.workflow_name || normalized.workflowName;
      normalized.id = workflowName ? `${workflowName}-${runId}` : runId;
    }

    if (!normalized.id) {
      normalized.id = crypto.randomUUID();
    }

    for (const [key, value] of Object.entries(normalized)) {
      if (value instanceof Date) {
        normalized[key] = value.toISOString();
      }
    }

    return normalized;
  }
}
