import { Router, Request, Response, NextFunction } from 'express';
import { COOKIE_NAMES, ROLES } from '@assurance/config';
import { registerSchema, loginSchema } from '@assurance/shared';
import { env } from '../config/env.js';
import { validateBody } from '../middlewares/validate.middleware.js';
import { requireAuth } from '../middlewares/auth.middleware.js';
import { requireRole } from '../middlewares/rbac.middleware.js';
import { authRateLimiter } from '../middlewares/rate-limiter.middleware.js';
import {
  registerUser,
  loginUser,
  rotateRefreshToken,
  revokeRefreshToken,
  toUserSummary,
} from '../services/auth.service.js';
import { bootstrapAdmin } from '../services/bootstrap.service.js';
import { User } from '../models/user.model.js';

export const authRouter = Router();

// Secure Cookie settings: Path scoped specifically to /api/v1/auth
const cookieOptions = {
  httpOnly: true,
  secure: env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/api/v1/auth',
  maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days in ms
};

/**
 * Validates Origin/Referer header against allowed client origins
 * to provide defense-in-depth CSRF protection on cookie-authenticated POST endpoints.
 */
function isAllowedOrigin(req: Request): boolean {
  const origin = req.headers.origin || (req.headers.referer ? new URL(req.headers.referer as string).origin : undefined);
  if (!origin) {
    // Requests without origin header (e.g. backend-to-backend or curl) are permitted
    return true;
  }
  const allowed = [env.CLIENT_ORIGIN, 'http://localhost:5173', 'http://127.0.0.1:5173'];
  return allowed.includes(origin);
}

function csrfOriginCheck(req: Request, res: Response, next: NextFunction): void {
  if (!isAllowedOrigin(req)) {
    res.status(403).json({
      success: false,
      error: {
        code: 'CSRF_ORIGIN_REJECTED',
        message: 'Cross-origin request rejected by security policy.',
      },
      timestamp: new Date().toISOString(),
      requestId: req.id,
    });
    return;
  }
  next();
}

/**
 * Public User Registration
 * Hardened to always assign least-privileged role (VIEWER).
 */
authRouter.post(
  '/register',
  authRateLimiter,
  validateBody(registerSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { session, rawRefreshToken } = await registerUser(req.body);

      res.cookie(COOKIE_NAMES.REFRESH_TOKEN, rawRefreshToken, cookieOptions);
      res.status(201).json({
        success: true,
        data: session,
        timestamp: new Date().toISOString(),
        requestId: req.id,
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * One-Time Initial Administrator Bootstrap
 * Can only be invoked when zero administrators exist in the database.
 */
authRouter.post(
  '/bootstrap-admin',
  authRateLimiter,
  validateBody(registerSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const bootstrapToken = req.headers['x-bootstrap-token'] as string | undefined;
      const { session, rawRefreshToken } = await bootstrapAdmin(req.body, bootstrapToken);

      res.cookie(COOKIE_NAMES.REFRESH_TOKEN, rawRefreshToken, cookieOptions);
      res.status(201).json({
        success: true,
        data: session,
        message: 'System administrator bootstrapped successfully.',
        timestamp: new Date().toISOString(),
        requestId: req.id,
      });
    } catch (err) {
      next(err);
    }
  }
);

authRouter.post(
  '/login',
  authRateLimiter,
  validateBody(loginSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { session, rawRefreshToken } = await loginUser(req.body);

      res.cookie(COOKIE_NAMES.REFRESH_TOKEN, rawRefreshToken, cookieOptions);
      res.status(200).json({
        success: true,
        data: session,
        timestamp: new Date().toISOString(),
        requestId: req.id,
      });
    } catch (err) {
      next(err);
    }
  }
);

authRouter.post(
  '/refresh',
  authRateLimiter,
  csrfOriginCheck,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const rawRefreshToken = req.cookies?.[COOKIE_NAMES.REFRESH_TOKEN];
      if (!rawRefreshToken) {
        res.status(401).json({
          success: false,
          error: {
            code: 'NO_REFRESH_TOKEN',
            message: 'Refresh token cookie is missing.',
          },
          timestamp: new Date().toISOString(),
          requestId: req.id,
        });
        return;
      }

      const { session, rawRefreshToken: newRefresh } = await rotateRefreshToken(rawRefreshToken);

      res.cookie(COOKIE_NAMES.REFRESH_TOKEN, newRefresh, cookieOptions);
      res.status(200).json({
        success: true,
        data: session,
        timestamp: new Date().toISOString(),
        requestId: req.id,
      });
    } catch (err) {
      res.clearCookie(COOKIE_NAMES.REFRESH_TOKEN, { path: '/api/v1/auth' });
      next(err);
    }
  }
);

authRouter.post(
  '/logout',
  csrfOriginCheck,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const rawRefreshToken = req.cookies?.[COOKIE_NAMES.REFRESH_TOKEN];
      if (rawRefreshToken) {
        await revokeRefreshToken(rawRefreshToken);
      }

      res.clearCookie(COOKIE_NAMES.REFRESH_TOKEN, { path: '/api/v1/auth' });
      res.status(200).json({
        success: true,
        message: 'Successfully logged out.',
        timestamp: new Date().toISOString(),
        requestId: req.id,
      });
    } catch (err) {
      next(err);
    }
  }
);

authRouter.get(
  '/me',
  requireAuth,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = await User.findById(req.user!.id);
      if (!user) {
        res.status(404).json({
          success: false,
          error: {
            code: 'USER_NOT_FOUND',
            message: 'Authenticated user record does not exist.',
          },
          timestamp: new Date().toISOString(),
          requestId: req.id,
        });
        return;
      }

      res.status(200).json({
        success: true,
        data: {
          user: toUserSummary(user),
        },
        timestamp: new Date().toISOString(),
        requestId: req.id,
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * Administrative Endpoint: List Users in requester's organization.
 * Strictly guarded by requireAuth and requireRole(ADMIN).
 * Enforces multi-tenant data boundaries by querying strictly within user's organizationId.
 */
authRouter.get(
  '/admin/users',
  requireAuth,
  requireRole(ROLES.ADMIN),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const users = await User.find({ organizationId: req.user!.orgId }).sort({ createdAt: -1 });

      res.status(200).json({
        success: true,
        data: {
          users: users.map(toUserSummary),
          total: users.length,
        },
        timestamp: new Date().toISOString(),
        requestId: req.id,
      });
    } catch (err) {
      next(err);
    }
  }
);
