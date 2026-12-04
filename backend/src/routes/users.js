import { Router } from 'express';
import { pool } from '../db.js';
import { requireAuth } from '../middleware/requireAuth.js';

const router = Router();
const USERNAME_RE = /^[A-Za-z0-9_]{3,30}$/;

async function findUser(username) {
  if (!USERNAME_RE.test(username)) return null;
  const [rows] = await pool.execute(
    'SELECT id, username, display_name, bio, created_at FROM users WHERE username = ?',
    [username]
  );
  return rows[0] ?? null;
}

async function followerCount(userId) {
  const [rows] = await pool.execute('SELECT COUNT(*) AS n FROM follows WHERE followed_id = ?', [userId]);
  return rows[0].n;
}

// GET /api/users/:username  -> profil public (pas d'email)
router.get('/:username', async (req, res) => {
  const user = await findUser(req.params.username);
  if (!user) return res.status(404).json({ error: 'Utilisateur introuvable' });

  const viewer = req.session.userId ?? 0;
  const [rows] = await pool.execute(
    `SELECT
       (SELECT COUNT(*) FROM posts   WHERE user_id = ?)     AS post_count,
       (SELECT COUNT(*) FROM follows WHERE followed_id = ?) AS follower_count,
       (SELECT COUNT(*) FROM follows WHERE follower_id = ?) AS following_count,
       EXISTS(SELECT 1 FROM follows WHERE follower_id = ? AND followed_id = ?) AS followed_by_me`,
    [user.id, user.id, user.id, viewer, user.id]
  );
  const stats = rows[0];
  res.json({ ...user, ...stats, followed_by_me: Boolean(stats.followed_by_me) });
});

// POST /api/users/:username/follow  et  DELETE (idempotents)
router.post('/:username/follow', requireAuth, async (req, res) => {
  const target = await findUser(req.params.username);
  if (!target) return res.status(404).json({ error: 'Utilisateur introuvable' });
  if (target.id === req.session.userId) {
    return res.status(400).json({ error: 'Tu ne peux pas te suivre toi-même' });
  }
  try {
    await pool.execute(
      `INSERT INTO follows (follower_id, followed_id) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE follower_id = follower_id`,
      [req.session.userId, target.id]
    );
  } catch (err) {
    if (err.code === 'ER_NO_REFERENCED_ROW_2') return res.status(404).json({ error: 'Utilisateur introuvable' });
    throw err;
  }
  res.json({ following: true, follower_count: await followerCount(target.id) });
});

router.delete('/:username/follow', requireAuth, async (req, res) => {
  const target = await findUser(req.params.username);
  if (!target) return res.status(404).json({ error: 'Utilisateur introuvable' });
  await pool.execute('DELETE FROM follows WHERE follower_id = ? AND followed_id = ?', [req.session.userId, target.id]);
  res.json({ following: false, follower_count: await followerCount(target.id) });
});

export default router;