import argon2 from 'argon2';
import jwt from 'jsonwebtoken';
import { randomUUID, createHash } from 'node:crypto';
import { env } from '../config/env.js';
import { User, IUser } from '../models/user.model.js';
import { Organization } from '../models/org.model.js';
import { getRedisClient } from '../db/redis.js';
import {
  RegisterInput,
  LoginInput,
  UserSummary,
  AuthSession,
  JwtAccessTokenPayload,
  JwtRefreshTokenPayload,
} from '@assurance/shared';
import { ROLES, UserRole } from '@assurance/config';
import { logger } from '../config/logger.js';

export class AuthenticationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthenticationError';
  }
}

export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConflictError';
  }
}

function parseExpirySeconds(expiryStr: string): number {
  if (expiryStr.endsWith('m')) {
    return parseInt(expiryStr, 10) * 60;
  }
  if (expiryStr.endsWith('h')) {
    return parseInt(expiryStr, 10) * 3600;
  }
  if (expiryStr.endsWith('d')) {
    return parseInt(expiryStr, 10) * 86400;
  }
  return parseInt(expiryStr, 10) || 900;
}

export function toUserSummary(user: IUser): UserSummary {
  return {
    id: user._id.toString(),
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    organizationId: user.organizationId.toString(),
    isActive: user.isActive,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  };
}

export async function hashPassword(plainText: string): Promise<string> {
  return argon2.hash(plainText, {
    type: argon2.argon2id,
    memoryCost: 19456, // 19 MiB
    timeCost: 2,
    parallelism: 1,
  });
}

export async function verifyPassword(hash: string, plainText: string): Promise<boolean> {
  return argon2.verify(hash, plainText);
}

export function generateAccessToken(user: IUser): { token: string; expiresIn: number } {
  const expiresInSeconds = parseExpirySeconds(env.JWT_ACCESS_EXPIRES_IN);
  const payload: JwtAccessTokenPayload = {
    sub: user._id.toString(),
    email: user.email,
    role: user.role,
    orgId: user.organizationId.toString(),
  };

  const token = jwt.sign(payload, env.JWT_ACCESS_SECRET, {
    expiresIn: expiresInSeconds,
  });

  return { token, expiresIn: expiresInSeconds };
}

export async function generateRefreshToken(userId: string): Promise<{ token: string; expiresIn: number }> {
  const expiresInSeconds = parseExpirySeconds(env.JWT_REFRESH_EXPIRES_IN);
  const tokenId = randomUUID();

  const payload: JwtRefreshTokenPayload = {
    sub: userId,
    tokenId,
  };

  const token = jwt.sign(payload, env.JWT_REFRESH_SECRET, {
    expiresIn: expiresInSeconds,
  });

  const redis = getRedisClient();
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const redisKey = `rt:${userId}:${tokenId}`;
  const userTokensKey = `rt_set:${userId}`;

  // Store hashed refresh token and index in user active tokens set
  await redis.set(redisKey, tokenHash, 'EX', expiresInSeconds);
  await redis.sadd(userTokensKey, tokenId);
  await redis.expire(userTokensKey, expiresInSeconds);

  return { token, expiresIn: expiresInSeconds };
}

export async function registerUser(input: RegisterInput): Promise<{ session: AuthSession; rawRefreshToken: string }> {
  const existingUser = await User.findOne({ email: input.email.toLowerCase() });
  if (existingUser) {
    throw new ConflictError('User with this email already exists.');
  }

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

  const passwordHash = await hashPassword(input.password);
  
  // Hardened security rule: Public registration ALWAYS assigns least-privileged role VIEWER.
  // Administrative privileges cannot be obtained via public registration.
  const role: UserRole = ROLES.VIEWER;

  const newUser = await User.create({
    email: input.email.toLowerCase(),
    passwordHash,
    fullName: input.fullName,
    role,
    organizationId: org._id,
    isActive: true,
  });

  const access = generateAccessToken(newUser);
  const refresh = await generateRefreshToken(newUser._id.toString());

  return {
    session: {
      user: toUserSummary(newUser),
      accessToken: access.token,
      expiresIn: access.expiresIn,
    },
    rawRefreshToken: refresh.token,
  };
}

