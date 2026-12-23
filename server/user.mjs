// node server/user.mjs add <name> [--admin]   |   node server/user.mjs password <name>
// The password is read from standard input, so it never shows up in the process list.
import path from 'node:path';
import { openDb } from './db.mjs';
import { hashPassword, validateCredentials } from './auth.mjs';

const [cmd, username, flag] = process.argv.slice(2);
let password = '';
for await (const c of process.stdin) password += c;
password = password.replace(/\r?\n$/, '');
const db = openDb(path.join(process.env.DATA_DIR || './data', 'okuma.db'));
try {
  validateCredentials(username, password);
  const pass = await hashPassword(password);
  if (cmd === 'add') db.run('INSERT INTO users(username, pass, is_admin, created) VALUES(?,?,?,?)', username, pass, flag === '--admin' ? 1 : 0, Date.now());
  else if (cmd === 'password') {
    const r = db.run('UPDATE users SET pass = ? WHERE username = ?', pass, username);
    if (!r.changes) throw new Error('No such user.');
    db.run('DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE username = ?)', username);
  } else throw new Error('Unknown command.');
  console.log('ok');
} catch (e) { console.error(e.message); process.exitCode = 1; }
