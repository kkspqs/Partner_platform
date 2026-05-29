const { dealsDbPath, initDatabases, usersDbPath } = require('../src/db');

initDatabases({ reset: process.env.RESET_DB === '1' });

console.log('Test databases are ready:');
console.log(`- Deals DB: ${dealsDbPath}`);
console.log(`- Users DB: ${usersDbPath}`);
