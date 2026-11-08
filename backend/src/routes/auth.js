import { promisify } from 'node:util';
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { pool } from '../db.js';
import { requireAuth } from '../middleware/requireAuth.js';

const router = Router();
const COST = 12;
const DUMMY_HASH = await bcrypt.hash('mot-de-passe-factice', COST);

const USERNAME_RE = /^[A-Za-z0-9_]{3,30}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Nouvelle session à chaque connexion (anti "session fixation")
async function startSession(req, userId) {
  await promisify(req.session.regenerate.bind(req.session))();
  req.session.userId = userId;
}

router.post('/register', async (req, res) => {
  const { username = '', email = '', password = '' } = req.body ?? {};
  const u = String(username).trim();
  const e = String(email).trim().toLowerCase();
  const p = String(password);

  if (!USERNAME_RE.test(u)) {
    return res.status(400).json({ error: 'Pseudo invalide (3 à 30 caractères : lettres, chiffres, _)' });
  }
  if (e.length > 255 || !EMAIL_RE.test(e)) {
    return res.status(400).json({ error: 'Email invalide' });
  }
  if (p.length < 8 || Buffer.byteLength(p) > 72) {
    return res.status(400).json({ error: 'Mot de passe : 8 caractères minimum, 72 octets maximum' });
  }

  const hash = await bcrypt.hash(p, COST);
  try {
    const [result] = await pool.execute(
      'INSERT INTO users (username, email, password_hash) VALUES (?, ?, ?)',
      [u, e, hash]
    );
    await startSession(req, result.insertId);
    res.status(201).json({ id: result.insertId, username: u });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      const error = err.sqlMessage.includes("'users.email'")
        ? 'Email déjà utilisé'
        : 'Pseudo déjà utilisé';
      return res.status(409).json({ error });
    }
    throw err;
  }
});

router.post('/login', async (req, res) => {
  const { identifier = '', password = '' } = req.body ?? {};
  const id = String(identifier).trim();

  const [rows] = await pool.execute(
    'SELECT id, username, password_hash FROM users WHERE email = ? OR username = ? LIMIT 1',
    [id, id]
  );
  const user = rows[0];

  // On compare toujours un hash, même si l'utilisateur n'existe pas
  const ok = await bcrypt.compare(String(password), user ? user.password_hash : DUMMY_HASH);
  if (!user || !ok) {
    return res.status(401).json({ error: 'Identifiants incorrects' });
  }

  await startSession(req, user.id);
  res.json({ id: user.id, username: user.username });
});

router.post('/logout', async (req, res) => {
  await promisify(req.session.destroy.bind(req.session))();
  res.clearCookie('connect.sid');
  res.status(204).end();
});

router.get('/me', requireAuth, async (req, res) => {
  const [rows] = await pool.execute(
    'SELECT id, username, email, display_name, bio, created_at FROM users WHERE id = ?',
    [req.session.userId]
  );
  if (!rows[0]) return res.status(401).json({ error: 'Non authentifié' });
  res.json(rows[0]);
});

export default router;