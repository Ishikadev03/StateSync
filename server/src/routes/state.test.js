import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createApp } from '../app.js';
import { seedDemoData } from '../utils/seed.js';
import { StateHead, StateHistory } from '../models/StateSnapshot.js';
import { Doc } from '../models/Doc.js';

let mongoServer;
let app;
let editorToken;
let viewerToken;
let docId;

function makeSnapshot(overrides = {}) {
  return {
    docId,
    deviceId: 'device-a',
    deviceName: 'Chrome on Windows',
    version: 0,
    updatedAt: new Date().toISOString(),
    workflow: { step: 2, completedSteps: [1] },
    ui: { selectedWidgetId: 'w1', route: `/editor/${docId}`, scrollY: 0, openPanels: [] },
    document: {
      title: 'Test Dashboard',
      template: 'sales',
      widgets: [
        {
          id: 'w1',
          type: 'bar',
          title: 'Revenue',
          config: { datasetKey: 'revenue', color: '#6366f1' },
          position: 0,
          widgetVersion: 1,
          updatedAt: new Date().toISOString(),
        },
      ],
    },
    unsaved: { dirtyWidgetIds: ['w1'], pendingActions: [] },
    tempCalc: { inputs: ['w1'], op: 'sum', result: null },
    permissions: { role: 'editor' },
    ...overrides,
  };
}

describe('StateSync Server State API', () => {
  beforeAll(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());
    await seedDemoData();
    app = createApp();

    const editorLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'editor@demo.com', password: 'demo1234' });
    editorToken = editorLogin.body.token;

    const viewerLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'viewer@demo.com', password: 'demo1234' });
    viewerToken = viewerLogin.body.token;

    const doc = await Doc.findOne();
    docId = doc._id.toString();
  }, 60000);

  afterAll(async () => {
    await mongoose.disconnect();
    if (mongoServer) {
      await mongoServer.stop();
    }
  });

  beforeEach(async () => {
    await StateHead.deleteMany({});
    await StateHistory.deleteMany({});
  });

  it('responds to GET /api/health', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
  });

  it('increments version on sequential POST /api/state writes and serves latest via GET /api/state/latest', async () => {
    const snap1 = makeSnapshot();
    const res1 = await request(app)
      .post('/api/state')
      .set('Authorization', `Bearer ${editorToken}`)
      .send({ snapshot: snap1, baseVersion: 0 });

    expect(res1.status).toBe(200);
    expect(res1.body.version).toBe(1);

    const snap2 = makeSnapshot({
      workflow: { step: 3, completedSteps: [1, 2] },
    });
    const res2 = await request(app)
      .post('/api/state')
      .set('Authorization', `Bearer ${editorToken}`)
      .send({ snapshot: snap2, baseVersion: 1 });

    expect(res2.status).toBe(200);
    expect(res2.body.version).toBe(2);

    const latest = await request(app)
      .get(`/api/state/latest?docId=${docId}`)
      .set('Authorization', `Bearer ${editorToken}`);

    expect(latest.status).toBe(200);
    expect(latest.body.version).toBe(2);
    expect(latest.body.snapshot.version).toBe(2);
    expect(latest.body.snapshot.workflow.step).toBe(3);
  });

  it('returns 409 with serverSnapshot on stale baseVersion without overwriting', async () => {
    // Device B pushes v1 and v2
    await request(app)
      .post('/api/state')
      .set('Authorization', `Bearer ${editorToken}`)
      .send({ snapshot: makeSnapshot({ deviceId: 'device-b' }), baseVersion: 0 });

    await request(app)
      .post('/api/state')
      .set('Authorization', `Bearer ${editorToken}`)
      .send({
        snapshot: makeSnapshot({
          deviceId: 'device-b',
          document: {
            title: 'Server Winner Title',
            template: 'sales',
            widgets: [],
          },
        }),
        baseVersion: 1,
      });

    // Stale Device A tries to push with baseVersion: 1
    const conflictRes = await request(app)
      .post('/api/state')
      .set('Authorization', `Bearer ${editorToken}`)
      .send({
        snapshot: makeSnapshot({
          deviceId: 'device-a',
          document: {
            title: 'Stale Overwrite Attempt',
            template: 'blank',
            widgets: [],
          },
        }),
        baseVersion: 1,
      });

    expect(conflictRes.status).toBe(409);
    expect(conflictRes.body.serverSnapshot).toBeDefined();
    expect(conflictRes.body.serverSnapshot.version).toBe(2);
    expect(conflictRes.body.serverSnapshot.document.title).toBe('Server Winner Title');

    // Verify server state was NOT overwritten
    const latest = await request(app)
      .get(`/api/state/latest?docId=${docId}`)
      .set('Authorization', `Bearer ${editorToken}`);
    expect(latest.body.version).toBe(2);
    expect(latest.body.snapshot.document.title).toBe('Server Winner Title');
  });

  it('retains only the last 20 versions in GET /api/state/history', async () => {
    for (let v = 0; v < 25; v += 1) {
      const res = await request(app)
        .post('/api/state')
        .set('Authorization', `Bearer ${editorToken}`)
        .send({ snapshot: makeSnapshot(), baseVersion: v });
      expect(res.status).toBe(200);
      expect(res.body.version).toBe(v + 1);
    }

    const hist = await request(app)
      .get(`/api/state/history?docId=${docId}`)
      .set('Authorization', `Bearer ${editorToken}`);

    expect(hist.status).toBe(200);
    expect(hist.body.history).toHaveLength(20);
    expect(hist.body.history[0].version).toBe(25);
    expect(hist.body.history[19].version).toBe(6);
  });

  it('forbids viewer from posting state (403) while allowing read-only latest state fetch', async () => {
    await request(app)
      .post('/api/state')
      .set('Authorization', `Bearer ${editorToken}`)
      .send({ snapshot: makeSnapshot(), baseVersion: 0 });

    const forbidden = await request(app)
      .post('/api/state')
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ snapshot: makeSnapshot(), baseVersion: 1 });
    expect(forbidden.status).toBe(403);

    const readRes = await request(app)
      .get(`/api/state/latest?docId=${docId}`)
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(readRes.status).toBe(200);
    expect(readRes.body.snapshot.permissions.role).toBe('viewer');
  });
});
