import { connectMongo, disconnectMongo } from '../db/mongo.js';
import { bootstrapAdmin } from '../services/bootstrap.service.js';
import { logger } from '../config/logger.js';
import { registerSchema } from '@assurance/shared';

async function runCliBootstrap() {
  try {
    await connectMongo();

    const email = process.env.BOOTSTRAP_ADMIN_EMAIL || process.argv[2];
    const password = process.env.BOOTSTRAP_ADMIN_PASSWORD || process.argv[3];
    const fullName = process.env.BOOTSTRAP_ADMIN_NAME || process.argv[4] || 'System Administrator';
    const organizationName = process.env.BOOTSTRAP_ADMIN_ORG || process.argv[5] || 'Primary Organization';
    const bootstrapToken = process.env.BOOTSTRAP_TOKEN || process.argv[6];

    if (!email || !password) {
      console.error('Usage: tsx src/scripts/bootstrap-admin.ts <email> <password> [fullName] [organizationName] [bootstrapToken]');
      console.error('Or set environment variables: BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_PASSWORD');
      process.exit(1);
    }

    const validated = registerSchema.parse({
      email,
      password,
      fullName,
      organizationName,
    });

    const result = await bootstrapAdmin(validated, bootstrapToken);
    console.log('Administrator account initialized successfully:');
    console.log(`- ID: ${result.session.user.id}`);
    console.log(`- Email: ${result.session.user.email}`);
    console.log(`- Role: ${result.session.user.role}`);
    console.log(`- Organization: ${result.session.user.organizationId}`);

    await disconnectMongo();
    process.exit(0);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error({ err }, `Bootstrap failed: ${message}`);
    console.error(`ERROR: ${message}`);
    await disconnectMongo();
    process.exit(1);
  }
}

runCliBootstrap();
