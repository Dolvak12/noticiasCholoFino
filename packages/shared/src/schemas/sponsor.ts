import { z } from 'zod';

export const SponsorSlotNameSchema = z.enum(['top', 'sidebar', 'article', 'popup']);

export const SponsorItemSchema = z.object({
  id: z.string().min(2),
  name: z.string().min(2),
  tier: z.enum(['house', 'local', 'partner']),
  active: z.boolean().default(true),
  slots: z.array(SponsorSlotNameSchema).min(1),
  headline: z.string().min(4).max(120),
  description: z.string().min(10).max(260),
  image: z.string().min(1),
  logo: z.string().optional(),
  ctaText: z.string().min(2).max(40),
  ctaLink: z.string().min(1),
});

export const SponsorsConfigSchema = z.object({
  enabled: z.boolean().default(true),
  sponsors: z.array(SponsorItemSchema),
});

export type SponsorItem = z.infer<typeof SponsorItemSchema>;
export type SponsorsConfig = z.infer<typeof SponsorsConfigSchema>;
