import { z } from 'zod';
import { ROLES } from '@assurance/config';

export const registerSchema = z.object({
  email: z
    .string()
    .trim()
    .email({ message: 'Must be a valid email address' })
    .max(255),
  password: z
    .string()
    .min(8, { message: 'Password must be at least 8 characters long' })
    .max(128)
    .regex(/[A-Z]/, { message: 'Password must contain at least one uppercase letter' })
    .regex(/[a-z]/, { message: 'Password must contain at least one lowercase letter' })
    .regex(/[0-9]/, { message: 'Password must contain at least one numeric digit' }),
  fullName: z
    .string()
    .trim()
    .min(2, { message: 'Full name must be at least 2 characters' })
    .max(100),
  organizationName: z
    .string()
    .trim()
    .min(2, { message: 'Organization name must be at least 2 characters' })
    .max(100),
});

export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: z.string().trim().email({ message: 'Must be a valid email address' }),
  password: z.string().min(1, { message: 'Password is required' }),
});

export type LoginInput = z.infer<typeof loginSchema>;

export const roleEnumSchema = z.enum([
  ROLES.ADMIN,
  ROLES.ENGINEER,
  ROLES.AUDITOR,
  ROLES.VIEWER,
]);
