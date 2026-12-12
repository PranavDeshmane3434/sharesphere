jest.mock('../src/services/storage.service', () => ({
  buildObjectKey: (userId, uploadId, filename) => `uploads/${userId}/${uploadId}/${filename}`,
  getPresignedPutUrl: jest.fn().mockResolvedValue('https://fake-put.test'),
  getPresignedGetUrl: jest.fn().mockResolvedValue('https://fake-signed-url.test'),
  headObject: jest.fn().mockResolvedValue({ exists: true, sizeBytes: 1234 }),
}));

const request = require('supertest');
const app = require('../src/app');
const jwt = require('jsonwebtoken');
const { jwtSecret } = require('../src/config/env');
const { cleanDb, createUser, prisma } = require('./helpers');

function tokenFor(user) {
  return jwt.sign({ userId: user.id, role: user.role }, jwtSecret, { expiresIn: '1h' });
}

function authed(method, path, who) {
  return request(app)[method](path).set('Authorization', `Bearer ${tokenFor(who)}`);
}

let uploader, buyer, other;

async function makeResource(owner, uploadId, title, extra = {}) {
  return prisma.resource.create({
    data: {
      uploadId,
      uploaderId: owner.id,
      title,
      type: 'PDF',
      category: 'NOTES',
      sizeBytes: 1024,
      objectKey: `uploads/${owner.id}/${uploadId}.pdf`,
      ...extra,
    },
  });
}

beforeEach(async () => {
  await cleanDb();
  uploader = await createUser({ credits: 5 });
  buyer = await createUser({ credits: 5 });
  other = await createUser({ credits: 5 });
});

afterAll(async () => { await prisma.$disconnect(); });

describe('Free re-download once paid', () => {
  test('first download charges 2 credits; re-downloading is free and does not add a SPEND row', async () => {
    const resource = await makeResource(uploader, 'rd-1', 'OS Notes');

    const first = await authed('post', `/api/resources/${resource.id}/download`, buyer);
    expect(first.status).toBe(200);
    expect(first.body.free).toBe(false);

    let afterFirst = await prisma.user.findUnique({ where: { id: buyer.id } });
    expect(afterFirst.credits).toBe(3);

    const second = await authed('post', `/api/resources/${resource.id}/download`, buyer);
    expect(second.status).toBe(200);
    expect(second.body.free).toBe(true);
    expect(second.body.downloadUrl).toBe('https://fake-signed-url.test');

    const afterSecond = await prisma.user.findUnique({ where: { id: buyer.id } });
    expect(afterSecond.credits).toBe(3);

    const spendCount = await prisma.transaction.count({
      where: { userId: buyer.id, resourceId: resource.id, type: 'SPEND' },
    });
    expect(spendCount).toBe(1);
  });

  test('list and details report downloaded_by_me per user', async () => {
    const resource = await makeResource(uploader, 'rd-2', 'DBMS Notes');
    await authed('post', `/api/resources/${resource.id}/download`, buyer);

    const listBuyer = await authed('get', '/api/resources', buyer);
    const listOther = await authed('get', '/api/resources', other);
    expect(listBuyer.body.results[0].downloaded_by_me).toBe(true);
    expect(listOther.body.results[0].downloaded_by_me).toBe(false);

    const detailBuyer = await authed('get', `/api/resources/${resource.id}`, buyer);
    const detailOther = await authed('get', `/api/resources/${resource.id}`, other);
    expect(detailBuyer.body.downloaded_by_me).toBe(true);
    expect(detailOther.body.downloaded_by_me).toBe(false);
  });
});

describe('My Downloads endpoint', () => {
  test('requires authentication and is not swallowed by /:id', async () => {
    expect((await request(app).get('/api/resources/downloads')).status).toBe(401);

    const res = await authed('get', '/api/resources/downloads', buyer);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ results: [], total: 0, page: 1, limit: 10 });
  });

  test('only shows the caller’s own active downloads, deduplicated and newest first', async () => {
    const older = await makeResource(uploader, 'dl-1', 'Older');
    const newer = await makeResource(uploader, 'dl-2', 'Newer');
    const hidden = await makeResource(uploader, 'dl-3', 'Hidden', { status: 'HIDDEN' });
    const others = await makeResource(uploader, 'dl-4', 'Other User File');

    await prisma.transaction.create({
      data: { userId: buyer.id, resourceId: older.id, type: 'SPEND', amount: 2, createdAt: new Date('2026-01-01') },
    });
    await prisma.transaction.create({
      data: { userId: buyer.id, resourceId: older.id, type: 'SPEND', amount: 2, createdAt: new Date('2026-01-02') },
    });
    await prisma.transaction.create({
      data: { userId: buyer.id, resourceId: newer.id, type: 'SPEND', amount: 2, createdAt: new Date('2026-02-01') },
    });
    await prisma.transaction.create({
      data: { userId: buyer.id, resourceId: hidden.id, type: 'SPEND', amount: 2, createdAt: new Date('2026-03-01') },
    });
    await prisma.transaction.create({
      data: { userId: other.id, resourceId: others.id, type: 'SPEND', amount: 2 },
    });

    const res = await authed('get', '/api/resources/downloads', buyer);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(2);
    expect(res.body.results.map((r) => r.title)).toEqual(['Newer', 'Older']);
    expect(res.body.results[0].downloaded_at).toBeDefined();
  });

  test('supports pagination', async () => {
    for (const n of [1, 2, 3]) {
      const r = await makeResource(uploader, `dlp-${n}`, `DL ${n}`);
      await prisma.transaction.create({
        data: { userId: buyer.id, resourceId: r.id, type: 'SPEND', amount: 2, createdAt: new Date(2026, 0, n) },
      });
    }

    const page1 = await authed('get', '/api/resources/downloads?page=1&limit=2', buyer);
    const page2 = await authed('get', '/api/resources/downloads?page=2&limit=2', buyer);
    expect(page1.body.total).toBe(3);
    expect(page1.body.results).toHaveLength(2);
    expect(page2.body.results).toHaveLength(1);
  });
});

describe('My Uploads endpoint', () => {
  test('requires authentication and is not swallowed by /:id', async () => {
    expect((await request(app).get('/api/resources/uploads')).status).toBe(401);

    const res = await authed('get', '/api/resources/uploads', uploader);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ results: [], total: 0, page: 1, limit: 10 });
  });

  test('lists only the caller’s uploads including moderated statuses, newest first', async () => {
    await makeResource(uploader, 'up-1', 'Active Notes', { createdAt: new Date('2026-01-01') });
    await makeResource(uploader, 'up-2', 'Hidden Notes', { status: 'HIDDEN', createdAt: new Date('2026-02-01') });
    await makeResource(uploader, 'up-3', 'Removed Notes', { status: 'REMOVED', createdAt: new Date('2026-03-01') });
    await makeResource(other, 'up-4', 'Not Mine');

    const res = await authed('get', '/api/resources/uploads', uploader);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(3);
    expect(res.body.results.map((r) => [r.title, r.status])).toEqual([
      ['Removed Notes', 'REMOVED'],
      ['Hidden Notes', 'HIDDEN'],
      ['Active Notes', 'ACTIVE'],
    ]);
  });
});
