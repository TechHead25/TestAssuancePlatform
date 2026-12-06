import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { ErrorCode, Role, buildErrorBody, validateLogin, validateRegister } from '@assurance/shared';
import { env } from '../config/env.js';
import { User } from '../models/User.model.js';
import { requireAuth, signToken } from '../middleware/auth.middleware.js';
import { HttpError, asyncHandler, validateBody } from '../middleware/errors.js';

export function authRoutes() {
  const router = Router();

  const limiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: env.isTest ? 10_000 : env.authRateLimitMax,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, res) =>
      res.status(429).json(buildErrorBody(ErrorCode.RATE_LIMITED, 'Too many attempts, try again later')),
  });

  /**
   * Self-registration always creates a TESTER. The very first account on a fresh
   * install becomes ADMIN so the platform can be bootstrapped.
   */
  router.post(
    '/register',
    limiter,
    validateBody(validateRegister),
    asyncHandler(async (req, res) => {
      const email = req.body.email.toLowerCase().trim();
      if (await User.exists({ email })) throw HttpError.conflict('An account with this email already exists');
      const isFirst = (await User.countDocuments()) === 0;
      if (!isFirst && !env.allowRegistration) {
        throw HttpError.forbidden('Self-registration is disabled on this server. Ask an admin to create your account.');
      }
      const user = await User.create({
        email,
        name: req.body.name.trim(),
        passwordHash: await User.hashPassword(req.body.password),
        role: isFirst ? Role.ADMIN : Role.TESTER,
      });
      res.status(201).json({ token: signToken(user), user: user.toPublic() });
    }),
  );

  router.post(
    '/login',
    limiter,
    validateBody(validateLogin),
    asyncHandler(async (req, res) => {
      const user = await User.findOne({ email: req.body.email.toLowerCase().trim() }).select('+passwordHash');
      // Same message for unknown user and wrong password (no account enumeration).
      if (!user || !(await user.verifyPassword(req.body.password))) {
        throw HttpError.unauthorized('Invalid email or password');
      }
      res.json({ token: signToken(user), user: user.toPublic() });
    }),
  );

  router.get('/me', requireAuth, (req, res) => res.json({ user: req.user.toPublic() }));

  return router;
}
