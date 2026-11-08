import { Router } from 'express';
import { pool } from '../db.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { parseId } from '../utils.js';

const router = Router();

const TAG_RE = /^[a-z0-9+#.\-]{1,30}$/; // c++, c#, node.js, front-end...
const MAX_TAGS = 5;

// Lecture d'un post : auteur, nombre de likes, "liké par moi", tags
const POST_SELECT = `
  SELECT p.id, p.title, p.content, p.created_at,
         u.id AS author_id, u.username, u.display_name,
         (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) AS like_count,
         EXISTS(SELECT 1 FROM likes l WHERE l.post_id = p.id AND l.user_id = ?) AS liked_by_me,
         (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comment_count,
         (SELECT GROUP_CONCAT(t.name ORDER BY t.name)
            FROM post_tags pt JOIN tags t ON t.id = pt.tag_id
           WHERE pt.post_id = p.id) AS tags
    FROM posts p
    JOIN users u ON u.id = p.user_id`;

function shape(row) {
  return {
    id: row.id,
    title: row.title,
    content: row.content,
    created_at: row.created_at,
    author: { id: row.author_id, username: row.username, display_name: row.display_name },
    like_count: row.like_count,
    comment_count: row.comment_count,
    liked_by_me: Boolean(row.liked_by_me),
    tags: row.tags ? row.tags.split(',') : [],
  };
}



// GET /api/posts?before=<id>&limit=20&tag=js&user=<id>
router.get('/', async (req, res) => {
  const viewer = req.session.userId ?? 0;
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 50);

  const where = [];
  const params = [viewer];

  if (req.query.before !== undefined) {
    const before = parseId(req.query.before);
    if (!before) return res.status(400).json({ error: 'Paramètre before invalide' });
    where.push('p.id < ?');
    params.push(before);
  }
  if (req.query.user !== undefined) {
    const user = parseId(req.query.user);
    if (!user) return res.status(400).json({ error: 'Paramètre user invalide' });
    where.push('p.user_id = ?');
    params.push(user);
  }
  if (req.query.tag !== undefined) {
    where.push(`EXISTS (SELECT 1 FROM post_tags pt JOIN tags t ON t.id = pt.tag_id
                         WHERE pt.post_id = p.id AND t.name = ?)`);
    params.push(String(req.query.tag).toLowerCase());
  }

  const sql = `${POST_SELECT}
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY p.id DESC
    LIMIT ${limit + 1}`; // entier validé ci-dessus : l'interpolation est sûre ici

    const [rows] = await pool.execute(sql, params);
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  res.json({
    posts: page.map(shape),
    next_before: hasMore ? page[page.length - 1].id : null,
  });
});

// GET /api/posts/:id
router.get('/:id', async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Post introuvable' });

  const [rows] = await pool.execute(`${POST_SELECT} WHERE p.id = ?`, [req.session.userId ?? 0, id]);
  if (!rows[0]) return res.status(404).json({ error: 'Post introuvable' });
  res.json(shape(rows[0]));
});

// POST /api/posts   { title, content, tags: ["js", "express"] }
router.post('/', requireAuth, async (req, res) => {
  const { title = '', content = '', tags = [] } = req.body ?? {};
  const t = String(title).trim();
  const c = String(content).trim();

  if (t.length < 1 || t.length > 200) {
    return res.status(400).json({ error: 'Titre : 1 à 200 caractères' });
  }
  if (c.length < 1 || c.length > 10000) {
    return res.status(400).json({ error: 'Contenu : 1 à 10 000 caractères' });
  }
  if (!Array.isArray(tags)) {
    return res.status(400).json({ error: 'tags doit être une liste' });
  }
  const cleanTags = [...new Set(tags.map((x) => String(x).trim().toLowerCase()))];
  if (cleanTags.length > MAX_TAGS || !cleanTags.every((x) => TAG_RE.test(x))) {
    return res.status(400).json({ error: `Tags invalides (max ${MAX_TAGS}, 1 à 30 caractères : a-z 0-9 + # . -)` });
  }

  const conn = await pool.getConnection();
  let postId;
  try {
    await conn.beginTransaction();
    const [r] = await conn.execute(
      'INSERT INTO posts (user_id, title, content) VALUES (?, ?, ?)',
      [req.session.userId, t, c]
    );
    postId = r.insertId;
    for (const name of cleanTags) {
      // Crée le tag s'il n'existe pas ; insertId vaut l'id du tag dans les deux cas
      const [tag] = await conn.execute(
        'INSERT INTO tags (name) VALUES (?) ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)',
        [name]
      );
      await conn.execute('INSERT INTO post_tags (post_id, tag_id) VALUES (?, ?)', [postId, tag.insertId]);
    }
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }

  const [rows] = await pool.execute(`${POST_SELECT} WHERE p.id = ?`, [req.session.userId, postId]);
  res.status(201).json(shape(rows[0]));
});

// DELETE /api/posts/:id  (auteur uniquement)
router.delete('/:id', requireAuth, async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Post introuvable' });

  const [result] = await pool.execute('DELETE FROM posts WHERE id = ? AND user_id = ?', [id, req.session.userId]);
  if (result.affectedRows === 0) return res.status(404).json({ error: 'Post introuvable' });
  res.status(204).end();
});

// POST /api/posts/:id/like  et  DELETE /api/posts/:id/like  (idempotents)
async function likeCount(postId) {
  const [rows] = await pool.execute('SELECT COUNT(*) AS n FROM likes WHERE post_id = ?', [postId]);
  return rows[0].n;
}

router.post('/:id/like', requireAuth, async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Post introuvable' });
  try {
    await pool.execute(
      'INSERT INTO likes (user_id, post_id) VALUES (?, ?) ON DUPLICATE KEY UPDATE user_id = user_id',
      [req.session.userId, id]
    );
  } catch (err) {
    if (err.code === 'ER_NO_REFERENCED_ROW_2') return res.status(404).json({ error: 'Post introuvable' });
    throw err;
  }
  res.json({ liked: true, like_count: await likeCount(id) });
});

router.delete('/:id/like', requireAuth, async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Post introuvable' });
  await pool.execute('DELETE FROM likes WHERE user_id = ? AND post_id = ?', [req.session.userId, id]);
  res.json({ liked: false, like_count: await likeCount(id) });
});

export default router;