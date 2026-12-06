import bcrypt from 'bcryptjs';
import { User } from '../models/User.js';
import { Doc } from '../models/Doc.js';

export async function seedDemoData() {
  const passwordHash = await bcrypt.hash('demo1234', 10);

  let editor = await User.findOne({ email: 'editor@demo.com' });
  if (!editor) {
    editor = await User.create({
      email: 'editor@demo.com',
      name: 'Demo Editor',
      passwordHash,
      role: 'editor',
    });
  }

  let viewer = await User.findOne({ email: 'viewer@demo.com' });
  if (!viewer) {
    viewer = await User.create({
      email: 'viewer@demo.com',
      name: 'Demo Viewer',
      passwordHash,
      role: 'viewer',
    });
  }

  const docCount = await Doc.countDocuments();
  if (docCount === 0) {
    await Doc.create({
      title: 'Q4 Revenue & Growth Dashboard',
      template: 'sales',
      ownerId: editor._id,
      isDemoShared: true,
    });
  }
}
