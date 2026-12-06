import { describe, it, expect } from 'vitest';
import { registerSchema, loginSchema } from '../src/schemas/auth.schema.js';

describe('auth.schema', () => {
  describe('registerSchema', () => {
    it('should validate a valid registration payload', () => {
      const validPayload = {
        email: 'engineer@example.com',
        password: 'ValidPassword123',
        fullName: 'Jane Doe',
        organizationName: 'Acme Security',
      };

      const result = registerSchema.safeParse(validPayload);
      expect(result.success).toBe(true);
    });

    it('should reject invalid email', () => {
      const invalid = {
        email: 'not-an-email',
        password: 'ValidPassword123',
        fullName: 'Jane Doe',
        organizationName: 'Acme Security',
      };

      const result = registerSchema.safeParse(invalid);
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0]?.path).toContain('email');
      }
    });

    it('should reject passwords lacking uppercase or digits', () => {
      const noDigit = {
        email: 'test@example.com',
        password: 'lowercaseonlypassword',
        fullName: 'Jane Doe',
        organizationName: 'Acme Security',
      };

      const result = registerSchema.safeParse(noDigit);
      expect(result.success).toBe(false);
    });

    it('should reject passwords shorter than 8 characters', () => {
      const shortPass = {
        email: 'test@example.com',
        password: 'P1a',
        fullName: 'Jane Doe',
        organizationName: 'Acme Security',
      };

      const result = registerSchema.safeParse(shortPass);
      expect(result.success).toBe(false);
    });
  });

  describe('loginSchema', () => {
    it('should validate valid login credentials', () => {
      const result = loginSchema.safeParse({
        email: 'user@example.com',
        password: 'anyPasswordString',
      });
      expect(result.success).toBe(true);
    });

    it('should reject empty password', () => {
      const result = loginSchema.safeParse({
        email: 'user@example.com',
        password: '',
      });
      expect(result.success).toBe(false);
    });
  });
});
