import express from 'express';
import mongoose from 'mongoose';
import { Doc } from '../models/Doc.js';
import { StateHead, StateHistory } from '../models/StateSnapshot.js';
import { requireAuth, requireEditor } from '../middleware/auth.js';

const MAX_HISTORY_VERSIONS = 20;
const router = express.Router();

router.use(requireAuth);

async function resolveAccessibleDoc(docId, user) {
  if (!docId || !mongoose.Types.ObjectId.isValid(docId)) {
    return null;
  }
  const doc = await Doc.findById(docId).lean();
  if (!doc) return null;
  if (doc.ownerId.toString() !== user.userId && !doc.isDemoShared) {
    return null;
  }
  return doc;
}

async function trimHistory(userId, docId) {
  const stale = await StateHistory.find({ userId, docId })
    .sort({ version: -1 })
    .skip(MAX_HISTORY_VERSIONS)
    .select('_id')
    .lean();

  if (stale.length > 0) {
    await StateHistory.deleteMany({ _id: { $in: stale.map((s) => s._id) } });
  }
}

router.get('/latest', async (req, res) => {
  try {
    const docId = String(req.query.docId || '').trim();
    if (!docId) {
      return res.status(400).json({ error: 'docId query parameter is required' });
    }

    const doc = await resolveAccessibleDoc(docId, req.user);
    if (!doc) {
      return res.status(404).json({ error: 'Dashboard not found' });
    }

    let head = await StateHead.findOne({ userId: req.user.userId, docId }).lean();
    if (!head && doc.isDemoShared) {
      head = await StateHead.findOne({
        userId: doc.ownerId.toString(),
        docId,
      }).lean();
    }

    if (!head) {
      return res.json({ snapshot: null, version: 0 });
    }

    const snapshot = {
      ...head.latestSnapshot,
      permissions: { role: req.user.role },
    };

    return res.json({
      snapshot,
      version: head.currentVersion,
    });
  } catch (err) {
    console.error('GET /api/state/latest error:', err);
    return res.status(500).json({ error: 'Failed to fetch latest state' });
  }
});

router.post('/', requireEditor, async (req, res) => {
  try {
    const { snapshot, baseVersion } = req.body || {};
    const docId = String(snapshot?.docId || '').trim();

    if (!snapshot || !docId) {
      return res.status(400).json({ error: 'snapshot with valid docId is required' });
    }
    if (typeof baseVersion !== 'number' || Number.isNaN(baseVersion) || baseVersion < 0) {
      return res.status(400).json({ error: 'baseVersion must be a non-negative integer' });
    }

    const doc = await resolveAccessibleDoc(docId, req.user);
    if (!doc) {
      return res.status(404).json({ error: 'Dashboard not found' });
    }

    const userId = req.user.userId;
    const nowIso = new Date().toISOString();
    const existingHead = await StateHead.findOne({ userId, docId });

    if (!existingHead) {
      if (baseVersion !== 0) {
        return res.status(409).json({
          error: 'Version conflict: server has no state yet',
          serverSnapshot: null,
        });
      }

      const nextVersion = 1;
      const stampedSnapshot = {
        ...snapshot,
        userId,
        docId,
        version: nextVersion,
        updatedAt: nowIso,
        permissions: { role: req.user.role },
      };

      try {
        await StateHead.create({
          userId,
          docId,
          currentVersion: nextVersion,
          latestSnapshot: stampedSnapshot,
        });
      } catch (createErr) {
        if (createErr?.code === 11000) {
          const raceHead = await StateHead.findOne({ userId, docId }).lean();
          return res.status(409).json({
            error: 'Version conflict',
            serverSnapshot: raceHead?.latestSnapshot || null,
          });
        }
        throw createErr;
      }

      await StateHistory.create({
        userId,
        docId,
        version: nextVersion,
        deviceId: stampedSnapshot.deviceId || '',
        deviceName: stampedSnapshot.deviceName || '',
        snapshot: stampedSnapshot,
      });
      await trimHistory(userId, docId);

      // Update doc title/template metadata if changed
      if (stampedSnapshot.document?.title || stampedSnapshot.document?.template) {
        await Doc.findByIdAndUpdate(docId, {
          ...(stampedSnapshot.document.title ? { title: stampedSnapshot.document.title } : {}),
          ...(stampedSnapshot.document.template ? { template: stampedSnapshot.document.template } : {}),
        });
      }

      return res.json({ version: nextVersion, snapshot: stampedSnapshot });
    }

    // Conflict check: stale baseVersion must NOT overwrite server state
    if (baseVersion < existingHead.currentVersion || baseVersion !== existingHead.currentVersion) {
      return res.status(409).json({
        error: 'Version conflict',
        serverSnapshot: existingHead.latestSnapshot,
      });
    }

    const nextVersion = existingHead.currentVersion + 1;
    const stampedSnapshot = {
      ...snapshot,
      userId,
      docId,
      version: nextVersion,
      updatedAt: nowIso,
      permissions: { role: req.user.role },
    };

    const updatedHead = await StateHead.findOneAndUpdate(
      { _id: existingHead._id, currentVersion: baseVersion },
      {
        $set: {
          currentVersion: nextVersion,
          latestSnapshot: stampedSnapshot,
        },
      },
      { new: true }
    );

    if (!updatedHead) {
      const currentHead = await StateHead.findOne({ userId, docId }).lean();
      return res.status(409).json({
        error: 'Version conflict',
        serverSnapshot: currentHead?.latestSnapshot || null,
      });
    }

    await StateHistory.create({
      userId,
      docId,
      version: nextVersion,
      deviceId: stampedSnapshot.deviceId || '',
      deviceName: stampedSnapshot.deviceName || '',
      snapshot: stampedSnapshot,
    });
    await trimHistory(userId, docId);

    if (stampedSnapshot.document?.title || stampedSnapshot.document?.template) {
      await Doc.findByIdAndUpdate(docId, {
        ...(stampedSnapshot.document.title ? { title: stampedSnapshot.document.title } : {}),
        ...(stampedSnapshot.document.template ? { template: stampedSnapshot.document.template } : {}),
      });
    }

    return res.json({ version: nextVersion, snapshot: stampedSnapshot });
  } catch (err) {
    console.error('POST /api/state error:', err);
    return res.status(500).json({ error: 'Failed to save state' });
  }
});

router.get('/history', async (req, res) => {
  try {
    const docId = String(req.query.docId || '').trim();
    if (!docId) {
      return res.status(400).json({ error: 'docId query parameter is required' });
    }

    const doc = await resolveAccessibleDoc(docId, req.user);
    if (!doc) {
      return res.status(404).json({ error: 'Dashboard not found' });
    }

    let entries = await StateHistory.find({ userId: req.user.userId, docId })
      .sort({ version: -1 })
      .limit(MAX_HISTORY_VERSIONS)
      .lean();

    if (entries.length === 0 && doc.isDemoShared) {
      entries = await StateHistory.find({
        userId: doc.ownerId.toString(),
        docId,
      })
        .sort({ version: -1 })
        .limit(MAX_HISTORY_VERSIONS)
        .lean();
    }

    return res.json({
      history: entries.map((e) => ({
        version: e.version,
        deviceId: e.deviceId,
        deviceName: e.deviceName,
        createdAt: e.createdAt,
        snapshot: e.snapshot,
      })),
    });
  } catch (err) {
    console.error('GET /api/state/history error:', err);
    return res.status(500).json({ error: 'Failed to fetch state history' });
  }
});

export default router;
