const crypto = require("crypto");
const prisma = require("../prisma/client");
const storage = require("./storage.service");
const creditService = require("./credit.service");
const ratingService = require("./rating.service");
const {
  UPLOAD_REWARD,
  MAX_FILE_SIZE_BYTES,
  DOWNLOAD_COST,
  SORT_SQL,
} = require("../config/constants");

async function listResources(
  {
    q,
    type,
    category,
    subject,
    semester,
    unit,
    academicYear,
    sort,
    page = 1,
    limit = 20,
  },
  userId,
) {
  const offset = (page - 1) * limit;
  const conditions = [`r.status = 'ACTIVE'`];
  const params = [];

  if (type) {
    params.push(type);
    conditions.push(`r.type = $${params.length}`);
  }
  if (category) {
    // Explicit cast: category is a Postgres enum, the parameter arrives as text
    params.push(category);
    conditions.push(`r.category = $${params.length}::"ResourceCategory"`);
  }
  if (subject) {
    params.push(subject);
    conditions.push(`LOWER(r.subject) = LOWER($${params.length})`);
  }
  if (semester) {
    params.push(Number(semester));
    conditions.push(`r.semester = $${params.length}::int`);
  }
  if (unit) {
    params.push(Number(unit));
    conditions.push(`r.unit = $${params.length}::int`);
  }
  if (academicYear) {
    params.push(academicYear);
    conditions.push(`r.academic_year = $${params.length}`);
  }

  let queryIdx = null;
  if (q) {
    params.push(q);
    queryIdx = params.length;
    conditions.push(
      `r.search_vector @@ plainto_tsquery('english', $${queryIdx})`,
    );
  }

  const whereClause = conditions.join(" AND ");

  let orderClause;
  if (sort) {
    orderClause = `ORDER BY ${SORT_SQL[sort]}`;
  } else if (q) {
    orderClause = `ORDER BY ts_rank(r.search_vector, plainto_tsquery('english', $${queryIdx})) DESC, r.id`;
  } else {
    orderClause = `ORDER BY ${SORT_SQL.newest}`;
  }

  params.push(userId);
  const userIdIdx = params.length;
  params.push(limit, offset);
  const limitIdx = params.length - 1;
  const offsetIdx = params.length;

  // Ratings are pre-aggregated to one row per resource so the likes/transactions
  // joins can't inflate them. MAX() just picks that single value back out.
  const rows = await prisma.$queryRawUnsafe(
    `SELECT
       r.id, r.title, r.description, r.type, r.size_bytes, r.status, r.created_at,
       r.category, r.subject, r.semester, r.unit, r.academic_year,
       (r.uploader_id = $${userIdIdx}) AS is_mine,
       COUNT(DISTINCT l.user_id)::int AS like_count,
       COUNT(DISTINCT t.id)::int AS download_count,
       BOOL_OR(l.user_id = $${userIdIdx}) AS liked_by_me,
       EXISTS (
         SELECT 1 FROM saved_resources sr
         WHERE sr.resource_id = r.id AND sr.user_id = $${userIdIdx}
       ) AS saved_by_me,
       EXISTS (
         SELECT 1 FROM transactions dt
         WHERE dt.resource_id = r.id AND dt.user_id = $${userIdIdx} AND dt.type = 'SPEND'
       ) AS downloaded_by_me,
       MAX(rs.avg_value) AS rating_avg,
       COALESCE(MAX(rs.cnt), 0)::int AS rating_count
     FROM resources r
     LEFT JOIN likes l ON l.resource_id = r.id
     LEFT JOIN transactions t ON t.resource_id = r.id AND t.type = 'SPEND'
     LEFT JOIN (
       SELECT resource_id,
              ROUND(AVG(value)::numeric, 1)::float8 AS avg_value,
              COUNT(*)::int AS cnt
       FROM ratings
       GROUP BY resource_id
     ) rs ON rs.resource_id = r.id
     WHERE ${whereClause}
     GROUP BY r.id
     ${orderClause}
     LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
    ...params,
  );

  const countRows = await prisma.$queryRawUnsafe(
    `SELECT COUNT(*)::int AS total FROM resources r WHERE ${whereClause}`,
    ...params.slice(0, params.length - 3),
  );

  return {
    results: rows.map((r) => ({
      ...r,
      size_bytes: r.size_bytes.toString(),
      liked_by_me: !!r.liked_by_me,
      saved_by_me: !!r.saved_by_me,
      downloaded_by_me: !!r.downloaded_by_me,
      is_mine: !!r.is_mine,
    })),
    total: countRows[0].total,
    page: Number(page),
    limit: Number(limit),
  };
}

// Same field names as the listing, so the frontend can treat both alike
async function getResourceDetails(resourceId, userId) {
  const resource = await prisma.resource.findUnique({
    where: { id: resourceId },
    include: { uploader: { select: { email: true } } },
  });

  if (!resource || resource.status !== "ACTIVE") {
    const err = new Error("Resource not found");
    err.status = 404;
    throw err;
  }

  const isMine = resource.uploaderId === userId;

  const [likeCount, downloadCount, myLike, mySave, rating, downloaded] =
    await Promise.all([
      prisma.like.count({ where: { resourceId } }),
      prisma.transaction.count({ where: { resourceId, type: "SPEND" } }),
      prisma.like.findUnique({
        where: { userId_resourceId: { userId, resourceId } },
      }),
      prisma.savedResource.findUnique({
        where: { userId_resourceId: { userId, resourceId } },
      }),
      ratingService.getRatingSummary(resourceId, userId),
      ratingService.hasDownloaded(userId, resourceId),
    ]);

  return {
    id: resource.id,
    title: resource.title,
    description: resource.description,
    type: resource.type,
    category: resource.category,
    subject: resource.subject,
    semester: resource.semester,
    unit: resource.unit,
    academic_year: resource.academicYear,
    size_bytes: resource.sizeBytes.toString(),
    status: resource.status,
    created_at: resource.createdAt,
    uploader_name: resource.uploader.email.split("@")[0],
    is_mine: isMine,
    like_count: likeCount,
    download_count: downloadCount,
    liked_by_me: !!myLike,
    saved_by_me: !!mySave,
    downloaded_by_me: downloaded,
    rating_average: rating.rating_average,
    rating_count: rating.rating_count,
    my_rating: rating.my_rating,
    can_rate: !isMine && downloaded,
  };
}

// Values for the Browse filter dropdowns and the Upload subject suggestions
async function getFilterOptions() {
  const subjects = await prisma.$queryRaw`
    SELECT DISTINCT ON (LOWER(subject)) subject
    FROM resources
    WHERE status = 'ACTIVE' AND subject IS NOT NULL
    ORDER BY LOWER(subject), subject
  `;
  const years = await prisma.$queryRaw`
    SELECT DISTINCT academic_year
    FROM resources
    WHERE status = 'ACTIVE' AND academic_year IS NOT NULL
    ORDER BY academic_year DESC
  `;
  return {
    subjects: subjects.map((r) => r.subject),
    academicYears: years.map((r) => r.academic_year),
  };
}

async function downloadResource(userId, resourceId) {
  const resource = await prisma.resource.findUnique({
    where: { id: resourceId },
  });

  if (!resource || resource.status !== "ACTIVE") {
    const err = new Error("Resource not found");
    err.status = 404;
    throw err;
  }

  const isOwner = resource.uploaderId === userId;

  // Generate the URL before charging so a signing failure cannot consume credits.
  const downloadUrl = await storage.getPresignedGetUrl(resource.objectKey);

  // The check and charge happen under one user-row lock. Repeated/concurrent
  // requests for the same resource therefore cannot create duplicate SPEND rows.
  const charge = isOwner
    ? { charged: false, alreadyDownloaded: false }
    : await creditService.chargeDownloadIfNeeded(
        userId,
        resourceId,
        DOWNLOAD_COST,
      );

  return {
    downloadUrl,
    title: resource.title,
    free: isOwner || charge.alreadyDownloaded,
  };
}

async function listMyDownloads(userId, { page = 1, limit = 10 } = {}) {
  const offset = (page - 1) * limit;

  const rows = await prisma.$queryRaw`
    SELECT
      r.id, r.title, r.type, r.size_bytes, r.status, r.created_at,
      r.category, r.subject, r.semester, r.unit, r.academic_year,
      MAX(t.created_at) AS downloaded_at,
      (SELECT COUNT(*)::int FROM likes l WHERE l.resource_id = r.id) AS like_count,
      (SELECT COUNT(*)::int FROM transactions dt
         WHERE dt.resource_id = r.id AND dt.type = 'SPEND') AS download_count,
      (SELECT ROUND(AVG(value)::numeric, 1)::float8 FROM ratings rt
         WHERE rt.resource_id = r.id) AS rating_avg,
      (SELECT COUNT(*)::int FROM ratings rt WHERE rt.resource_id = r.id) AS rating_count
    FROM transactions t
    JOIN resources r ON r.id = t.resource_id
    WHERE t.user_id = ${userId} AND t.type = 'SPEND' AND r.status = 'ACTIVE'
    GROUP BY r.id
    ORDER BY MAX(t.created_at) DESC, r.id
    LIMIT ${limit}::int OFFSET ${offset}::int
  `;

  const countRows = await prisma.$queryRaw`
    SELECT COUNT(DISTINCT t.resource_id)::int AS total
    FROM transactions t
    JOIN resources r ON r.id = t.resource_id
    WHERE t.user_id = ${userId} AND t.type = 'SPEND' AND r.status = 'ACTIVE'
  `;

  return {
    results: rows.map((r) => ({ ...r, size_bytes: r.size_bytes.toString() })),
    total: countRows[0].total,
    page: Number(page),
    limit: Number(limit),
  };
}

async function listMyUploads(userId, { page = 1, limit = 10 } = {}) {
  const offset = (page - 1) * limit;

  const rows = await prisma.$queryRaw`
    SELECT
      r.id, r.title, r.type, r.size_bytes, r.status, r.created_at,
      r.category, r.subject, r.semester, r.unit, r.academic_year,
      (SELECT COUNT(*)::int FROM likes l WHERE l.resource_id = r.id) AS like_count,
      (SELECT COUNT(*)::int FROM transactions dt
         WHERE dt.resource_id = r.id AND dt.type = 'SPEND') AS download_count,
      (SELECT ROUND(AVG(value)::numeric, 1)::float8 FROM ratings rt
         WHERE rt.resource_id = r.id) AS rating_avg,
      (SELECT COUNT(*)::int FROM ratings rt WHERE rt.resource_id = r.id) AS rating_count
    FROM resources r
    WHERE r.uploader_id = ${userId}
    ORDER BY r.created_at DESC, r.id
    LIMIT ${limit}::int OFFSET ${offset}::int
  `;

  const countRows = await prisma.$queryRaw`
    SELECT COUNT(*)::int AS total
    FROM resources r
    WHERE r.uploader_id = ${userId}
  `;

  return {
    results: rows.map((r) => ({ ...r, size_bytes: r.size_bytes.toString() })),
    total: countRows[0].total,
    page: Number(page),
    limit: Number(limit),
  };
}

async function createUploadUrl(
  userId,
  { filename, contentType, sizeBytes, type },
) {
  const uploadId = crypto.randomUUID();
  const objectKey = storage.buildObjectKey(userId, uploadId, filename);
  const presignedPutUrl = await storage.getPresignedPutUrl(
    objectKey,
    contentType,
  );

  return { uploadId, objectKey, presignedPutUrl, sizeBytes, type };
}

const EXTENSION_MAP = {
  PDF: [".pdf"],
  PPT: [".ppt"],
  PPTX: [".pptx"],
  DOC: [".doc"],
  DOCX: [".docx"],
  TXT: [".txt"],
  C: [".c"],
  CPP: [".cpp", ".cc", ".cxx"],
  H: [".h", ".hh"],
  HPP: [".hpp", ".hh", ".hxx"],
  PY: [".py"],
  JAVA: [".java"],
  JS: [".js", ".mjs", ".cjs"],
  JSX: [".jsx"],
  TS: [".ts"],
  TSX: [".tsx"],
  GO: [".go"],
  RS: [".rs"],
  SQL: [".sql"],
  HTML: [".html", ".htm"],
  CSS: [".css"],
  JSON: [".json"],
  MD: [".md", ".markdown"],
  SH: [".sh"],
};

function extensionMatchesType(objectKey, type) {
  const ext = objectKey.slice(objectKey.lastIndexOf(".")).toLowerCase();
  return EXTENSION_MAP[type]?.includes(ext) ?? false;
}

async function confirmUpload(
  userId,
  {
    uploadId,
    objectKey,
    title,
    description,
    type,
    category,
    subject,
    semester,
    unit,
    academicYear,
  },
) {
  const expectedPrefix = `uploads/${userId}/${uploadId}/`;
  if (!objectKey.startsWith(expectedPrefix)) {
    const err = new Error("Object key does not match user/upload");
    err.status = 403;
    throw err;
  }

  const head = await storage.headObject(objectKey);
  if (!head.exists) {
    const err = new Error("File not found in storage — upload may have failed");
    err.status = 400;
    throw err;
  }
  if (head.sizeBytes > MAX_FILE_SIZE_BYTES) {
    const err = new Error("File exceeds maximum allowed size");
    err.status = 400;
    throw err;
  }

  if (!extensionMatchesType(objectKey, type)) {
    const err = new Error("File extension does not match declared type");
    err.status = 400;
    throw err;
  }

  try {
    const resource = await prisma.$transaction(async (tx) => {
      const created = await tx.resource.create({
        data: {
          uploadId,
          uploaderId: userId,
          title,
          description,
          type,
          category,
          subject,
          semester,
          unit,
          academicYear,
          sizeBytes: head.sizeBytes,
          objectKey,
        },
      });

      await creditService.awardUploadCredits(
        tx,
        userId,
        created.id,
        UPLOAD_REWARD,
      );

      return created;
    });

    return { resource, alreadyConfirmed: false };
  } catch (err) {
    if (err.code === "P2002" && err.meta?.target?.includes("upload_id")) {
      const existing = await prisma.resource.findUnique({
        where: { uploadId },
      });
      return { resource: existing, alreadyConfirmed: true };
    }
    throw err;
  }
}

async function listModeratedResources() {
  return prisma.resource.findMany({
    where: { status: { in: ["HIDDEN", "REMOVED"] } },
    include: { uploader: { select: { email: true } } },
    orderBy: { createdAt: "desc" },
  });
}

async function setResourceStatus(resourceId, status) {
  const resource = await prisma.resource.findUnique({
    where: { id: resourceId },
  });
  if (!resource) {
    const err = new Error("Resource not found");
    err.status = 404;
    throw err;
  }

  if (resource.status === "REMOVED" && status === "ACTIVE") {
    const err = new Error("Removed resources cannot be restored");
    err.status = 409;
    throw err;
  }

  return prisma.resource.update({
    where: { id: resourceId },
    data: { status },
  });
}

module.exports = {
  createUploadUrl,
  confirmUpload,
  downloadResource,
  listResources,
  getResourceDetails,
  getFilterOptions,
  listMyDownloads,
  listMyUploads,
  listModeratedResources,
  setResourceStatus,
};
