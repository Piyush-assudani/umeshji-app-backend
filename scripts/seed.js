// Seeds RBAC Roles, Permissions, Role_Permissions, and Master Admins
require('dotenv').config();
const { connectDb } = require('../src/config/db');
const { ensureRbacAndAdmins } = require('../src/services/rbac');

(async () => {
  await connectDb();
  await ensureRbacAndAdmins();
  console.log('RBAC and Master Admins (umeshsoni, piyushassudani) ready.');
  process.exit(0);
})();
