import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { ArticleFrontmatterSchema } from '@cholofino/shared';
import { conMediosPropios } from './lib/medios';

const news = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/news' }),
  schema: ArticleFrontmatterSchema.transform(conMediosPropios),
});

export const collections = { news };
