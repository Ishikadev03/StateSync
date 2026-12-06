import jwt from 'jsonwebtoken';

export function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;

  if (!token) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  try {
    const secret = process.env.JWT_SECRET || 'dev-secret-change-in-production';
    const payload = jwt.verify(token, secret);
    req.user = {
      userId: payload.userId,
      email: payload.email,
      name: payload.name,
      role: payload.role || 'editor',
    };
    return next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

export function requireEditor(req, res, next) {
  if (req.user?.role !== 'editor') {
    return res.status(403).json({ error: 'Viewer role does not have edit permissions' });
  }
  return next();
}
