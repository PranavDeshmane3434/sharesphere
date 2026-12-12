const prisma = require('../prisma/client');

class InsufficientCreditsError extends Error {
  constructor() {
    super('Insufficient credits');
    this.status = 402;
    this.code = 'INSUFFICIENT_CREDITS';
  }
}

async function awardUploadCredits(tx, userId, resourceId, amount) {
  await tx.user.update({
    where: { id: userId },
    data: { credits: { increment: amount } },
  });
  await tx.transaction.create({
    data: { userId, resourceId, type: 'EARN', amount },
  });
}

/**
 * Atomically charges for a download at most once per user/resource.
 * Locking the user's row serializes that user's concurrent download requests.
 * The partial unique index in the accompanying migration is the final DB safeguard.
 */
async function chargeDownloadIfNeeded(userId, resourceId, amount) {
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw`
      SELECT credits FROM "users" WHERE id = ${userId} FOR UPDATE
    `;

    if (!rows[0]) {
      const err = new Error('User not found');
      err.status = 404;
      throw err;
    }

    const existingSpend = await tx.transaction.findFirst({
      where: { userId, resourceId, type: 'SPEND' },
      select: { id: true },
    });

    if (existingSpend) {
      return { charged: false, alreadyDownloaded: true };
    }

    if (rows[0].credits < amount) {
      throw new InsufficientCreditsError();
    }

    await tx.user.update({
      where: { id: userId },
      data: { credits: { decrement: amount } },
    });

    await tx.transaction.create({
      data: { userId, resourceId, type: 'SPEND', amount },
    });

    return { charged: true, alreadyDownloaded: false };
  });
}

module.exports = {
  awardUploadCredits,
  chargeDownloadIfNeeded,
  InsufficientCreditsError,
};
