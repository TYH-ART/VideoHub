export type VideoSource = 'douyin' | 'bilibili' | 'youtube' | 'aigc';

export type FeedFilter = 'douyin' | 'all' | 'bilibili' | 'youtube' | 'aigc' | 'favorites';

export interface FeedItem {
  id: string;
  source: VideoSource | string;
  title: string;
  author: string;
  description: string;
  tags: string[];
  publishedAt: string;
  likeCount: number | null;
}

export type FeedLoadStatus = 'loading' | 'ready' | 'error';

export interface PlaybackErrorState {
  itemId: string;
  message: string;
}

export interface SourceOption {
  id: FeedFilter;
  label: string;
}
