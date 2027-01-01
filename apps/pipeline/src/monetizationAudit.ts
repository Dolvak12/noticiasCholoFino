import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditMonetizationInventory } from './editorial/monetizationAudit.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');

console.log(JSON.stringify(auditMonetizationInventory(REPO_ROOT), null, 2));
