// Database seed script for core administrator and property-manager accounts.
import bcrypt from 'bcryptjs';
import dns from 'node:dns';
import { connectDatabase } from '../config/database.js';
import { User } from '../models/User.js';

const accounts = [
  { name: 'Island Homes Admin', email: 'admin@islandhomes.com', role: 'admin', passwordVariables: ['ADMIN_PASSWORD'] },
  { name: 'Manager 1', email: 'manager1@islandhomes.com', phone: '1868-123-4567', role: 'landlord', passwordVariables: ['MANAGER1_PASSWORD', 'MANAGER_PASSWORD'] },
  { name: 'Manager 2', email: 'manager2@islandhomes.com', phone: '1868-123-4567', role: 'landlord', passwordVariables: ['MANAGER2_PASSWORD', 'MANAGER_PASSWORD'] }
];

function getPassword(account) {
  return process.env.SEED_INITIAL_PASSWORD
    || account.passwordVariables.map((key) => process.env[key]).find(Boolean);
}

try {
  const dnsServers = process.env.MONGODB_DNS_SERVERS?.split(',').map((server) => server.trim()).filter(Boolean);
  if (dnsServers?.length) dns.setServers(dnsServers);

  await connectDatabase();
  const accountsToCreate = [];
  for (const account of accounts) {
    const normalizedEmail = account.email.toLowerCase();
    const existing = await User.findOne({ email: normalizedEmail });
    if (existing && existing.role !== account.role) {
      throw new Error(`${account.email} already belongs to a non-${account.role} account; choose a different email`);
    }
    if (!existing) {
      const password = getPassword(account);
      if (!password || password.length < 12) {
        throw new Error(`Set SEED_INITIAL_PASSWORD or a password of at least 12 characters for ${account.email}.`);
      }
      accountsToCreate.push({
        name: account.name,
        email: normalizedEmail,
        phone: account.phone,
        passwordHash: await bcrypt.hash(password, 12),
        role: account.role,
        isActive: true
      });
    }
  }
  if (accountsToCreate.length) await User.insertMany(accountsToCreate);
  console.log(`Seed accounts are ready: ${accounts.map(({ email }) => email).join(', ')}`);
} catch (error) {
  console.error('Unable to seed accounts:', error.message);
  process.exitCode = 1;
} finally {
  const mongoose = await import('mongoose');
  await mongoose.default.disconnect();
}
// Database seed script for core administrator and property-manager accounts.
