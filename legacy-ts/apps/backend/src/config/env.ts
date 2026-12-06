import dotenv from 'dotenv';
import path from 'node:path';
import { validateEnv, EnvConfig } from '@assurance/config';

// Load .env from workspace root if present, or fallback to current dir
dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

export const env: EnvConfig = validateEnv(process.env);
