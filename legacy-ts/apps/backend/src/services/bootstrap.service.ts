import { User } from '../models/user.model.js';
import { Organization } from '../models/org.model.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { ROLES, UserRole } from '@assurance/config';
import { RegisterInput, AuthSession } from '@assurance/shared';
import { getRedisClient } from '../db/redis.js';
import {
  ConflictError,
  AuthenticationError,
  hashPassword,
  generateAccessToken,
  generateRefreshToken,
  toUserSummary,
} from './auth.service.js';

export async function bootstrapAdmin(
  input: RegisterInput,
  providedToken?: string
): Promise<{ session: AuthSession; rawRefreshToken: string }> {
  // 1. Token protection: If a BOOTSTRAP_TOKEN is configured in the environment, enforce it strictly
  if (env.BOOTSTRAP_TOKEN && (!providedToken || providedToken !== env.BOOTSTRAP_TOKEN)) {
    logger.warn('Failed bootstrap attempt with invalid or missing bootstrap token');
    throw new AuthenticationError('Invalid or missing bootstrap authorization token.');
  }

  const redis = getRedisClient();
  const lockKey = 'lock:bootstrap_admin';
  const bootstrappedFlag = 'system:bootstrapped';

  // 2. Atomic concurrency lock via Redis (NX ensures only ONE concurrent request can proceed)
  const lockAcquired = await redis.set(lockKey, '1', 'PX', 10000, 'NX');
  if (!lockAcquired) {
    logger.warn(
      { email: input.email.toLowerCase() },
      'Concurrent bootstrap attempt rejected by distributed mutex lock'
    );
    throw new ConflictError('System is already initialized. Administrator bootstrap is permanently disabled.');
  }

  try {
    // 3. Fast-path check: has bootstrap completed in Redis?
    const alreadyBootstrapped = await redis.get(bootstrappedFlag);
    if (alreadyBootstrapped) {
      throw new ConflictError('System is already initialized. Administrator bootstrap is permanently disabled.');
    }

    // 4. Durable database check: Does ANY administrator already exist?
    const adminExists = await User.exists({ role: ROLES.ADMIN });
    if (adminExists) {
      await redis.set(bootstrappedFlag, '1');
      logger.warn(
        { email: input.email.toLowerCase() },
        'Unauthorized attempt to invoke bootstrap-admin when administrator already exists'
      );
      throw new ConflictError('System is already initialized. Administrator bootstrap is permanently disabled.');
    }

    // 5. Organization association
    const slug = input.organizationName
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');

    let org = await Organization.findOne({ slug });
    if (!org) {
      org = await Organization.create({
        name: input.organizationName,
        slug: slug || `org-${Date.now()}`,
      });
    }

    // 6. Create initial root Administrator
    const passwordHash = await hashPassword(input.password);
    const role: UserRole = ROLES.ADMIN;

    const adminUser = await User.create({
      email: input.email.toLowerCase(),
      passwordHash,
      fullName: input.fullName,
      role,
      organizationId: org._id,
      isActive: true,
    });

    // Mark permanent bootstrap completion flag in Redis
    await redis.set(bootstrappedFlag, '1');

    logger.info(
      { userId: adminUser._id.toString(), email: adminUser.email, orgId: org._id.toString() },
      'Initial system administrator bootstrapped successfully'
    );

    const access = generateAccessToken(adminUser);
    const refresh = await generateRefreshToken(adminUser._id.toString());

    return {
      session: {
        user: toUserSummary(adminUser),
        accessToken: access.token,
        expiresIn: access.expiresIn,
      },
      rawRefreshToken: refresh.token,
    };
  } finally {
    // Release the mutex lock
    await redis.del(lockKey);
  }
}
