const crypto = require('crypto');
const password = 'Cholofino2026.';
const hash = crypto.createHash('sha256').update(password).digest('hex');
console.log(hash);
