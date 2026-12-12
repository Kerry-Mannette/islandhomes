import bcrypt from 'bcryptjs';
import { connectDatabase } from '../config/database.js';
import { User } from '../models/User.js';

const name = process.env.ADMIN_NAME;
const email = process.env.ADMIN_EMAIL;
const password = process.env.ADMIN_PASSWORD;
const manager = {
  name: process.env.MANAGER_NAME,
  email: process.env.MANAGER_EMAIL,
  password: process.env.MANAGER_PASSWORD
};

if (!name || !email || !password || password.length < 12) {
  console.error('Set ADMIN_NAME, ADMIN_EMAIL and an ADMIN_PASSWORD of at least 12 characters before seeding.');
  process.exit(1);
}
if (Object.values(manager).some(Boolean)
  && (!manager.name || !manager.email || !manager.password || manager.password.length < 12)) {
  console.error('Set all MANAGER_NAME, MANAGER_EMAIL and MANAGER_PASSWORD values (password at least 12 characters), or leave all unset.');
  process.exit(1);
}

try {
  await connectDatabase();
  const accounts = [{ name, email, password, role: 'admin' }];
  if (manager.name) accounts.push({ ...manager, role: 'landlord' });
  for (const account of accounts) {
    const normalizedEmail = account.email.toLowerCase();
    const existing = await User.findOne({ email: normalizedEmail });
    if (existing && existing.role !== account.role) {
      throw new Error(`${account.email} already belongs to a non-${account.role} account; choose a different email`);
    }
    if (!existing) {
      const passwordHash = await bcrypt.hash(account.password, 12);
      await User.create({
        name: account.name,
        email: normalizedEmail,
        passwordHash,
        role: account.role,
        isActive: true
      });
    }
  }
  console.log(`Seed accounts are ready: ${accounts.map(({ email: accountEmail }) => accountEmail.toLowerCase()).join(', ')}`);
} catch (error) {
  console.error('Unable to seed admin account:', error.message);
  process.exitCode = 1;
} finally {
  const mongoose = await import('mongoose');
  await mongoose.default.disconnect();
}
