import { Product } from '../../models/Product.js';
import { PRODUCT_STATUS } from '../../config/constants.js';
import { generateJson, isGeminiEnabled } from '../../config/gemini.js';
import { publicProduct } from '../../utils/serializers.js';

const STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'but', 'by', 'for', 'from', 'i', 'in', 'is', 'it', 'me', 'my', 'need',
  'of', 'on', 'or', 'so', 'that', 'the', 'to', 'want', 'with', 'you', 'your', 'looking', 'something', 'some', 'best',
  'good', 'great', 'under', 'over', 'budget', 'cheap', 'please', 'find', 'show', 'give', 'like', 'would', 'can', 'get',
]);

const tokenize = (text) =>
  String(text || '')
    .toLowerCase()
    .split(/[^a-z0-9+#.]+/)
    .map((token) => token.replace(/^\.+|\.+$/g, ''))
    .filter((token) => token.length > 1 && !STOP_WORDS.has(token));

const MAX_RECOMMENDATIONS = 6;

/** Deterministic keyword-overlap ranking used when Gemini is unavailable or fails. */
const heuristicRecommendations = (query, catalog) => {
  const tokens = tokenize(query);
  if (tokens.length === 0) return [];

  const scored = catalog.map((product) => {
    const name = product.name.toLowerCase();
    const tags = (product.tags || []).map((tag) => tag.toLowerCase());
    const category = `${product.categoryName || ''} ${product.categorySlug || ''}`.toLowerCase();
    const description = `${product.shortDescription || ''} ${product.fullDescription || ''}`.toLowerCase();
    const fileType = (product.fileType || '').toLowerCase();

    let score = 0;
    let matched = '';
    for (const token of tokens) {
      let hit = 0;
      if (name.includes(token)) hit += 5;
      if (tags.some((tag) => tag.includes(token) || token.includes(tag))) hit += 4;
      if (category.includes(token)) hit += 3;
      if (fileType === token || fileType.includes(token)) hit += 3;
      if (description.includes(token)) hit += 1;
      if (hit > 0 && !matched) matched = token;
      score += hit;
    }
    if (score > 0) {
      score += (Number(product.ratingAvg) || 0) * 0.4 + Math.min(Number(product.totalSales) || 0, 100) * 0.02;
    }
    return { product, score, matched };
  });

  return scored
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_RECOMMENDATIONS)
    .map((entry) => ({
      product: entry.product,
      reason: `Matches “${entry.matched}” in this ${entry.product.categoryName} asset.`,
    }));
};

const buildPrompt = (query, catalog) => {
  const compact = catalog.map((product) => ({
    id: String(product._id),
    name: product.name,
    category: product.categoryName,
    tags: product.tags || [],
    about: (product.shortDescription || '').slice(0, 180),
    priceUsd: ((product.effectivePrice ?? product.price) / 100).toFixed(2),
    rating: Number(product.ratingAvg) || 0,
    sales: product.totalSales || 0,
    fileType: product.fileType,
  }));

  return [
    `Shopper query: "${query}"`,
    '',
    'Available PixelMart catalog (JSON):',
    JSON.stringify(compact),
    '',
    'Return the JSON object now.',
  ].join('\n');
};

const SYSTEM_INSTRUCTION = [
  'You are Pixel AI, the product discovery assistant for PixelMart, a marketplace for digital products',
  '(website templates, UI kits, source code, graphics, illustrations, e-books, presentation templates, audio & video).',
  'Recommend the products from the provided catalog that best satisfy the shopper query.',
  'Rules:',
  '- Only use ids that appear in the catalog. Never invent products or ids.',
  '- Respect budget hints, software/tool hints, asset type and use-case hints.',
  '- Pick at most 6 products, ordered from most to least relevant. Fewer is better than irrelevant.',
  '- If nothing in the catalog fits, return an empty recommendations array.',
  '- Each reason must be one short sentence (max 140 characters) explaining why it fits this shopper.',
  'Respond with JSON only, exactly in this shape:',
  '{"recommendations":[{"productId":"<catalog id>","reason":"<why it fits>"}]}',
].join('\n');

export const getRecommendations = async (rawQuery) => {
  const query = String(rawQuery || '').trim().slice(0, 300);

  const catalog = await Product.find({ status: PRODUCT_STATUS.APPROVED })
    .sort({ totalSales: -1, ratingAvg: -1 })
    .limit(80)
    .select(
      'name slug categorySlug categoryName shortDescription fullDescription tags price discountPrice effectivePrice fileType fileSize ratingAvg ratingCount totalSales thumbnail sellerId sellerName sellerStoreName',
    )
    .lean();

  if (catalog.length === 0) {
    return { recommendations: [], source: 'none', notice: 'No products are available yet. Check back soon.' };
  }

  const byId = new Map(catalog.map((product) => [String(product._id), product]));

  if (!isGeminiEnabled()) {
    const fallback = heuristicRecommendations(query, catalog);
    return {
      recommendations: fallback.map(({ product, reason }) => ({ product: publicProduct(product), reason })),
      source: 'fallback',
      notice: 'Smart matching is running in basic mode right now.',
    };
  }

  try {
    const result = await generateJson({
      prompt: buildPrompt(query, catalog),
      systemInstruction: SYSTEM_INSTRUCTION,
      temperature: 0.35,
      timeoutMs: 15_000,
    });

    const raw = Array.isArray(result?.recommendations) ? result.recommendations : null;
    if (!raw) throw new Error('AI_INVALID_SHAPE');

    const seen = new Set();
    const recommendations = [];
    for (const entry of raw) {
      const id = String(entry?.productId || '');
      if (!byId.has(id) || seen.has(id)) continue;
      seen.add(id);
      recommendations.push({
        product: publicProduct(byId.get(id)),
        reason: String(entry?.reason || 'Recommended for your request.').trim().slice(0, 200),
      });
      if (recommendations.length >= MAX_RECOMMENDATIONS) break;
    }

    return { recommendations, source: 'gemini' };
  } catch (error) {
    console.warn('[ai] Gemini recommendation failed, using fallback:', error?.message);
    const fallback = heuristicRecommendations(query, catalog);
    return {
      recommendations: fallback.map(({ product, reason }) => ({ product: publicProduct(product), reason })),
      source: 'fallback',
      notice: 'Pixel AI is busy right now, so these picks come from a basic smart match.',
    };
  }
};
