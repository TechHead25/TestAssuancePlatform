/**
 * JWT authentication + role-based access control.
 *   ADMIN  — create/delete projects, manage targets, everything a tester can do
 *   TESTER — view projects, trigger and cancel test runs
 */
import jwt from 'jsonwebtoken';
import { Role } from '@assurance/shared';
import { env } from '../config/env.js';
import { User } from '../models/User.model.js';
import { HttpError } from './errors.js';

export function signToken(user) {
  return jwt.sign({ sub: String(user._id ?? user.id), role: user.role }, env.jwtSecret, {
    expiresIn: env.jwtExpiresIn,
    algorithm: 'HS256',
  });
}

export async function requireAuth(req, _res, next) {
  try {
    const header = req.headers.authorization ?? '';
    const [scheme, token] = header.split(' ');
    if (scheme !== 'Bearer' || !token) throw HttpError.unauthorized();
    let payload;
    try {
      payload = jwt.verify(token, env.jwtSecret, { algorithms: ['HS256'] });
    } catch {
      throw HttpError.unauthorized('Invalid or expired token');
    }
    // Re-load the user so role changes / deletions take effect immediately.
    const user = await User.findById(payload.sub);
    if (!user) throw HttpError.unauthorized('User no longer exists');
    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}

/** requireRole('ADMIN') or requireRole('ADMIN', 'TESTER') */
export function requireRole(...roles) {
  return (req, _res, next) => {
    if (!req.user) return next(HttpError.unauthorized());
    if (!roles.includes(req.user.role)) return next(HttpError.forbidden(`Requires role: ${roles.join(' or ')}`));
    next();
  };
}

export const requireAdmin = requireRole(Role.ADMIN);
export const requireTester = requireRole(Role.ADMIN, Role.TESTER);
