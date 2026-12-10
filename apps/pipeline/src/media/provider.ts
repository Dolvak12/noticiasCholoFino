export interface GeneratedMediaAssets {
  webCoverRelativePath: string;
  webCoverSmRelativePath: string;
  fbCardRelativePath: string;
  storyCardRelativePath: string;
  webCoverAbsolutePath: string;
  webCoverSmAbsolutePath: string;
  fbCardAbsolutePath: string;
  storyCardAbsolutePath: string;
  carouselAbsolutePaths?: string[];
}

export interface MediaProvider {
  readonly name: string;
  generateArticleMedia(input: {
    slug: string;
    title: string;
    summary: string;
    category: string;
    categoryLabel: string;
    zone: string;
    sourceName: string;
    publishedLabel: string;
    preserveExistingCover?: boolean;
    sourcePhotoOverride?: string;
    isTextPlateCover?: boolean;
    cardBackdropOverride?: string;
    keyPoints?: string[];
    factBox?: Array<{ label: string; value: string }>;
    carouselOutDir?: string;
    templateOverride?: 'editorial-dark' | 'impact-bicolor' | 'editorial-light';
  }): Promise<GeneratedMediaAssets>;
}
