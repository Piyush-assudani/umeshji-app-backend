const bcrypt = require('bcryptjs');
const Role = require('../models/Role');
const Permission = require('../models/Permission');
const RolePermission = require('../models/RolePermission');
const User = require('../models/User');
const AppSettings = require('../models/AppSettings');
const cache = require('./cache');

const PERMS = [
  ['group', 'Community group chat'],
  ['comment', 'Comment on public posts'],
  ['create_post', 'Create or delete public posts'],
  ['create_story', 'Create or delete 24h stories'],
  ['manage_users', 'Manage users, roles, devices, and IPs'],
  ['manage_visits', 'Manage visitor/meeting CRM logs'],
  ['view_reports', 'View and moderate user reports'],
];

const ROLES = {
  admin: { desc: 'Super Administrator / Leader', perms: PERMS.map(([k]) => k) },
  manager: { desc: 'Office Manager', perms: ['group', 'comment', 'create_post', 'create_story', 'manage_visits', 'view_reports'] },
  moderator: { desc: 'Community Moderator', perms: ['group', 'comment', 'view_reports'] },
  member: { desc: 'Approved Community Member', perms: ['group', 'comment'] },
  viewer: { desc: 'Public Viewer', perms: ['comment'] },
};

async function ensureRbacAndAdmins() {
  const permDocs = {};
  for (const [key, description] of PERMS) {
    permDocs[key] = await Permission.findOneAndUpdate(
      { key }, { $setOnInsert: { key, description } }, { upsert: true, new: true }
    );
  }
  for (const [name, info] of Object.entries(ROLES)) {
    const role = await Role.findOneAndUpdate(
      { name }, { $setOnInsert: { name, description: info.desc, isSystem: true } }, { upsert: true, new: true }
    );
    for (const pKey of info.perms) {
      await RolePermission.updateOne(
        { role: role._id, permission: permDocs[pKey]._id },
        { $setOnInsert: { role: role._id, permission: permDocs[pKey]._id } },
        { upsert: true }
      );
    }
  }
  await AppSettings.updateOne(
    { key: 'notifyOnSignup' }, { $setOnInsert: { key: 'notifyOnSignup', value: true } }, { upsert: true }
  );

  // Master Admins (seeded only when MASTER_*_PASS env vars are provided)
  const masters = [
    { username: 'umeshsoni', name: 'Umesh Soni', pass: process.env.MASTER_UMESH_PASS },
    { username: 'piyushassudani', name: 'Piyush Assudani', pass: process.env.MASTER_PIYUSH_PASS },
  ];
  const fullPerms = Object.fromEntries(PERMS.map(([k]) => [k, true]));
  for (const m of masters) {
    if (!m.pass) continue;
    const existing = await User.findOne({ username: m.username }).select('_id');
    if (!existing) {
      await User.create({
        username: m.username,
        name: m.name,
        role: 'admin',
        status: 'active',
        passwordHash: await bcrypt.hash(m.pass, 11),
        permissions: fullPerms,
        consent: { acceptedAt: new Date(), policyVersion: '1.0' },
      });
    }
  }
  await cache.delPrefix('rbac:');
}

async function getRolePermissions(roleName) {
  const key = `rbac:${roleName}`;
  let perms = await cache.get(key);
  if (perms) return perms;
  const role = await Role.findOne({ name: roleName }).lean();
  if (!role) return [];
  const rows = await RolePermission.find({ role: role._id }).populate('permission', 'key').lean();
  perms = rows.map((r) => r.permission?.key).filter(Boolean);
  await cache.set(key, perms, 60);
  return perms;
}

// Roles whose members belong to the community group
const GROUP_ROLES = Object.entries(ROLES).filter(([, r]) => r.perms.includes('group')).map(([n]) => n);

module.exports = { GROUP_ROLES, PERMS, ROLES, ensureRbacAndAdmins, getRolePermissions };
