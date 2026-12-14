import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import session from 'express-session';
import MySQLStoreFactory from 'express-mysql-session';
import { pool } from './db.js';
import authRouter from './routes/auth.js';
import postsRouter from './routes/posts.js';
import commentsRouter from './routes/comments.js';
import usersRouter from './routes/users.js';

const MySQLStore = MySQLStoreFactory(session);
const sessionStore = new MySQLStore({ createDatabaseTable: false }, pool);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isProduction = process.env.NODE_ENV === 'production';

const app = express();

// Vercel place un proxy HTTPS devant l'application
if (isProduction) app.set('trust proxy', 1);

app.use(express.json());
app.use(session({
  store: sessionStore,
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProduction,
    maxAge: 1000 * 60 * 60 * 24 * 7, // 7 jours
  },
}));

// En local uniquement : sur Vercel, le dossier public/ est servi directement
app.use(express.static(path.join(__dirname, '../public')));

app.get('/api/health', async (req, res) => {
  const [rows] = await pool.query('SELECT 1 AS ok');
  res.json({ db: rows[0].ok === 1 });
});

app.use('/api', authRouter);
app.use('/api/posts', postsRouter);
app.use('/api', commentsRouter);
app.use('/api/users', usersRouter);

app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'JSON invalide' });
  }
  console.error(err);
  res.status(500).json({ error: 'Erreur serveur' });
});

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`DEVCOMMON sur http://localhost:${port}`));

export default app;
