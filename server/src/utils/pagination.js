// Parses pagination query values and creates consistent page metadata.
import { z } from 'zod';

const querySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
});

export function getPagination(query) {
  const { page, limit } = querySchema.parse(query);
  return { page, limit, skip: (page - 1) * limit };
}

export function pageInfo(page, limit, total) {
  return { page, limit, total, pages: Math.ceil(total / limit) };
}
// Parses pagination query values and creates consistent page metadata.
