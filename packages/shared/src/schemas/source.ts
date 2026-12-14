import { z } from 'zod';
import { CategorySchema, SourceTypeSchema, ZoneSchema } from './article.js';

export const NewsSourceSchema = z.object({
  id: z.string().min(2),
  name: z.string().min(2),
  url: z.string().url(),
  type: z.enum(['rss', 'atom', 'wp-json', 'html-list']),
  sourceType: SourceTypeSchema,
  defaultCategory: CategorySchema,
  defaultZone: ZoneSchema,
  allowedHosts: z.array(z.string().min(3)).min(1),
  active: z.boolean().default(true),
  trustLevel: z.number().int().min(1).max(5).default(4),
  maxItemsPerFetch: z.number().int().min(1).max(20).default(8),
  requiredRegex: z.string().min(2).optional(),
});

export type NewsSource = z.infer<typeof NewsSourceSchema>;
