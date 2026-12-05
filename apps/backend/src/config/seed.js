/**
 * Seeds demo accounts and a sample project.  Run: npm run seed
 * Credentials are for local development only.
 */
import { Role } from '@assurance/shared';
import { connectMongo, disconnectMongo } from './connections.js';
import { User } from '../models/User.model.js';
import { Project } from '../models/Project.model.js';

export const SEED_USERS = [
  { email: 'admin@assurance.test', name: 'Demo Admin', password: 'Admin@12345', role: Role.ADMIN },
  { email: 'tester@assurance.test', name: 'Demo Tester', password: 'Tester@12345', role: Role.TESTER },
];

async function main() {
  await connectMongo();
  let admin;
  for (const u of SEED_USERS) {
    let user = await User.findOne({ email: u.email });
    if (!user) {
      user = await User.create({ email: u.email, name: u.name, role: u.role, passwordHash: await User.hashPassword(u.password) });
      console.log(`created ${u.role.padEnd(6)} ${u.email} / ${u.password}`);
    } else {
      console.log(`exists  ${u.role.padEnd(6)} ${u.email}`);
    }
    if (u.role === Role.ADMIN) admin = user;
  }
  if (!(await Project.exists({ name: 'Demo Website' }))) {
    await Project.create({
      name: 'Demo Website',
      description: 'Sample project with public, scan-friendly targets',
      createdBy: admin._id,
      targets: [
        { url: 'https://example.com/', label: 'example.com', addedBy: admin._id },
        { url: 'https://github.com/OWASP/NodeGoat', label: 'NodeGoat repo (Trivy repo scan)', addedBy: admin._id },
      ],
    });
    console.log('created project "Demo Website"');
  }
  await disconnectMongo();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
