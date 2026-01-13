import { Firestore } from '@google-cloud/firestore';
import {
  createTestSuite,
  createConfigValidationTests,
  createClientAcceptanceTests,
  createDomainDirectTests,
} from '@internal/storage-test-utils';
import dotenv from 'dotenv';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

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

  // Organisation isolation tests
  describe('Organisation Isolation', () => {
    const orgId1 = 'test-org-1';
    const orgId2 = 'test-org-2';

    let store1: FirestoreStore;
    let store2: FirestoreStore;

    beforeAll(async () => {
      store1 = new FirestoreStore({
        id: 'firestore-test-org1',
        projectId,
        organisationId: orgId1,
        ...(keyFilename ? { keyFilename } : {}),
      });
      store2 = new FirestoreStore({
        id: 'firestore-test-org2',
        projectId,
        organisationId: orgId2,
        ...(keyFilename ? { keyFilename } : {}),
      });

      await store1.init();
      await store2.init();

      // Clear any leftover data from previous runs
      const memory1 = await store1.getStore('memory');
      const memory2 = await store2.getStore('memory');
      const workflows1 = await store1.getStore('workflows');
      const workflows2 = await store2.getStore('workflows');
      const scores1 = await store1.getStore('scores');
      const scores2 = await store2.getStore('scores');
      if (memory1) await memory1.dangerouslyClearAll();
      if (memory2) await memory2.dangerouslyClearAll();
      if (workflows1) await workflows1.dangerouslyClearAll();
      if (workflows2) await workflows2.dangerouslyClearAll();
      if (scores1) await scores1.dangerouslyClearAll();
      if (scores2) await scores2.dangerouslyClearAll();
    });

    afterAll(async () => {
      const memory1 = await store1.getStore('memory');
      const memory2 = await store2.getStore('memory');
      if (memory1) await memory1.dangerouslyClearAll();
      if (memory2) await memory2.dangerouslyClearAll();
    });

    it('should isolate threads between organisations', async () => {
      const memory1 = await store1.getStore('memory');
      const memory2 = await store2.getStore('memory');

      const sharedResourceId = `shared-resource-${Date.now()}`;

      // Create thread in org1
      const thread1 = {
        id: `org1-thread-${Date.now()}`,
        resourceId: sharedResourceId,
        title: 'Org 1 Thread',
        metadata: {},
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      await memory1!.saveThread({ thread: thread1 });

      // Create thread in org2 with same resourceId
      const thread2 = {
        id: `org2-thread-${Date.now()}`,
        resourceId: sharedResourceId,
        title: 'Org 2 Thread',
        metadata: {},
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      await memory2!.saveThread({ thread: thread2 });

      // Org1 should only see its thread
      const org1Threads = await memory1!.listThreadsByResourceId({ resourceId: sharedResourceId });
      expect(org1Threads.threads.length).toBe(1);
      expect(org1Threads.threads[0].title).toBe('Org 1 Thread');

      // Org2 should only see its thread
      const org2Threads = await memory2!.listThreadsByResourceId({ resourceId: sharedResourceId });
      expect(org2Threads.threads.length).toBe(1);
      expect(org2Threads.threads[0].title).toBe('Org 2 Thread');

      // Org1 cannot retrieve org2's thread by ID
      const crossOrgThread = await memory1!.getThreadById({ threadId: thread2.id });
      expect(crossOrgThread).toBeNull();

      // Cleanup
      await memory1!.deleteThread({ threadId: thread1.id });
      await memory2!.deleteThread({ threadId: thread2.id });
    });

    it('should isolate workflows between organisations', async () => {
      const workflows1 = await store1.getStore('workflows');
      const workflows2 = await store2.getStore('workflows');

      const workflowName = `shared-workflow-${Date.now()}`;
      const runId1 = `org1-run-${Date.now()}`;
      const runId2 = `org2-run-${Date.now()}`;

      // Create workflow runs in each org
      await workflows1!.persistWorkflowSnapshot({
        workflowName,
        runId: runId1,
        snapshot: { status: 'running', context: { org: 'org1' } } as any,
      });

      await workflows2!.persistWorkflowSnapshot({
        workflowName,
        runId: runId2,
        snapshot: { status: 'completed', context: { org: 'org2' } } as any,
      });

      // Each org should only see their own workflow runs
      const org1Runs = await workflows1!.listWorkflowRuns({ workflowName });
      expect(org1Runs.runs.length).toBe(1);

      const org2Runs = await workflows2!.listWorkflowRuns({ workflowName });
      expect(org2Runs.runs.length).toBe(1);

      // Cleanup
      await workflows1!.deleteWorkflowRunById({ workflowName, runId: runId1 });
      await workflows2!.deleteWorkflowRunById({ workflowName, runId: runId2 });
    });

    it('should isolate scores between organisations', async () => {
      const scores1 = await store1.getStore('scores');
      const scores2 = await store2.getStore('scores');

      const scorerId = `shared-scorer-${Date.now()}`;

      // Save scores in each org
      await scores1!.saveScore({
        scorerId,
        entityType: 'agent',
        entityId: 'agent-1',
        source: 'api',
        score: 0.9,
        message: 'Org1 score',
      });

      await scores2!.saveScore({
        scorerId,
        entityType: 'agent',
        entityId: 'agent-2',
        source: 'api',
        score: 0.8,
        message: 'Org2 score',
      });

      // Each org should only see their own scores
      const org1Scores = await scores1!.listScoresByScorerId({
        scorerId,
        pagination: { page: 0, perPage: 10 },
      });
      expect(org1Scores.scores.length).toBe(1);
      expect(org1Scores.scores[0].score).toBe(0.9);

      const org2Scores = await scores2!.listScoresByScorerId({
        scorerId,
        pagination: { page: 0, perPage: 10 },
      });
      expect(org2Scores.scores.length).toBe(1);
      expect(org2Scores.scores[0].score).toBe(0.8);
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
      description: 'project config with organisationId',
      config: { id: 'test-store', projectId: 'test-project', organisationId: 'org-123' },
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
