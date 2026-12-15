import type { QueueKind } from '../types';

export const QUEUE_KIND_LABEL: Record<QueueKind, string> = {
  similar: 'Similar',
  rediscover: 'Welcome back',
  wildcard: 'Wildcard',
};

export const QUEUE_KIND_SHORT: Record<QueueKind, string> = {
  similar: 'Similar',
  rediscover: 'Back again',
  wildcard: 'Wildcard',
};

export const QUEUE_GAP_TITLE: Record<QueueKind, string> = {
  similar: 'The similar slot is open',
  rediscover: 'The welcome-back slot is open',
  wildcard: 'The wildcard slot is open',
};
