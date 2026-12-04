# DEVCOMMON

Plateforme sociale pour développeurs : publier de courts articles techniques, les étiqueter avec des tags, les aimer, les commenter et suivre d'autres développeurs.

Projet de TP web noté (HTML, CSS, Bootstrap, JavaScript), accompagné d'une API Express et d'une base MySQL. Rendu final : janvier 2027.

## État d'avancement

| Partie | État |
|---|---|
| Front-end : 10 pages statiques (HTML, CSS, Bootstrap) | Terminé, à revoir après les maquettes |
| Base de données MySQL | Terminée |
| API Express : authentification, posts, tags, likes, commentaires, follows, profils | Terminée et testée |
| JavaScript du front-end (`layout.js`, appels `fetch`) | À venir |
| Paramètres du profil, explore, notifications | À venir |

## Stack technique

- **Front-end :** HTML5, CSS3, Bootstrap 5.3.3 (CDN), JavaScript, police DM Sans, thème sombre
- **Back-end :** Node.js 22, Express 5, mysql2, express-session, bcryptjs
- **Base de données :** MySQL 8.4 LTS
- **Outils :** VS Code, Git/GitHub, runner de tests intégré à Node (`node --test`)

## Structure du dépôt

```
DEVCOMMON/
├── frontend/
│   ├── index.html                 Page d'accueil (landing)
│   ├── pages/                     login, register, home, post, profile,
│   │                              discuss, notifications, settings, explore
│   └── css/
│       ├── base/tokens.css        Variables de design (couleurs, espacements)
│       ├── components/            shell.css (sidebar, topbar), theme.css
│       └── pages/                 Un fichier CSS par page
├── backend/
│   ├── src/
│   │   ├── server.js              Point d'entrée Express
│   │   ├── db.js                  Pool de connexions MySQL
│   │   ├── utils.js
│   │   ├── middleware/requireAuth.js
│   │   └── routes/                auth, posts, comments, users
│   ├── db/                        Scripts SQL (schéma et migrations)
│   ├── test/api.test.js           Tests d'intégration de l'API
│   └── .env.example               Modèle de configuration (sans secrets)
└── README.md
```

## Installation

### Prérequis

- Node.js 22 ou supérieur
- MySQL 8.4
- Git

### 1. Récupérer le projet

```
git clone https://github.com/momenh2004/DEVCOMMON.git
cd DEVCOMMON\backend
npm install
```

### 2. Créer la base et l'utilisateur dédié

Dans le client MySQL, connecté en `root` :

```sql
CREATE DATABASE devcommon CHARACTER SET utf8mb4;

CREATE USER 'devcommon_app'@'localhost' IDENTIFIED BY 'UN_MOT_DE_PASSE_LONG_ET_UNIQUE';
GRANT SELECT, INSERT, UPDATE, DELETE ON devcommon.* TO 'devcommon_app'@'localhost';
```

L'application n'utilise jamais `root` : `devcommon_app` ne peut ni créer ni supprimer de tables.

### 3. Charger le schéma (avec `root`)

Depuis le dossier `backend`, dans cet ordre :

```
mysql -u root -p devcommon < db/schema.sql
mysql -u root -p devcommon < db/002_tags_likes_follows.sql
mysql -u root -p devcommon < db/003_sessions.sql
```

Tables créées : `users`, `posts`, `comments` (avec `parent_id` pour les réponses), `tags`, `post_tags`, `likes`, `follows` (avec un trigger interdisant de se suivre soi-même) et `sessions`. Toutes les clés étrangères utilisent `ON DELETE CASCADE`.

### 4. Configurer l'environnement

Copie `.env.example` en `.env` dans `backend`, puis renseigne les valeurs :

| Variable | Rôle |
|---|---|
| `PORT` | Port du serveur (3000 par défaut) |
| `DB_HOST` | Hôte MySQL (`localhost`) |
| `DB_USER` | `devcommon_app` |
| `DB_PASSWORD` | Mot de passe choisi à l'étape 2 |
| `DB_NAME` | `devcommon` |
| `SESSION_SECRET` | Chaîne aléatoire longue |

Générer un secret :

```
node -p "crypto.randomBytes(32).toString('hex')"
```

Le fichier `.env` est exclu de Git (`.gitignore`) : ne le commite jamais.

## Lancer le projet

Depuis `backend` :

```
npm run dev
```

