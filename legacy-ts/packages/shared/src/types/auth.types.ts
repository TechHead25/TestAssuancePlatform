import { UserRole } from '@assurance/config';

export interface UserSummary {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  organizationId: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AuthSession {
  user: UserSummary;
  accessToken: string;
  expiresIn: number;
}

export interface JwtAccessTokenPayload {
  sub: string; // userId
  email: string;
  role: UserRole;
  orgId: string;
  iat?: number;
  exp?: number;
}

export interface JwtRefreshTokenPayload {
  sub: string;
  tokenId: string; // unique UUID stored in Redis
  iat?: number;
  exp?: number;
}
