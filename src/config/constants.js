export const ROLES = Object.freeze({
  BUYER: 'buyer',
  SELLER: 'seller',
  ADMIN: 'admin',
});

export const ROLE_VALUES = Object.freeze(Object.values(ROLES));

export const USER_STATUS = Object.freeze({
  ACTIVE: 'active',
  BLOCKED: 'blocked',
});

export const PRODUCT_STATUS = Object.freeze({
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected',
  ARCHIVED: 'archived',
});

export const PRODUCT_STATUS_VALUES = Object.freeze(Object.values(PRODUCT_STATUS));

export const ORDER_STATUS = Object.freeze({
  PENDING: 'pending',
  PAID: 'paid',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
});

export const ORDER_STATUS_VALUES = Object.freeze(Object.values(ORDER_STATUS));

export const PAYMENT_STATUS = Object.freeze({
  PENDING: 'pending',
  PAID: 'paid',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
});

export const PAYMENT_STATUS_VALUES = Object.freeze(Object.values(PAYMENT_STATUS));

export const APPLICATION_STATUS = Object.freeze({
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected',
});

export const VERIFICATION_STATUS = Object.freeze({
  NONE: 'none',
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected',
});

export const SORT_OPTIONS = Object.freeze({
  NEWEST: 'newest',
  PRICE_ASC: 'price_asc',
  PRICE_DESC: 'price_desc',
  BEST_SELLING: 'best_selling',
  TOP_RATED: 'top_rated',
});

export const SORT_VALUES = Object.freeze(Object.values(SORT_OPTIONS));

export const FILE_TYPES = Object.freeze([
  'zip',
  'pdf',
  'fig',
  'sketch',
  'psd',
  'ai',
  'xd',
  'epub',
]);

export const IMAGE_MIME_TYPES = Object.freeze(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

export const FILE_MIME_TYPES = Object.freeze([
  'application/zip',
  'application/x-zip-compressed',
  'application/pdf',
  'application/octet-stream',
  'application/postscript',
  'application/epub+zip',
  'image/vnd.adobe.photoshop',
]);

export const LIMITS = Object.freeze({
  IMAGE_MAX_BYTES: 5 * 1024 * 1024,
  PRODUCT_FILE_MAX_BYTES: 10 * 1024 * 1024,
  DEFAULT_PAGE_SIZE: 12,
  MAX_PAGE_SIZE: 48,
  MAX_REVIEWS_PER_PRODUCT: 1,
  MAX_PREVIEW_IMAGES: 4,
  MAX_COMPARE_ITEMS: 3,
});

export const DEFAULT_CATEGORIES = Object.freeze([
  { name: 'Website Templates', slug: 'website-templates', tint: 'sky', description: 'Launch-ready sites and landing pages' },
  { name: 'UI Kits', slug: 'ui-kits', tint: 'lilac', description: 'Design systems and component libraries' },
  { name: 'Source Code', slug: 'source-code', tint: 'mint', description: 'Starter kits, scripts and full apps' },
  { name: 'Graphics', slug: 'graphics', tint: 'butter', description: 'Mockups, icons and brand assets' },
  { name: 'Illustrations', slug: 'illustrations', tint: 'blush', description: 'Hand-crafted illustration packs' },
  { name: 'E-books', slug: 'ebooks', tint: 'peach', description: 'Guides, playbooks and workbooks' },
  { name: 'Presentation Templates', slug: 'presentation-templates', tint: 'mint', description: 'Pitch decks and slide systems' },
  { name: 'Audio & Video', slug: 'audio-video', tint: 'lilac', description: 'Motion presets, LUTs and sound kits' },
]);

export const CATEGORY_TINTS = Object.freeze(['sky', 'lilac', 'mint', 'butter', 'blush', 'peach']);
