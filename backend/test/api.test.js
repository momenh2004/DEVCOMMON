import test from 'node:test';
import assert from 'node:assert/strict';

const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
const run = Date.now().toString(36);
const A = { username: `test_a_${run}`, email: `test_a_${run}@example.com`, password: 'motdepasse123' };
const B = { username: `test_b_${run}`, email: `test_b_${run}@example.com`, password: 'motdepasse123' };

async function api(method, path, { body, cookie } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data, cookie: res.headers.getSetCookie?.()[0]?.split(';')[0] };
}

let cookieA, cookieB, postId, commentId, replyId;

test('health: server reaches MySQL', async () => {
  const r = await api('GET', '/api/health');
  assert.equal(r.status, 200);
  assert.equal(r.data.db, true);
});

test('register A, duplicate rejected', async () => {
  const r = await api('POST', '/api/register', { body: A });
  assert.equal(r.status, 201);
  cookieA = r.cookie;
  const dup = await api('POST', '/api/register', { body: A });
  assert.equal(dup.status, 409);
});

test('me: 401 without cookie, 200 with cookie, no password_hash leaked', async () => {
  assert.equal((await api('GET', '/api/me')).status, 401);
  const r = await api('GET', '/api/me', { cookie: cookieA });
  assert.equal(r.status, 200);
  assert.equal(r.data.username, A.username);
  assert.equal('password_hash' in r.data, false);
});

test('login: wrong password 401, right password 200', async () => {
  const bad = await api('POST', '/api/login', { body: { identifier: A.username, password: 'faux' } });
  assert.equal(bad.status, 401);
  const ok = await api('POST', '/api/login', { body: { identifier: A.email, password: A.password } });
  assert.equal(ok.status, 200);
  cookieA = ok.cookie;
});

test('create post with tags, requires auth', async () => {
  const body = { title: 'Test post', content: 'Hello', tags: ['js', 'express'] };
  assert.equal((await api('POST', '/api/posts', { body })).status, 401);
  const r = await api('POST', '/api/posts', { body, cookie: cookieA });
  assert.equal(r.status, 201);
  assert.deepEqual(r.data.tags, ['express', 'js']);
  postId = r.data.id;
});

test('list and tag filter', async () => {
  const r = await api('GET', `/api/posts?user=${(await api('GET', '/api/me', { cookie: cookieA })).data.id}&tag=js`);
  assert.equal(r.status, 200);
  assert.ok(r.data.posts.some((p) => p.id === postId));
});

test('like is idempotent and reversible', async () => {
  const l1 = await api('POST', `/api/posts/${postId}/like`, { cookie: cookieA });
  const l2 = await api('POST', `/api/posts/${postId}/like`, { cookie: cookieA });
  assert.equal(l1.data.like_count, 1);
  assert.equal(l2.data.like_count, 1);
  const un = await api('DELETE', `/api/posts/${postId}/like`, { cookie: cookieA });
  assert.equal(un.data.like_count, 0);
});

test('comments: one reply level, cascade on delete', async () => {
  const c = await api('POST', `/api/posts/${postId}/comments`, { body: { content: 'Top' }, cookie: cookieA });
  assert.equal(c.status, 201);
  commentId = c.data.id;
  const r = await api('POST', `/api/posts/${postId}/comments`, { body: { content: 'Reply', parent_id: commentId }, cookie: cookieA });
  assert.equal(r.status, 201);
  replyId = r.data.id;
  const nested = await api('POST', `/api/posts/${postId}/comments`, { body: { content: 'Nope', parent_id: replyId }, cookie: cookieA });
  assert.equal(nested.status, 400);

  const list = await api('GET', `/api/posts/${postId}/comments`);
  assert.equal(list.data.comments[0].replies.length, 1);
  assert.equal((await api('GET', `/api/posts/${postId}`)).data.comment_count, 2);

  assert.equal((await api('DELETE', `/api/comments/${commentId}`, { cookie: cookieA })).status, 204);
  assert.deepEqual((await api('GET', `/api/posts/${postId}/comments`)).data.comments, []);
});

test('follows and ownership rules (second user B)', async () => {
  const reg = await api('POST', '/api/register', { body: B });
  assert.equal(reg.status, 201);
  cookieB = reg.cookie;

  const f = await api('POST', `/api/users/${A.username}/follow`, { cookie: cookieB });
  assert.equal(f.status, 200);
  assert.equal(f.data.follower_count, 1);
  assert.equal((await api('POST', `/api/users/${A.username}/follow`, { cookie: cookieA })).status, 400);

  const profile = await api('GET', `/api/users/${A.username}`, { cookie: cookieB });
  assert.equal(profile.data.followed_by_me, true);
  assert.equal('email' in profile.data, false);

  assert.equal((await api('DELETE', `/api/posts/${postId}`, { cookie: cookieB })).status, 404);
  assert.equal((await api('DELETE', `/api/users/${A.username}/follow`, { cookie: cookieB })).data.follower_count, 0);
});

test('owner deletes post, then 404; logout kills the session', async () => {
  assert.equal((await api('DELETE', `/api/posts/${postId}`, { cookie: cookieA })).status, 204);
  assert.equal((await api('DELETE', `/api/posts/${postId}`, { cookie: cookieA })).status, 404);
  assert.equal((await api('POST', '/api/logout', { cookie: cookieA })).status, 204);
  assert.equal((await api('GET', '/api/me', { cookie: cookieA })).status, 401);
});