import express from 'express';
import { Doc } from '../models/Doc.js';
import { requireAuth, requireEditor } from '../middleware/auth.js';

const router = express.Router();

router.use(requireAuth);

router.get('/', async (req, res) => {
  try {
    const docs = await Doc.find({
      $or: [{ ownerId: req.user.userId }, { isDemoShared: true }],
    })
      .sort({ updatedAt: -1 })
      .lean();

    return res.json({
      docs: docs.map((d) => ({
        docId: d._id.toString(),
        title: d.title,
        template: d.template,
        ownerId: d.ownerId.toString(),
        updatedAt: d.updatedAt,
        createdAt: d.createdAt,
      })),
    });
  } catch (err) {
    console.error('List docs error:', err);
    return res.status(500).json({ error: 'Failed to load dashboards' });
  }
});

router.post('/', requireEditor, async (req, res) => {
  try {
    const { title, template } = req.body || {};
    const validTemplate = ['sales', 'analytics', 'blank'].includes(template)
      ? template
      : 'blank';

    const doc = await Doc.create({
      title: (title && String(title).trim()) || 'Untitled Dashboard',
      template: validTemplate,
      ownerId: req.user.userId,
      isDemoShared: true,
    });

    return res.status(201).json({
      doc: {
        docId: doc._id.toString(),
        title: doc.title,
        template: doc.template,
        ownerId: doc.ownerId.toString(),
        updatedAt: doc.updatedAt,
        createdAt: doc.createdAt,
      },
    });
  } catch (err) {
    console.error('Create doc error:', err);
    return res.status(500).json({ error: 'Failed to create dashboard' });
  }
});

export default router;