export async function loginUser(input: LoginInput): Promise<{ session: AuthSession; rawRefreshToken: string }> {
  const user = await User.findOne({ email: input.email.toLowerCase() }).select('+passwordHash');
  if (!user) {
    throw new AuthenticationError('Invalid email or password.');
  }

  if (!user.isActive) {
    throw new AuthenticationError('Account is disabled. Please contact your administrator.');
  }

  const isValidPassword = await verifyPassword(user.passwordHash, input.password);
  if (!isValidPassword) {
    throw new AuthenticationError('Invalid email or password.');
  }

  const access = generateAccessToken(user);
  const refresh = await generateRefreshToken(user._id.toString());

  return {
    session: {
      user: toUserSummary(user),
      accessToken: access.token,
      expiresIn: access.expiresIn,
    },
    rawRefreshToken: refresh.token,
  };
}

/**
 * Concurrency-safe refresh token rotation.
 * Employs a distributed mutex and a 15-second grace cache to handle concurrent requests
 * (e.g. multi-tab bursts or React StrictMode) without falsely revoking user sessions,
 * while maintaining strict replay attack invalidation for unauthorized reuse.
 */
export async function rotateRefreshToken(
  rawOldRefreshToken: string
): Promise<{ session: AuthSession; rawRefreshToken: string }> {
  let decoded: JwtRefreshTokenPayload;
  try {
    decoded = jwt.verify(rawOldRefreshToken, env.JWT_REFRESH_SECRET) as JwtRefreshTokenPayload;
  } catch {
    throw new AuthenticationError('Invalid or expired refresh token.');
  }

  const { sub: userId, tokenId } = decoded;
  const redis = getRedisClient();
  const redisKey = `rt:${userId}:${tokenId}`;
  const rotatedGraceKey = `rt_rot:${userId}:${tokenId}`;
  const userTokensKey = `rt_set:${userId}`;
  const lockKey = `rt_lock:${userId}:${tokenId}`;

  // Acquire concurrency lock (3-second TTL)
  const lockAcquired = await redis.set(lockKey, '1', 'PX', 3000, 'NX');

  if (!lockAcquired) {
    // Another concurrent request is currently rotating this token.
    // Wait briefly and check the grace cache.
    await new Promise((resolve) => setTimeout(resolve, 150));
    const cachedSessionJson = await redis.get(rotatedGraceKey);
    if (cachedSessionJson) {
      return JSON.parse(cachedSessionJson);
    }
    // Retry once more
    await new Promise((resolve) => setTimeout(resolve, 150));
    const retryCached = await redis.get(rotatedGraceKey);
    if (retryCached) {
      return JSON.parse(retryCached);
    }
  }

  try {
    const storedHash = await redis.get(redisKey);

    if (storedHash) {
      // Valid primary token: perform rotation
      await redis.del(redisKey);
      await redis.srem(userTokensKey, tokenId);

      const user = await User.findById(userId);
      if (!user || !user.isActive) {
        throw new AuthenticationError('User account not found or disabled.');
      }

      const access = generateAccessToken(user);
      const newRefresh = await generateRefreshToken(user._id.toString());

      const result = {
        session: {
          user: toUserSummary(user),
          accessToken: access.token,
          expiresIn: access.expiresIn,
        },
        rawRefreshToken: newRefresh.token,
      };

      // Store in grace cache for 15 seconds to safely serve concurrent bursts
      await redis.set(rotatedGraceKey, JSON.stringify(result), 'EX', 15);

      return result;
    }

    // Key was not in primary storage. Check the grace cache for concurrent tab rotation.
    const graceCacheJson = await redis.get(rotatedGraceKey);
    if (graceCacheJson) {
      return JSON.parse(graceCacheJson);
    }

    // Replay attack detection: Token is not in active storage AND not in grace cache.
    // An attacker is attempting to reuse an already rotated or revoked token.
    logger.warn({ userId, tokenId }, 'Detected reused or revoked refresh token! Revoking all sessions for user.');
    
    // Invalidate all active sessions for this user using indexed set
    const activeTokenIds = await redis.smembers(userTokensKey);
    for (const tid of activeTokenIds) {
      await redis.del(`rt:${userId}:${tid}`);
    }
    await redis.del(userTokensKey);

    throw new AuthenticationError('Revoked session token detected. Please log in again.');
  } finally {
    if (lockAcquired) {
      await redis.del(lockKey);
    }
  }
}

export async function revokeRefreshToken(rawRefreshToken: string): Promise<void> {
  try {
    const decoded = jwt.verify(rawRefreshToken, env.JWT_REFRESH_SECRET) as JwtRefreshTokenPayload;
    const redis = getRedisClient();
    await redis.del(`rt:${decoded.sub}:${decoded.tokenId}`);
    await redis.del(`rt_rot:${decoded.sub}:${decoded.tokenId}`);
    await redis.srem(`rt_set:${decoded.sub}`, decoded.tokenId);
  } catch {
    // Graceful no-op on malformed or already expired tokens
  }
}
