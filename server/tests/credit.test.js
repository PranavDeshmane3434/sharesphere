const request = require('supertest');
const app = require('../src/app');
const { cleanDb, createUser, prisma } = require('./helpers');
const jwt = require('jsonwebtoken');
const { jwtSecret } = require('../src/config/env');

function tokenFor(user) {
  return jwt.sign({ userId: user.id, role: user.role }, jwtSecret, { expiresIn: '1h' });
}

beforeEach(async () => { await cleanDb(); });
afterAll(async () => { await prisma.$disconnect(); });

describe('Credit deduction concurrency', () => {
  test('two simultaneous downloads of the same resource charge only once', async () => {
    const uploader = await createUser({ credits: 0 });
    const resource = await prisma.resource.create({
      data: {
        uploadId: 'test-upload-1',
        uploaderId: uploader.id,
        title: 'Race Test Resource',
        type: 'TXT',
        sizeBytes: 100,
        objectKey: 'uploads/fake/key.txt',
      },
    });

    // exactly enough credits for ONE download (DOWNLOAD_COST = 2)
    const buyer = await createUser({ credits: 2 });
    const token = tokenFor(buyer);

    const [res1, res2] = await Promise.all([
      request(app).post(`/api/resources/${resource.id}/download`).set('Authorization', `Bearer ${token}`),
      request(app).post(`/api/resources/${resource.id}/download`).set('Authorization', `Bearer ${token}`),
    ]);

    const statuses = [res1.status, res2.status].sort();
    expect(statuses).toEqual([200, 200]); // repeat download is free, not a second charge

    const finalUser = await prisma.user.findUnique({ where: { id: buyer.id } });
    expect(finalUser.credits).toBe(0);
    expect(finalUser.credits).toBeGreaterThanOrEqual(0); // never negative, redundant but explicit

    const spendCount = await prisma.transaction.count({ where: { userId: buyer.id, type: 'SPEND' } });
    expect(spendCount).toBe(1);\n    expect([res1.body.free, res2.body.free].sort()).toEqual([false, true]);
  });

  test('a later repeat download is free and does not create another ledger row', async () => {
    const uploader = await createUser({ credits: 0 });
    const resource = await prisma.resource.create({
      data: {
        uploadId: 'test-upload-repeat',
        uploaderId: uploader.id,
        title: 'Repeat Test Resource',
        type: 'TXT',
        sizeBytes: 100,
        objectKey: 'uploads/fake/repeat.txt',
      },
    });
    const buyer = await createUser({ credits: 4 });
    const token = tokenFor(buyer);

    const first = await request(app).post(`/api/resources/${resource.id}/download`).set('Authorization', `Bearer ${token}`);
    const second = await request(app).post(`/api/resources/${resource.id}/download`).set('Authorization', `Bearer ${token}`);

    expect(first.status).toBe(200);
    expect(first.body.free).toBe(false);
    expect(second.status).toBe(200);
    expect(second.body.free).toBe(true);

    const finalUser = await prisma.user.findUnique({ where: { id: buyer.id } });
    expect(finalUser.credits).toBe(2);
    const spendCount = await prisma.transaction.count({ where: { userId: buyer.id, resourceId: resource.id, type: 'SPEND' } });
    expect(spendCount).toBe(1);
  });

  test('download fails with 402 when credits are insufficient, and nothing changes', async () => {
    const uploader = await createUser();
    const resource = await prisma.resource.create({
      data: { uploadId: 'test-upload-2', uploaderId: uploader.id, title: 'T', type: 'TXT', sizeBytes: 10, objectKey: 'k' },
    });
    const buyer = await createUser({ credits: 0 });
    const token = tokenFor(buyer);

    const res = await request(app).post(`/api/resources/${resource.id}/download`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(402);

    const count = await prisma.transaction.count({ where: { userId: buyer.id } });
    expect(count).toBe(0);
  });
});