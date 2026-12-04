export interface GeneratedMediaAssets {
  webCoverRelativePath: string;
  webCoverSmRelativePath: string;
  fbCardRelativePath: string;
  storyCardRelativePath: string;
  webCoverAbsolutePath: string;
  webCoverSmAbsolutePath: string;
  fbCardAbsolutePath: string;
  storyCardAbsolutePath: string;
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
  }): Promise<GeneratedMediaAssets>;
}
