import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditEditorialAgentBoard } from './editorial/editorialAgentBoard.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');

const report = auditEditorialAgentBoard(REPO_ROOT);
console.log(JSON.stringify(report, null, 2));
