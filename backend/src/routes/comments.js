import { Router } from 'express';
import { pool } from '../db.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { parseId } from '../utils.js';

const router = Router();

const COMMENT_SELECT = `
  SELECT c.id, c.post_id, c.parent_id, c.content, c.created_at,
         u.id AS author_id, u.username, u.display_name
    FROM comments c
    JOIN users u ON u.id = c.user_id`;

function shape(row) {
  return {
    id: row.id,
    post_id: row.post_id,
    parent_id: row.parent_id,
    content: row.content,
    created_at: row.created_at,
    author: { id: row.author_id, username: row.username, display_name: row.display_name },
  };
}

// GET /api/posts/:id/comments  -> commentaires principaux, chacun avec sa liste "replies"
router.get('/posts/:id/comments', async (req, res) => {
  const postId = parseId(req.params.id);
  if (!postId) return res.status(404).json({ error: 'Post introuvable' });

  const [posts] = await pool.execute('SELECT 1 FROM posts WHERE id = ?', [postId]);
  if (!posts[0]) return res.status(404).json({ error: 'Post introuvable' });

  const [rows] = await pool.execute(
    `${COMMENT_SELECT} WHERE c.post_id = ? ORDER BY c.id ASC LIMIT 500`,
    [postId]
  );

  const top = [];
  const byId = new Map();
  for (const row of rows) {
    const c = shape(row);
    if (c.parent_id === null) {
      c.replies = [];
      byId.set(c.id, c);
      top.push(c);
    } else {
      byId.get(c.parent_id)?.replies.push(c);
    }
  }
  res.json({ comments: top });
});

// POST /api/posts/:id/comments   { content, parent_id? }
router.post('/posts/:id/comments', requireAuth, async (req, res) => {
  const postId = parseId(req.params.id);
  if (!postId) return res.status(404).json({ error: 'Post introuvable' });

  const content = String(req.body?.content ?? '').trim();
  if (content.length < 1 || content.length > 2000) {
    return res.status(400).json({ error: 'Commentaire : 1 à 2 000 caractères' });
  }

  let parentId = null;
  const rawParent = req.body?.parent_id;
  if (rawParent !== undefined && rawParent !== null) {
    parentId = parseId(rawParent);
    if (!parentId) return res.status(400).json({ error: 'parent_id invalide' });
  }

  const [posts] = await pool.execute('SELECT 1 FROM posts WHERE id = ?', [postId]);
  if (!posts[0]) return res.status(404).json({ error: 'Post introuvable' });

  if (parentId) {
    const [parents] = await pool.execute('SELECT post_id, parent_id FROM comments WHERE id = ?', [parentId]);
    const parent = parents[0];
    if (!parent || parent.post_id !== postId) {
      return res.status(400).json({ error: 'Commentaire parent introuvable pour ce post' });
    }
    if (parent.parent_id !== null) {
      return res.status(400).json({ error: 'On ne peut répondre qu’à un commentaire principal' });
    }
  }

  let insertId;
  try {
    const [r] = await pool.execute(
      'INSERT INTO comments (post_id, user_id, parent_id, content) VALUES (?, ?, ?, ?)',
      [postId, req.session.userId, parentId, content]
    );
    insertId = r.insertId;
  } catch (err) {
    // le post ou le parent a été supprimé entre la vérification et l'insertion
    if (err.code === 'ER_NO_REFERENCED_ROW_2') {
      return res.status(404).json({ error: 'Post ou commentaire supprimé' });
    }
    throw err;
  }

  const [rows] = await pool.execute(`${COMMENT_SELECT} WHERE c.id = ?`, [insertId]);
  res.status(201).json(shape(rows[0]));
});

// DELETE /api/comments/:id  (auteur uniquement)
router.delete('/comments/:id', requireAuth, async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Commentaire introuvable' });

  const [result] = await pool.execute('DELETE FROM comments WHERE id = ? AND user_id = ?', [id, req.session.userId]);
  if (result.affectedRows === 0) return res.status(404).json({ error: 'Commentaire introuvable' });
  res.status(204).end();
});

export default router;