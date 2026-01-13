import { Firestore } from '@google-cloud/firestore';
import {
  createTestSuite,
  createConfigValidationTests,
  createClientAcceptanceTests,
  createDomainDirectTests,
} from '@internal/storage-test-utils';
import dotenv from 'dotenv';
import { describe, it, vi } from 'vitest';

import { MemoryFirestore } from './domains/memory';
import { ScoresFirestore } from './domains/scores';
import { WorkflowsFirestore } from './domains/workflows';
import { FirestoreStore } from './index';

dotenv.config();

vi.setConfig({
  testTimeout: 180_000,
  hookTimeout: 180_000,
});

const projectId = process.env.FIRESTORE_TEST_PROJECT_ID;
const keyFilename = process.env.FIRESTORE_TEST_KEY_FILENAME;

// Helper to create a fresh client for each test
const createTestClient = () =>
  new Firestore({
    projectId: projectId!,
    ...(keyFilename ? { keyFilename } : {}),
    ignoreUndefinedProperties: true,
  });

if (!projectId) {
  describe.skip('FirestoreStore', () => {
    it('requires FIRESTORE_TEST_PROJECT_ID to run integration tests', () => undefined);
  });
} else {
  const store = new FirestoreStore({
    id: `firestore-store-test`,
    projectId,
    ...(keyFilename ? { keyFilename } : {}),
  });

  createTestSuite(store, { listScoresBySpan: false });

  // Pre-configured client acceptance tests
  createClientAcceptanceTests({
    storeName: 'FirestoreStore',
    expectedStoreName: 'FirestoreStore',
    createStoreWithClient: () =>
      new FirestoreStore({
        id: 'firestore-client-test',
        client: createTestClient(),
      }),
    createStoreWithClientAndOptions: () =>
      new FirestoreStore({
        id: 'firestore-client-opts-test',
        client: createTestClient(),
      }),
  });

  // Domain-level pre-configured client tests
  createDomainDirectTests({
    storeName: 'Firestore',
    createMemoryDomain: () => new MemoryFirestore({ client: createTestClient() }),
    createWorkflowsDomain: () => new WorkflowsFirestore({ client: createTestClient() }),
    createScoresDomain: () => new ScoresFirestore({ client: createTestClient() }),
  });

  // Additional Firestore-specific tests
  describe('Firestore Domain with project config', () => {
    it('should allow domains to use project config directly', async () => {
      const { expect } = await import('vitest');
      const memoryDomain = new MemoryFirestore({
        projectId,
        ...(keyFilename ? { keyFilename } : {}),
      });

      expect(memoryDomain).toBeDefined();
      await memoryDomain.init();

      const thread = {
        id: `thread-config-test-${Date.now()}`,
        resourceId: 'test-resource',
        title: 'Test Config Thread',
        metadata: {},
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const savedThread = await memoryDomain.saveThread({ thread });
      expect(savedThread.id).toBe(thread.id);

      await memoryDomain.deleteThread({ threadId: thread.id });
    });
  });
}

// Configuration validation tests (run even without credentials)
createConfigValidationTests({
  storeName: 'FirestoreStore',
  createStore: config => new FirestoreStore(config as any),
  validConfigs: [
    {
      description: 'project config',
      config: { id: 'test-store', projectId: 'test-project' },
    },
    {
      description: 'project config with keyFilename',
      config: {
        id: 'test-store',
        projectId: 'test-project',
        keyFilename: './service-account.json',
      },
    },
    {
      description: 'project config with credentials',
      config: {
        id: 'test-store',
        projectId: 'test-project',
        credentials: {
          client_email: 'test@test-project.iam.gserviceaccount.com',
          private_key: '-----BEGIN PRIVATE KEY-----\ntest\n-----END PRIVATE KEY-----\n',
        },
      },
    },
    {
      description: 'pre-configured client',
      config: {
        id: 'test-store',
        client: new Firestore({ projectId: 'test-project', ignoreUndefinedProperties: true }),
      },
    },
    {
      description: 'disableInit with project config',
      config: {
        id: 'test-store',
        projectId: 'test-project',
        disableInit: true,
      },
    },
    {
      description: 'disableInit with client config',
      config: {
        id: 'test-store',
        client: new Firestore({ projectId: 'test-project', ignoreUndefinedProperties: true }),
        disableInit: true,
      },
    },
  ],
  invalidConfigs: [
    {
      description: 'empty id',
      config: { id: '', projectId: 'test-project' },
      expectedError: /id must be provided/,
    },
    {
      description: 'missing id',
      config: { projectId: 'test-project' },
      expectedError: /id must be provided/,
    },
  ],
});
