import { z } from 'zod';
import { parseFacebookVideoUrl, isSafeHttpOrLocalImage } from '../security/sanitize.js';

export const CategorySchema = z.enum([
  'actualidad',
  'politica',
  'negocios',
  'deportes',
  'cultura',
]);

export type Category = z.infer<typeof CategorySchema>;

export const CATEGORY_LABELS: Record<Category, string> = {
  actualidad: 'Actualidad',
  politica: 'Política',
  negocios: 'Negocios',
  deportes: 'Deportes',
  cultura: 'Cultura',
};

export const ZoneSchema = z.enum([
  'Cuenca',
  'Azuay',
  'Cañar',
  'Quito',
  'Guayaquil',
  'Ecuador',
]);

export type Zone = z.infer<typeof ZoneSchema>;

export const SourceTypeSchema = z.enum([
  'official',
  'bulletin',
  'verified-media',
  'original',
]);

export type SourceType = z.infer<typeof SourceTypeSchema>;

export const IsoDateField = z.union([
  z.string().datetime({ offset: true }),
  z.date().transform((d) => d.toISOString()),
]);

export const ArticleFrontmatterSchema = z.object({
  id: z.string().min(4).max(100),
  slug: z
    .string()
    .min(4)
    .max(120)
    .regex(/^[a-z0-9-]+$/, 'El slug solo debe contener minúsculas, números y guiones'),
  title: z.string().min(15, 'Titular demasiado corto (anti-thin)').max(130),
  summary: z.string().min(40, 'Resumen demasiado corto (anti-thin)').max(260),
  category: CategorySchema,
  zone: ZoneSchema,
  badge: z.string().min(2).max(28).default('Actualidad'),
  publishedAt: IsoDateField,
  updatedAt: IsoDateField.optional(),
  author: z.string().min(2).max(80).default('Redacción Cholofino'),
  authorRole: z.string().min(2).max(120).optional(),
  authorUrl: z.string().min(1).max(200).optional(),
  methodologyNote: z.string().min(20).max(600).optional(),
  isOriginalInvestigation: z.boolean().optional(),
  sourceName: z.string().min(2).max(120),
  sourceUrl: z
    .string()
    .url()
    .refine((u) => u.startsWith('https://') || u.startsWith('http://'), {
      message: 'sourceUrl debe usar HTTP/HTTPS válido',
    }),
  sourceType: SourceTypeSchema.default('official'),
  coverImage: z
    .string()
    .min(1)
    .refine(isSafeHttpOrLocalImage, {
      message: 'coverImage debe ser ruta local /images/... o URL HTTPS segura',
    }),
  coverImageSm: z
    .string()
    .refine(isSafeHttpOrLocalImage, {
      message: 'coverImageSm debe ser ruta local /images/... o URL HTTPS segura',
    })
    .optional(),
  fbCardImage: z
    .string()
    .refine(isSafeHttpOrLocalImage, {
      message: 'fbCardImage debe ser ruta local /images/... o URL HTTPS segura',
    })
    .optional(),
  storyCardImage: z
    .string()
    .refine(isSafeHttpOrLocalImage, {
      message: 'storyCardImage debe ser ruta local /images/... o URL HTTPS segura',
    })
    .optional(),
  keyPoints: z.array(z.string().min(12).max(180)).min(2).max(4).optional(),
  factBox: z
    .array(
      z.object({
        label: z.string().min(2).max(60),
        value: z.string().min(2).max(220),
      })
    )
    .min(2)
    .max(6)
    .optional(),
  citizenImpact: z.string().min(30).max(420).optional(),
  locationLabel: z.string().min(3).max(120).optional(),
  mapLat: z.number().min(-6).max(2).optional(),
  mapLon: z.number().min(-82).max(-74).optional(),
  mapImage: z
    .string()
    .refine(isSafeHttpOrLocalImage, {
      message: 'mapImage debe ser ruta local /images/... o URL HTTPS segura',
    })
    .optional(),
  youtubeVideoId: z
    .string()
    .regex(/^[a-zA-Z0-9_-]{11}$/)
    .optional(),
  videoChapters: z
    .array(
      z.object({
        time: z.string().min(3).max(12),
        seconds: z.number().int().min(0),
        label: z.string().min(4).max(120),
      })
    )
    .max(8)
    .optional(),
  additionalSources: z
    .array(
      z.object({
        name: z.string().min(2).max(120),
        url: z.string().url(),
      })
    )
    .max(5)
    .optional(),
  imageCredit: z.string().max(160).optional(),
  facebookVideoUrl: z
    .string()
    .url()
    .refine((u) => parseFacebookVideoUrl(u) !== null, {
      message: 'facebookVideoUrl debe apuntar a un dominio oficial de Facebook (facebook.com / fb.watch)',
    })
    .optional(),
  nativeVideoUrl: z
    .string()
    .url()
    .refine((v) => v.startsWith('https://'), {
      message: 'nativeVideoUrl debe ser una URL HTTPS segura',
    })
    .optional(),
  videoPublished: z.boolean().optional(),
  fbPublished: z.boolean().optional(),
  fbPostId: z.string().min(3).max(120).optional(),
  audioUrl: z
    .string()
    .refine((v) => v.startsWith('/audio/') || v.startsWith('https://'), {
      message: 'audioUrl debe ser /audio/... o URL HTTPS segura',
    })
    .optional(),
  tags: z.array(z.string().min(2).max(40)).min(1).max(8),
  featured: z.boolean().default(false),
  readingMinutes: z.number().int().min(1).max(30).default(2),
});

export type ArticleFrontmatter = z.infer<typeof ArticleFrontmatterSchema>;
