/**
 * Admin CLI to create (or reset) a user when self-registration is disabled.
 *
 *   docker compose exec backend-api node src/config/create-user.js --email a@b.com --name "Alok" --role TESTER
 *   docker compose exec backend-api node src/config/create-user.js --email a@b.com --reset-password
 *
 * If --password is omitted, a random password is generated and printed once.
 */
import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import { Role } from '@assurance/shared';
import { connectMongo, disconnectMongo } from './connections.js';
import { User } from '../models/User.model.js';

const { values } = parseArgs({
  options: {
    email: { type: 'string' },
    name: { type: 'string' },
    role: { type: 'string', default: Role.TESTER },
    password: { type: 'string' },
    'reset-password': { type: 'boolean', default: false },
  },
});

function fail(msg) {
  console.error(`Error: ${msg}`);
  process.exit(1);
}

async function main() {
  const email = values.email?.trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('--email is required and must be valid');
  const role = values.role.toUpperCase();
  if (!Object.values(Role).includes(role)) fail(`--role must be one of ${Object.values(Role).join(', ')}`);
  const password = values.password ?? randomBytes(12).toString('base64url');
  if (password.length < 8) fail('password must be at least 8 characters');

  await connectMongo();
  const existing = await User.findOne({ email });
  if (existing && !values['reset-password']) fail(`${email} already exists (use --reset-password to set a new password)`);

  if (existing) {
    existing.passwordHash = await User.hashPassword(password);
    await existing.save();
    console.log(`Password reset for ${email} (${existing.role})`);
  } else {
    if (!values.name?.trim()) fail('--name is required for new users');
    await User.create({ email, name: values.name.trim(), role, passwordHash: await User.hashPassword(password) });
    console.log(`Created ${role} ${email}`);
  }
  if (!values.password) console.log(`Temporary password: ${password}\nShare it privately; they can sign in right away.`);
  await disconnectMongo();
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
