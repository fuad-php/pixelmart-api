import { LIMITS } from '../config/constants.js';

export const parsePagination = (query = {}, { defaultLimit = LIMITS.DEFAULT_PAGE_SIZE, maxLimit = LIMITS.MAX_PAGE_SIZE } = {}) => {
  const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
  const rawLimit = Number.parseInt(query.limit, 10);
  const limit = Math.min(maxLimit, Math.max(1, Number.isFinite(rawLimit) ? rawLimit : defaultLimit));
  return { page, limit, skip: (page - 1) * limit };
};

export const buildMeta = (total, page, limit) => {
  const safeTotal = Number(total) || 0;
  const totalPages = Math.max(1, Math.ceil(safeTotal / limit));
  return {
    total: safeTotal,
    page,
    limit,
    totalPages,
    hasNext: page < totalPages,
    hasPrev: page > 1,
  };
};

export const paginated = (items, total, page, limit) => ({
  items,
  meta: buildMeta(total, page, limit),
});
