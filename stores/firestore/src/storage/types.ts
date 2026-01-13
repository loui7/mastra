import type { Firestore } from '@google-cloud/firestore';

/**
 * Firestore configuration type.
 *
 * Accepts either:
 * - A pre-configured Firestore client: `{ id, client }`
 * - Config to create a new client: `{ id, projectId?, keyFilename?, credentials? }`
 */
export type FirestoreConfig = {
  id: string;
  /**
   * When true, automatic initialization (table creation/migrations) is disabled.
   * This is useful for CI/CD pipelines where you want to:
   * 1. Run migrations explicitly during deployment (not at runtime)
   * 2. Use different credentials for schema changes vs runtime operations
   *
   * When disableInit is true:
   * - The storage will not automatically create/alter tables on first use
   * - You must call `storage.init()` explicitly in your CI/CD scripts
   *
   * @example
   * // In CI/CD script:
   * const storage = new FirestoreStore({ ...config, disableInit: false });
   * await storage.init(); // Explicitly run migrations
   *
   * // In runtime application:
   * const storage = new FirestoreStore({ ...config, disableInit: true });
   * // No auto-init, tables must already exist
   */
  disableInit?: boolean;
  /**
   * Organisation ID for multi-tenant isolation.
   * All documents are saved with this organisationId and all queries
   * are automatically filtered by it.
   *
   * Required in production (NODE_ENV=production). In development/test,
   * defaults to process.env.DEFAULT_ORG_ID or 'default'.
   *
   * @example
   * ```typescript
   * const store = new FirestoreStore({
   *   id: 'my-store',
   *   projectId: 'my-project',
   *   organisationId: 'org-123',
   * });
   * // All operations are now scoped to org-123
   * ```
   */
  organisationId?: string;
} & (
  | {
      /**
       * Pre-configured Firestore client.
       * Use this when you need to configure the client before initialization,
       * e.g., when using Firebase Admin SDK or custom settings.
       *
       * @example
       * ```typescript
       * import { Firestore } from '@google-cloud/firestore';
       *
       * const client = new Firestore({
       *   projectId: 'my-project',
       *   keyFilename: './service-account.json',
       * });
       *
       * const store = new FirestoreStore({ id: 'my-store', client });
       * ```
       */
      client: Firestore;
    }
  | {
      /**
       * Google Cloud project ID.
       * If not provided, will be inferred from environment or credentials.
       */
      projectId?: string;
      /**
       * Path to a service account key file.
       */
      keyFilename?: string;
      /**
       * Service account credentials object.
       */
      credentials?: {
        client_email: string;
        private_key: string;
      };
    }
);

/**
 * Type guard for pre-configured client config
 */
export const isClientConfig = (config: FirestoreConfig): config is FirestoreConfig & { client: Firestore } => {
  return 'client' in config;
};

/**
 * Stored message format in Firestore
 */
export type StoredMessage = {
  id: string;
  thread_id: string;
  content: string;
  role: string;
  type: string;
  createdAt: string;
  resourceId: string | null;
};

/**
 * Equality filter for queries
 */
export type EqualityFilter = {
  field: string;
  value: unknown;
};