Le serveur affiche `DEVCOMMON sur http://localhost:3000`. Il sert aussi le dossier `frontend/`, donc tout tourne sur une seule origine :

- Accueil : <http://localhost:3000/>
- Pages : <http://localhost:3000/pages/login.html>, `home.html`, etc.
- Test de santé de l'API : <http://localhost:3000/api/health>

Sans redémarrage automatique : `node --env-file=.env src/server.js`.

## API

Format JSON. Les routes marquées « session » exigent d'être connecté (cookie de session) et répondent `401` sinon.

### Authentification

| Méthode | Route | Session | Description |
|---|---|---|---|
| POST | `/api/register` | non | Crée un compte (`username`, `email`, `password`) |
| POST | `/api/login` | non | Connexion (`identifier` = email ou pseudo, `password`) |
| POST | `/api/logout` | non | Détruit la session |
| GET | `/api/me` | oui | Profil de l'utilisateur connecté |

### Posts, tags et likes

| Méthode | Route | Session | Description |
|---|---|---|---|
| GET | `/api/posts` | non | Fil de posts. Paramètres : `before` (curseur), `limit` (1 à 50), `tag`, `user` |
| GET | `/api/posts/:id` | non | Un post |
| POST | `/api/posts` | oui | Crée un post (`title`, `content`, `tags`: 5 maximum) |
| DELETE | `/api/posts/:id` | oui | Supprime son propre post |
| POST | `/api/posts/:id/like` | oui | Like (idempotent) |
| DELETE | `/api/posts/:id/like` | oui | Retire le like |

La pagination fonctionne par curseur : la réponse contient `next_before`, à renvoyer en paramètre `before` pour charger la suite (`null` s'il n'y a plus rien).

### Commentaires

| Méthode | Route | Session | Description |
|---|---|---|---|
| GET | `/api/posts/:id/comments` | non | Commentaires du post, avec leurs réponses (`replies`) |
| POST | `/api/posts/:id/comments` | oui | Ajoute un commentaire (`content`, `parent_id` optionnel) |
| DELETE | `/api/comments/:id` | oui | Supprime son propre commentaire (et ses réponses) |

Un seul niveau de réponses est autorisé : on répond à un commentaire principal, jamais à une réponse.

### Utilisateurs

| Méthode | Route | Session | Description |
|---|---|---|---|
| GET | `/api/users/:username` | non | Profil public (compteurs, `followed_by_me`), sans email |
| POST | `/api/users/:username/follow` | oui | Suivre (idempotent, impossible sur soi-même) |
| DELETE | `/api/users/:username/follow` | oui | Ne plus suivre |

## Tests

Les tests d'intégration rejouent un scénario complet : inscription, connexion, posts, likes, commentaires, follows, règles de propriété et déconnexion.

1. Lance le serveur dans un premier terminal (de préférence sans `--watch`) :
   ```
   node --env-file=.env src/server.js
   ```
2. Dans un second terminal, depuis `backend` :
   ```
   npm test
   ```

Les tests écrivent dans la base `devcommon` et créent des comptes `test_*`. Pour les nettoyer, en `root` :

```sql
DELETE FROM users WHERE username LIKE 'test\_%';
```

## Sécurité

- Mots de passe hachés avec bcrypt (coût 12), jamais stockés ni renvoyés en clair
- Requêtes SQL préparées (`?`) contre les injections
- Sessions par cookie `HttpOnly` et `SameSite=Lax`, identifiant régénéré à chaque connexion
- Message de connexion identique pour un compte inconnu ou un mauvais mot de passe
- Secrets dans `.env`, exclu de Git
- Compte MySQL applicatif aux droits minimaux
- Côté front : afficher le contenu des utilisateurs avec `textContent`, jamais `innerHTML`

## Conventions de design

- Un seul bouton avec dégradé par page (bleu vers bleu foncé)
- Couleurs issues de `tokens.css` uniquement
- Espacements en multiples de 4 px
- Pas d'emoji, pas de bordure gauche décorative

## Feuille de route

- [ ] `layout.js` : sidebar et topbar partagées
- [ ] Branchement des pages par `fetch` (login et register, puis home, post, profile)
- [ ] `PATCH /api/me` pour la page Paramètres
- [ ] Explore : tags populaires, recherche d'utilisateurs
- [ ] Notifications
- [ ] `helmet` et limitation des tentatives de connexion

## Auteur

Momen, projet réalisé dans le cadre d'un TP web noté.
