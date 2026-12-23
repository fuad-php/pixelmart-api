/**
 * PixelMart database seed
 * ────────────────────────
 * Populates a fresh database with demo accounts, a 24-product catalog, eight
 * months of paid orders + payments, reviews, coupons, wishlists and more.
 *
 *   npm run seed
 *
 * Users are created through the Better Auth sign-up endpoint when the client is
 * reachable (so password hashes match Better Auth exactly). If the client is
 * not running, the script falls back to Better Auth's own `hashPassword` and
 * writes the same `user` + `account` documents directly.
 *
 * Refuses to run when NODE_ENV=production unless ALLOW_PROD_SEED=true.
 * Idempotent: removes previous seed data before inserting.
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import { hashPassword } from 'better-auth/crypto';

import { env, features } from '../config/env.js';
import { APPLICATION_STATUS, DEFAULT_CATEGORIES, ORDER_STATUS, PAYMENT_STATUS, PRODUCT_STATUS, ROLES, USER_STATUS, VERIFICATION_STATUS } from '../config/constants.js';
import { User } from '../models/User.js';
import { Product } from '../models/Product.js';
import { Order } from '../models/Order.js';
import { Payment } from '../models/Payment.js';
import { Review } from '../models/Review.js';
import { SellerApplication } from '../models/SellerApplication.js';
import { uploadBuffer } from '../config/cloudinary.js';

const SEED_DOMAIN = '@pixelmart.dev';
const BUYER_PASSWORD = 'Buyer@123';
const SELLER_PASSWORD = env.SEED_DEMO_PASSWORD || 'Seller@123';

// ── Small utilities ───────────────────────────────────────────────────
const DAY = 24 * 60 * 60 * 1000;
const now = Date.now();
const daysAgo = (days, extraHours = 0) => new Date(now - days * DAY - extraHours * 60 * 60 * 1000);

const mulberry32 = (seed) => {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
const rng = mulberry32(20261222);
const pick = (list) => list[Math.floor(rng() * list.length)];
const randInt = (min, max) => Math.floor(rng() * (max - min + 1)) + min;
const pickMany = (list, count) => {
  const copy = [...list];
  const out = [];
  while (out.length < count && copy.length > 0) {
    out.push(copy.splice(Math.floor(rng() * copy.length), 1)[0]);
  }
  return out;
};
const round2 = (value) => Math.round(value * 100) / 100;

const xmlEscape = (value = '') =>
  String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ── Cover art (SVG → data URL, or Cloudinary when configured) ─────────
const TINTS = {
  sky: { bg: '#D8E8FA', accent: '#2B2AD6', soft: '#B7D3F4' },
  lilac: { bg: '#E6DDF9', accent: '#5B3FD1', soft: '#CDBDF1' },
  mint: { bg: '#DDF3E4', accent: '#0E7A4A', soft: '#BFE6CD' },
  butter: { bg: '#FBEEC1', accent: '#9A6B06', soft: '#F3DE94' },
  blush: { bg: '#F9DCD6', accent: '#B83A24', soft: '#F2BFB5' },
  peach: { bg: '#FCE3CC', accent: '#B45309', soft: '#F7CDA6' },
};

const wrapTitle = (title, maxChars = 17) => {
  const words = String(title).split(/\s+/);
  const lines = [];
  let current = '';
  for (const word of words) {
    if ((current + ' ' + word).trim().length > maxChars) {
      if (current) lines.push(current);
      current = word;
    } else {
      current = (current + ' ' + word).trim();
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, 4);
};

const makeCoverSvg = ({ title, category, tint = 'sky', fileType = 'zip', variant = 0 }) => {
  const t = TINTS[tint] || TINTS.sky;
  const lines = wrapTitle(title, 16);
  const titleSvg = lines
    .map(
      (line, index) =>
        `<text x="56" y="${250 + index * 62}" font-family="Arial, Helvetica, sans-serif" font-weight="800" font-size="52" fill="#151515" letter-spacing="-1.5">${xmlEscape(line)}</text>`,
    )
    .join('');

  const dots = [];
  for (let row = 0; row < 7; row += 1) {
    for (let col = 0; col < 7; col += 1) {
      const on = (row + col + variant) % 3 !== 0;
      dots.push(
        `<rect x="${588 + col * 26}" y="${64 + row * 26}" width="18" height="18" fill="${on ? '#151515' : t.accent}" opacity="${on ? 0.9 : 0.55}"/>`,
      );
    }
  }

  const motif =
    variant % 3 === 0
      ? `<rect x="600" y="330" width="120" height="120" fill="#D9F24B" stroke="#151515" stroke-width="6"/><rect x="636" y="366" width="48" height="48" fill="#151515"/><rect x="654" y="384" width="12" height="12" fill="#D9F24B"/>`
      : variant % 3 === 1
        ? `<circle cx="660" cy="392" r="64" fill="${t.accent}" stroke="#151515" stroke-width="6"/><rect x="632" y="364" width="56" height="56" fill="#D9F24B" stroke="#151515" stroke-width="6"/>`
        : `<rect x="596" y="330" width="128" height="128" fill="#FFFFFF" stroke="#151515" stroke-width="6"/><rect x="620" y="354" width="36" height="36" fill="${t.accent}"/><rect x="664" y="354" width="36" height="36" fill="#151515"/><rect x="620" y="398" width="36" height="36" fill="#D9F24B" stroke="#151515" stroke-width="4"/><rect x="664" y="398" width="36" height="36" fill="${t.soft}"/>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600">
  <rect width="800" height="600" fill="${t.bg}"/>
  <rect x="0" y="0" width="800" height="600" fill="url(#grid)" opacity="0.35"/>
  <defs>
    <pattern id="grid" width="32" height="32" patternUnits="userSpaceOnUse">
      <path d="M 32 0 L 0 0 0 32" fill="none" stroke="${t.accent}" stroke-width="1" opacity="0.35"/>
    </pattern>
  </defs>
  <rect x="0" y="0" width="800" height="600" fill="none" stroke="#151515" stroke-width="10"/>
  <rect x="56" y="56" width="240" height="38" fill="#151515"/>
  <text x="72" y="82" font-family="Courier New, monospace" font-weight="700" font-size="19" fill="#F6F4EE" letter-spacing="2">${xmlEscape(category.toUpperCase().slice(0, 18))}</text>
  ${dots.join('')}
  ${titleSvg}
  <rect x="56" y="512" width="150" height="36" fill="#FFFFFF" stroke="#151515" stroke-width="4"/>
  <text x="72" y="537" font-family="Courier New, monospace" font-weight="700" font-size="19" fill="#151515">.${xmlEscape(fileType.toUpperCase())}</text>
  <text x="226" y="537" font-family="Courier New, monospace" font-weight="700" font-size="17" fill="#151515" opacity="0.7">PIXELMART / SPEC ${String(variant + 1).padStart(2, '0')}</text>
  ${motif}
</svg>`;
};

const svgToDataUrl = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

const uploadCover = async ({ title, category, tint, fileType, variant }) => {
  const svg = makeCoverSvg({ title, category, tint, fileType, variant });
  if (features.cloudinary) {
    try {
      const result = await uploadBuffer(Buffer.from(svg, 'utf8'), {
        folder: 'pixelmart/seed-covers',
        resourceType: 'image',
        deliveryType: 'upload',
        format: 'png',
      });
      return { url: result.secure_url, publicId: result.public_id };
    } catch (error) {
      console.warn(`[seed] cover upload failed for "${title}" (${error?.message}); using inline SVG.`);
    }
  }
  return { url: svgToDataUrl(svg), publicId: null };
};

// ── Tiny valid ZIP builder for sample private files ───────────────────
const crc32 = (buffer) => {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc ^= buffer[i];
    for (let j = 0; j < 8; j += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
};

const buildSampleZip = (fileName, text) => {
  const nameBuf = Buffer.from(fileName, 'utf8');
  const data = Buffer.from(text, 'utf8');
  const crc = crc32(data);

  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0, 6);
  local.writeUInt16LE(0, 8);
  local.writeUInt16LE(0, 10);
  local.writeUInt16LE(0, 12);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(nameBuf.length, 26);
  local.writeUInt16LE(0, 28);

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(0, 8);
  central.writeUInt16LE(0, 10);
  central.writeUInt16LE(0, 12);
  central.writeUInt16LE(0, 14);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(nameBuf.length, 28);
  central.writeUInt16LE(0, 30);
  central.writeUInt16LE(0, 32);
  central.writeUInt16LE(0, 34);
  central.writeUInt16LE(0, 36);
  central.writeUInt32LE(0, 38);
  central.writeUInt32LE(0, 42);

  const localOffset = 0;
  const centralOffset = local.length + nameBuf.length + data.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + nameBuf.length, 12);
  end.writeUInt32LE(centralOffset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([local, nameBuf, data, central, nameBuf, end]);
};

const sampleTextFor = (product) =>
  [
    `PIXELMART DIGITAL ASSET — ${product.name}`,
    `Category: ${product.categoryName}`,
    `Format: .${product.fileType}`,
    '',
    'Thank you for your purchase! This demo file represents the downloadable',
    'asset you would receive from the creator. In a production store, replace',
    'this file with the full source package.',
    '',
    'License: Single-user commercial license. Do not redistribute.',
    `© ${new Date().getFullYear()} PixelMart demo catalog`,
  ].join('\n');

/** Uploads one private sample file per extension and returns ext → file meta. */
const uploadSampleFiles = async (products) => {
  const extensions = [...new Set(products.map((product) => product.fileType))];
  const map = new Map();

  for (const ext of extensions) {
    const sample = products.find((product) => product.fileType === ext);
    const zipBuffer = buildSampleZip(`README-${ext}.txt`, sampleTextFor(sample));
    const bytes = zipBuffer.length + 1024 * randInt(20, 90);

    if (features.cloudinary) {
      try {
        const result = await uploadBuffer(zipBuffer, {
          folder: 'pixelmart/products-private',
          resourceType: 'raw',
          deliveryType: 'private',
          filename: `pixelmart-sample-${ext}-${Date.now()}.${ext}`,
          format: ext,
        });
        map.set(ext, { key: result.public_id, bytes, name: `pixelmart-sample.${ext}`, format: ext });
        continue;
      } catch (error) {
        console.warn(`[seed] sample .${ext} upload failed (${error?.message}); using placeholder key.`);
      }
    }
    map.set(ext, { key: `pixelmart/products-private/seed-sample-${ext}.${ext}`, bytes, name: `pixelmart-sample.${ext}`, format: ext });
  }
  return map;
};

// ── Demo data definitions ─────────────────────────────────────────────
const USERS = {
  admin: { name: 'Maya Okafor', email: 'admin@pixelmart.dev', role: ROLES.ADMIN, bio: 'Platform curator at PixelMart.' },
  sellers: [
    {
      name: 'Aarav Mehta',
      email: 'seller1@pixelmart.dev',
      store: { name: 'Northstar Studio', description: 'Launch-ready website templates and developer starters for product teams who care about the details.', contactPhone: '+1 (415) 555-0142', portfolioUrl: 'https://northstar.example.com' },
      bio: 'Full-stack designer & developer. I build templates that ship.',
      verification: { status: VERIFICATION_STATUS.APPROVED, legalName: 'Northstar Studio LLC', businessType: 'Limited Liability Company', documentUrl: 'https://files.example.com/northstar-business-license.pdf', contactPhone: '+1 (415) 555-0142', submittedAt: daysAgo(120), reviewedAt: daysAgo(118) },
    },
    {
      name: 'Lena Fischer',
      email: 'seller2@pixelmart.dev',
      store: { name: 'Pixel & Pine', description: 'Warm, tactile design assets — textures, mockups, illustrations and decks with a hand-made feel.', contactPhone: '+49 30 5550 118', portfolioUrl: 'https://pixelandpine.example.com' },
      bio: 'Illustrator and art director based in Berlin.',
      verification: { status: VERIFICATION_STATUS.APPROVED, legalName: 'Pixel & Pine GbR', businessType: 'Partnership', documentUrl: 'https://files.example.com/pixelpine-registration.pdf', contactPhone: '+49 30 5550 118', submittedAt: daysAgo(95), reviewedAt: daysAgo(93) },
    },
    {
      name: 'Diego Alvarez',
      email: 'seller3@pixelmart.dev',
      store: { name: 'Cobalt Labs', description: 'Production-grade source code, app UI kits and motion tools for builders.', contactPhone: '+1 (305) 555-0177', portfolioUrl: 'https://cobaltlabs.example.com' },
      bio: 'Indie hacker shipping developer tools and starter kits.',
      verification: { status: VERIFICATION_STATUS.PENDING, legalName: 'Cobalt Labs SAS', businessType: 'Simplified Joint Stock Company', documentUrl: 'https://files.example.com/cobalt-tax-certificate.pdf', contactPhone: '+1 (305) 555-0177', submittedAt: daysAgo(2), reviewedAt: null },
    },
    {
      name: 'Priya Nair',
      email: 'seller4@pixelmart.dev',
      store: { name: 'Softmint Atelier', description: 'Considered icon sets, editorial illustrations and calm presentation systems.', contactPhone: '+91 80 5550 2210', portfolioUrl: 'https://softmint.example.com' },
      bio: 'Visual designer crafting calm, useful design assets.',
      verification: { status: VERIFICATION_STATUS.REJECTED, legalName: 'Priya Nair', businessType: 'Sole Proprietor', documentUrl: 'https://files.example.com/softmint-id.pdf', contactPhone: '+91 80 5550 2210', submittedAt: daysAgo(14), reviewedAt: daysAgo(12), rejectionReason: 'The uploaded document was unreadable. Please submit a clear scan of your business registration.' },
    },
  ],
  buyers: [
    { name: 'Jordan Lee', email: 'buyer1@pixelmart.dev', bio: 'Product designer collecting UI kits and illustration packs.' },
    { name: 'Sofia Ramirez', email: 'buyer2@pixelmart.dev', bio: 'Frontend developer launching side projects on weekends.' },
    { name: 'Noah Bennett', email: 'buyer3@pixelmart.dev', bio: 'Freelance web designer and template tinkerer.' },
    { name: 'Amara Chukwu', email: 'buyer4@pixelmart.dev', bio: 'Startup founder shopping for launch assets.' },
  ],
  blocked: { name: 'Riley Chen', email: 'blocked@pixelmart.dev', status: USER_STATUS.BLOCKED, bio: 'Blocked demo account.' },
  applicant: { name: 'Elena Petrova', email: 'applicant@pixelmart.dev', bio: 'Vector illustrator preparing a store.' },
  rejected: { name: 'Tom Becker', email: 'rejected@pixelmart.dev', bio: 'Hobbyist seller.' },
};

const CATALOG = [
  // Website Templates
  { name: 'Lumen SaaS Landing Kit', categorySlug: 'website-templates', price: 4900, discountPrice: 3900, fileType: 'zip', fileSize: 8_400_000, tags: ['saas', 'landing page', 'nextjs', 'tailwind'], seller: 0, shortDescription: 'A conversion-focused SaaS landing template with 12 sections, dark mode and animated product previews.' },
  { name: 'Atelier Portfolio Theme', categorySlug: 'website-templates', price: 3500, discountPrice: null, fileType: 'zip', fileSize: 4_100_000, tags: ['portfolio', 'creative', 'html', 'responsive'], seller: 1, shortDescription: 'An editorial portfolio theme for designers and studios — case-study layouts, smooth transitions and a CMS-ready blog.' },
  { name: 'Bistro & Bar Restaurant Template', categorySlug: 'website-templates', price: 2900, discountPrice: null, fileType: 'zip', fileSize: 5_600_000, tags: ['restaurant', 'html', 'local business', 'menu'], seller: 3, shortDescription: 'A warm, appetite-driven restaurant website with menu builder, reservation form and location map sections.' },
  // UI Kits
  { name: 'Figma Dashboard UI Kit — 240 Components', categorySlug: 'ui-kits', price: 5900, discountPrice: 4400, fileType: 'fig', fileSize: 24_500_000, tags: ['figma', 'dashboard', 'design system', 'components'], seller: 0, shortDescription: '240 auto-layout Figma components for admin panels, analytics tools and SaaS dashboards, with tokens and variants.' },
  { name: 'Mobile Finance App UI Kit', categorySlug: 'ui-kits', price: 4200, discountPrice: null, fileType: 'fig', fileSize: 18_200_000, tags: ['mobile', 'fintech', 'ios', 'android', 'ui kit'], seller: 2, shortDescription: '36 fintech app screens covering onboarding, cards, budgets, transfers and insights — built for iOS and Android.' },
  { name: 'Brutalist Wireframe Library', categorySlug: 'ui-kits', price: 2400, discountPrice: null, fileType: 'fig', fileSize: 6_800_000, tags: ['wireframe', 'figma', 'low-fidelity', 'ux'], seller: 3, shortDescription: 'A no-nonsense low-fidelity wireframe kit with 90 blocks for rapid UX sketching and stakeholder reviews.' },
  // Source Code
  { name: 'Next.js Commerce Starter', categorySlug: 'source-code', price: 7900, discountPrice: 5900, fileType: 'zip', fileSize: 12_300_000, tags: ['nextjs', 'stripe', 'typescript', 'ecommerce'], seller: 0, shortDescription: 'Production-ready Next.js storefront with Stripe checkout, cart persistence, order emails and a typed API layer.' },
  { name: 'Realtime Chat App — Socket.IO + React', categorySlug: 'source-code', price: 6400, discountPrice: null, fileType: 'zip', fileSize: 9_700_000, tags: ['react', 'socketio', 'node', 'chat'], seller: 2, shortDescription: 'Full-stack chat starter with rooms, typing indicators, read receipts, presence and JWT authentication.' },
  { name: 'AI Blog Engine with CMS', categorySlug: 'source-code', price: 5400, discountPrice: 4200, fileType: 'zip', fileSize: 7_900_000, tags: ['ai', 'blog', 'node', 'mongodb'], seller: 2, shortDescription: 'A markdown blog engine with AI-assisted outlines, SEO metadata, newsletter capture and an admin editor.' },
  // Graphics
  { name: 'Isometric Device Mockup Pack', categorySlug: 'graphics', price: 2800, discountPrice: null, fileType: 'psd', fileSize: 156_000_000, tags: ['mockup', 'isometric', 'psd', 'branding'], seller: 1, shortDescription: '28 layered isometric device mockups (laptop, phone, tablet, watch) with smart objects and editable shadows.' },
  { name: 'Grainy Gradient Textures — 60 Pack', categorySlug: 'graphics', price: 1800, discountPrice: 1200, fileType: 'zip', fileSize: 42_000_000, tags: ['textures', 'gradients', 'backgrounds', 'branding'], seller: 1, shortDescription: '60 high-resolution grainy gradient textures for hero backgrounds, social posts and brand boards.' },
  { name: 'Minimal Icon Set — 480 Line Icons', categorySlug: 'graphics', price: 2200, discountPrice: null, fileType: 'zip', fileSize: 3_200_000, tags: ['icons', 'svg', 'line', 'ui'], seller: 3, shortDescription: '480 pixel-perfect line icons in SVG, Figma and icon-font formats, drawn on a consistent 24px grid.' },
  // Illustrations
  { name: 'Tiny Worlds Character Pack', categorySlug: 'illustrations', price: 3200, discountPrice: null, fileType: 'ai', fileSize: 38_000_000, tags: ['characters', 'cartoon', 'vector', 'branding'], seller: 1, shortDescription: '24 friendly characters with props and scenes for onboarding, empty states and marketing pages.' },
  { name: 'Editorial People Illustrations', categorySlug: 'illustrations', price: 2600, discountPrice: 1900, fileType: 'ai', fileSize: 22_000_000, tags: ['editorial', 'people', 'vector', 'web'], seller: 3, shortDescription: '18 sophisticated editorial illustrations of people at work, play and rest — vector source included.' },
  { name: 'Retro Pixel Art Asset Bundle', categorySlug: 'illustrations', price: 2100, discountPrice: null, fileType: 'zip', fileSize: 5_400_000, tags: ['pixel art', 'retro', 'game', 'sprites'], seller: 2, shortDescription: 'A love letter to 16-bit consoles: tilesets, sprites, UI frames and parallax backgrounds for your next game.' },
  // E-books
  { name: 'The Freelance Design Playbook', categorySlug: 'ebooks', price: 1900, discountPrice: null, fileType: 'pdf', fileSize: 6_100_000, tags: ['freelance', 'design', 'pricing', 'ebook'], seller: 0, shortDescription: 'A practical 112-page guide to pricing, proposals, client boundaries and running a calm freelance design practice.' },
  { name: 'Ship It: Launching Digital Products', categorySlug: 'ebooks', price: 2400, discountPrice: 1500, fileType: 'epub', fileSize: 2_800_000, tags: ['launch', 'marketing', 'digital products', 'guide'], seller: 1, shortDescription: 'From idea to first 100 sales: positioning, landing pages, launch checklists and post-launch growth loops.' },
  { name: 'Design Systems Field Notes', categorySlug: 'ebooks', price: 1600, discountPrice: null, fileType: 'pdf', fileSize: 4_900_000, tags: ['design systems', 'documentation', 'process'], seller: 3, shortDescription: 'Lessons from maintaining design systems in the wild — tokens, governance, adoption and documentation that gets read.' },
  // Presentation Templates
  { name: 'Pitch Deck System — 80 Slides', categorySlug: 'presentation-templates', price: 3600, discountPrice: 2800, fileType: 'zip', fileSize: 14_000_000, tags: ['pitch deck', 'startup', 'keynote', 'slides'], seller: 0, shortDescription: 'An investor-ready pitch deck system with 80 slides, 6 color themes and editable charts in Keynote, PowerPoint and Figma.' },
  { name: 'Quarterly Business Review Deck', categorySlug: 'presentation-templates', price: 2900, discountPrice: null, fileType: 'zip', fileSize: 11_500_000, tags: ['business', 'slides', 'reporting', 'corporate'], seller: 3, shortDescription: 'A clean QBR template with KPI dashboards, roadmap timelines and executive summary layouts.' },
  // Audio & Video
  { name: 'Cinematic LUT Pack — 30 Looks', categorySlug: 'audio-video', price: 2700, discountPrice: null, fileType: 'zip', fileSize: 3_400_000, tags: ['luts', 'color grading', 'premiere', 'davinci'], seller: 2, shortDescription: '30 cinematic color grading LUTs for Premiere Pro, DaVinci Resolve, Final Cut and Photoshop.' },
  { name: 'Lo-Fi Beats Producer Toolkit', categorySlug: 'audio-video', price: 3900, discountPrice: 3100, fileType: 'zip', fileSize: 680_000_000, tags: ['music', 'loops', 'samples', 'audio'], seller: 1, shortDescription: '120 royalty-free loops, 40 one-shots and 20 drum kits for making warm lo-fi hip-hop tracks.' },
  { name: 'Motion Titles & Lower Thirds', categorySlug: 'audio-video', price: 3400, discountPrice: null, fileType: 'zip', fileSize: 58_000_000, tags: ['motion', 'after effects', 'titles', 'video'], seller: 2, shortDescription: '64 animated titles, lower thirds and callouts for After Effects and Premiere Pro, with one-click color controls.' },
  { name: 'Ambient Soundscapes for Focus', categorySlug: 'audio-video', price: 1700, discountPrice: null, fileType: 'zip', fileSize: 210_000_000, tags: ['ambient', 'focus', 'audio', 'meditation'], seller: 3, shortDescription: '12 hours of calm ambient soundscapes for deep work, meditation and sleep — mastered for headphones.' },
];

const EXTRA_PRODUCTS = [
  { name: 'Notion-Style Productivity Template', categorySlug: 'website-templates', price: 2600, discountPrice: null, fileType: 'zip', fileSize: 1_800_000, tags: ['productivity', 'notion', 'template'], seller: 1, status: PRODUCT_STATUS.PENDING, shortDescription: 'A calm, all-in-one workspace template for tasks, notes and weekly reviews.' },
  { name: 'Glassmorphism Icon Pack', categorySlug: 'graphics', price: 2400, discountPrice: 1900, fileType: 'zip', fileSize: 9_100_000, tags: ['icons', 'glassmorphism', '3d'], seller: 2, status: PRODUCT_STATUS.PENDING, shortDescription: '120 frosted-glass 3D icons rendered at 1024px with transparent backgrounds.' },
  { name: 'React Native Fitness App Template', categorySlug: 'source-code', price: 6900, discountPrice: null, fileType: 'zip', fileSize: 10_400_000, tags: ['react native', 'fitness', 'expo', 'app'], seller: 0, status: PRODUCT_STATUS.PENDING, shortDescription: 'A complete fitness tracking starter with workout plans, charts and offline sync.' },
  { name: 'Clip Art Mega Bundle', categorySlug: 'illustrations', price: 1500, discountPrice: null, fileType: 'zip', fileSize: 46_000_000, tags: ['clipart', 'bundle', 'cartoon'], seller: 3, status: PRODUCT_STATUS.REJECTED, rejectionReason: 'Contains stock assets we could not verify as original work. Please replace the preview images and re-submit.', shortDescription: 'Over 900 cartoon clip art images for newsletters, worksheets and crafts.' },
  { name: 'Old HTML Email Pack', categorySlug: 'website-templates', price: 1900, discountPrice: null, fileType: 'zip', fileSize: 2_400_000, tags: ['email', 'html', 'newsletter'], seller: 1, status: PRODUCT_STATUS.ARCHIVED, shortDescription: 'A retired pack of responsive HTML email templates.' },
];

const FULL_DESCRIPTION = (product, category) =>
  `${product.shortDescription}\n\nWhat's inside\n• Carefully organised source files with a clear README and setup notes\n• Responsive layouts and states designed for real projects, not just screenshots\n• Free lifetime updates — new sections and fixes are published as versioned releases\n\nWhy creators love it\nEvery ${category.name.toLowerCase()} asset in this listing is built to be used, not just admired. ${product.name} follows a consistent spacing and type scale so you can drop it into a client project or your own product and look polished from day one.\n\nTechnical details\nDelivered as .${product.fileType.toUpperCase()} · Instant download after checkout · Single-user commercial license · Compatible with modern browsers and tools.\n\nNeed help?\nMessage the creator from their store profile — most questions are answered within one business day.`;

const REVIEW_COMMENTS = [
  'Exactly what I needed. The files were clean, well organised and easy to customise for my client project.',
  'Saved me at least a week of work. Documentation is clear and the quality is genuinely excellent.',
  'Really thoughtful details throughout. You can tell the creator actually uses this in real projects.',
  'Great value for the price. I had it set up and running the same evening.',
  'Solid pack overall. A couple of sections needed tweaking, but the creator was quick to reply.',
  'The preview screenshots do not do it justice — the source files are even better.',
  'I have bought a lot of assets like this and this one is easily in the top tier.',
  'Good quality and frequent updates. The latest release fixed the one issue I had.',
  'Straightforward download and everything matched the description. Would buy again.',
  'My team adopted this within a day. Clean structure and consistent naming everywhere.',
  'Nice attention to spacing and typography. It made our landing page look far more expensive.',
  'Works perfectly out of the box. Clear license terms too, which I appreciate as a freelancer.',
  'A little more advanced than I expected, but the README walked me through setup.',
  'Fantastic. I have already recommended it to two other designers in my Slack group.',
];

// ── User creation ─────────────────────────────────────────────────────
const tryHttpSignUp = async (email, password, name) => {
  try {
    const response = await fetch(`${env.betterAuthBaseUrl}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: env.betterAuthBaseUrl },
      body: JSON.stringify({ email, password, name }),
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) return null;
    const payload = await response.json();
    return payload?.user?.id || null;
  } catch {
    return null;
  }
};

const seedUsers = async (db) => {
  const create = async ({ name, email, password, role = ROLES.BUYER, status = USER_STATUS.ACTIVE, createdAt: explicitCreatedAt, ...rest }) => {
    let id = await tryHttpSignUp(email, password, name);
    const accountCreatedAt = explicitCreatedAt || daysAgo(randInt(30, 260));
    if (!id) {
      const _id = new mongoose.Types.ObjectId();
      await db.collection('user').insertOne({
        _id,
        name,
        email: email.toLowerCase(),
        emailVerified: true,
        image: null,
        role,
        status,
        phone: '',
        bio: '',
        wishlist: [],
        downloads: [],
        store: { name: '', description: '', contactPhone: '', portfolioUrl: '', logo: '' },
        verification: { status: VERIFICATION_STATUS.NONE, legalName: '', businessType: '', documentUrl: '', contactPhone: '', submittedAt: null, reviewedAt: null, reviewedBy: null, rejectionReason: '' },
        ...rest,
        createdAt: accountCreatedAt,
        updatedAt: accountCreatedAt,
      });
      await db.collection('account').insertOne({
        _id: new mongoose.Types.ObjectId(),
        accountId: _id.toHexString(),
        providerId: 'credential',
        userId: _id,
        password: await hashPassword(password),
        createdAt: accountCreatedAt,
        updatedAt: accountCreatedAt,
      });
      id = _id.toHexString();
    }

    const _id = new mongoose.Types.ObjectId(id);
    await db.collection('user').updateOne(
      { _id },
      {
        $set: {
          role,
          status,
          emailVerified: true,
          createdAt: accountCreatedAt,
          updatedAt: new Date(),
          ...rest,
        },
      },
      { upsert: false },
    );
    return _id;
  };

  const adminId = await create({ ...USERS.admin, password: env.SEED_ADMIN_PASSWORD, role: ROLES.ADMIN });

  const sellerIds = [];
  for (const seller of USERS.sellers) {
    const { verification, ...rest } = seller;
    const verificationDoc = {
      ...verification,
      reviewedBy: verification.reviewedAt ? adminId : null,
      rejectionReason: verification.rejectionReason || '',
    };
    // eslint-disable-next-line no-await-in-loop
    sellerIds.push(
      await create({
        ...rest,
        password: SELLER_PASSWORD,
        role: ROLES.SELLER,
        verification: verificationDoc,
        createdAt: daysAgo(180),
      }),
    );
  }

  const buyerIds = [];
  for (const buyer of USERS.buyers) {
    // eslint-disable-next-line no-await-in-loop
    buyerIds.push(await create({ ...buyer, password: BUYER_PASSWORD, role: ROLES.BUYER }));
  }

  const blockedId = await create({ ...USERS.blocked, password: BUYER_PASSWORD, role: ROLES.BUYER });
  const applicantId = await create({ ...USERS.applicant, password: BUYER_PASSWORD, role: ROLES.BUYER });
  const rejectedId = await create({ ...USERS.rejected, password: BUYER_PASSWORD, role: ROLES.BUYER });

  return { adminId, sellerIds, buyerIds, blockedId, applicantId, rejectedId };
};

// ── Platform config (categories, coupons, messages on admin doc) ──────
const buildCoupons = () => [
  { _id: new mongoose.Types.ObjectId(), code: 'PIXEL10', type: 'percent', value: 10, minOrder: 2000, maxUses: 500, usedCount: 14, usedBy: [], expiresAt: new Date(now + 60 * DAY), active: true, createdAt: daysAgo(40) },
  { _id: new mongoose.Types.ObjectId(), code: 'WELCOME5', type: 'fixed', value: 500, minOrder: 2500, maxUses: 200, usedCount: 9, usedBy: [], expiresAt: new Date(now + 45 * DAY), active: true, createdAt: daysAgo(30) },
  { _id: new mongoose.Types.ObjectId(), code: 'EXPIRED10', type: 'percent', value: 10, minOrder: 0, maxUses: null, usedCount: 31, usedBy: [], expiresAt: daysAgo(10), active: true, createdAt: daysAgo(80) },
  { _id: new mongoose.Types.ObjectId(), code: 'LIMITED', type: 'percent', value: 15, minOrder: 1500, maxUses: 5, usedCount: 5, usedBy: [], expiresAt: new Date(now + 30 * DAY), active: true, createdAt: daysAgo(20) },
];

// ── Main ──────────────────────────────────────────────────────────────
const run = async () => {
  if (env.isProd && !env.ALLOW_PROD_SEED) {
    console.error('[seed] Refusing to seed in production. Set ALLOW_PROD_SEED=true to override.');
    process.exit(1);
  }

  await mongoose.connect(env.MONGODB_URI, { dbName: env.MONGODB_DB_NAME, serverSelectionTimeoutMS: 15_000 });
  const db = mongoose.connection.db;
  console.log(`[seed] connected to "${env.MONGODB_DB_NAME}"`);

  // ── 1. Clean previous seed data ─────────────────────────────────────
  const existingSeedUsers = await db.collection('user').find({ email: { $regex: `${SEED_DOMAIN.replace('.', '\\.')}$`, $options: 'i' } }).project({ _id: 1 }).toArray();
  const seedUserIds = existingSeedUsers.map((user) => user._id);
  await Promise.all([
    db.collection('session').deleteMany({ userId: { $in: seedUserIds } }),
    db.collection('account').deleteMany({ userId: { $in: seedUserIds } }),
    db.collection('user').deleteMany({ _id: { $in: seedUserIds } }),
    Product.deleteMany({}),
    Order.deleteMany({}),
    Payment.deleteMany({}),
    Review.deleteMany({}),
    SellerApplication.deleteMany({}),
  ]);
  console.log(`[seed] cleared ${seedUserIds.length} previous demo users and all domain collections`);

  // ── 2. Users ────────────────────────────────────────────────────────
  const { adminId, sellerIds, buyerIds, blockedId, applicantId, rejectedId } = await seedUsers(db);
  console.log(`[seed] created demo users (admin, ${sellerIds.length} sellers, ${buyerIds.length} buyers + edge-case accounts)`);

  // ── 3. Platform config embedded on the admin document ──────────────
  const categories = DEFAULT_CATEGORIES.map((category) => ({ _id: new mongoose.Types.ObjectId(), ...category, active: true }));
  const coupons = buildCoupons();
  await db.collection('user').updateOne(
    { _id: adminId },
    {
      $set: {
        platform: {
          categories,
          coupons,
          messages: [
            { _id: new mongoose.Types.ObjectId(), name: 'Hannah Moore', email: 'hannah@example.com', subject: 'Invoice for team purchase', message: 'Hi! We are a team of 6 and would like to buy a few templates with a single invoice. Is that possible?', createdAt: daysAgo(3) },
            { _id: new mongoose.Types.ObjectId(), name: 'Kenji Watanabe', email: 'kenji@example.com', subject: 'Seller verification timing', message: 'I submitted my business documents two days ago. How long does verification usually take?', createdAt: daysAgo(1) },
          ],
        },
      },
    },
  );
  const categoryBySlug = new Map(categories.map((category) => [category.slug, category]));

  // ── 4. Products (covers + private sample files) ─────────────────────
  const sellerDocs = await User.find({ _id: { $in: sellerIds } }).select('name store').lean();
  const sellerById = new Map(sellerDocs.map((seller) => [String(seller._id), seller]));

  const allDefinitions = [
    ...CATALOG.map((item) => ({ ...item, status: PRODUCT_STATUS.APPROVED })),
    ...EXTRA_PRODUCTS,
  ];
  const sampleFiles = await uploadSampleFiles(allDefinitions);

  const slugify = (value) => value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const productDocs = [];

  for (let index = 0; index < allDefinitions.length; index += 1) {
    const def = allDefinitions[index];
    const category = categoryBySlug.get(def.categorySlug);
    const sellerId = sellerIds[def.seller];
    const seller = sellerById.get(String(sellerId));
    const isApproved = def.status === PRODUCT_STATUS.APPROVED;
    const createdDaysAgo = isApproved ? 300 - index * 8 : index % 2 === 0 ? 1.5 : 9;

    const cover = await uploadCover({ title: def.name, category: category.name, tint: category.tint, fileType: def.fileType, variant: index });
    const previews = isApproved
      ? await Promise.all([1, 2].map((variant) => uploadCover({ title: def.name, category: category.name, tint: category.tint, fileType: def.fileType, variant: index + variant })))
      : [];

    const fileMeta = sampleFiles.get(def.fileType);
    const hasDiscount = def.discountPrice !== null && def.discountPrice !== undefined && def.discountPrice < def.price;

    productDocs.push({
      _id: new mongoose.Types.ObjectId(),
      name: def.name,
      slug: slugify(def.name),
      categorySlug: category.slug,
      categoryName: category.name,
      shortDescription: def.shortDescription,
      fullDescription: FULL_DESCRIPTION(def, category),
      thumbnail: cover,
      previewImages: previews,
      file: {
        key: fileMeta.key,
        name: `${slugify(def.name)}.${def.fileType}`,
        format: def.fileType,
        bytes: fileMeta.bytes,
        uploadedAt: daysAgo(createdDaysAgo),
      },
      price: def.price,
      discountPrice: hasDiscount ? def.discountPrice : null,
      effectivePrice: hasDiscount ? def.discountPrice : def.price,
      tags: def.tags,
      fileType: def.fileType,
      fileSize: def.fileSize,
      status: def.status,
      rejectionReason: def.rejectionReason || '',
      sellerId,
      sellerName: seller?.name || '',
      sellerStoreName: seller?.store?.name || '',
      ratingAvg: 0,
      ratingCount: 0,
      totalSales: 0,
      updates: [],
      approvedAt: isApproved ? daysAgo(createdDaysAgo - 2) : null,
      createdAt: daysAgo(createdDaysAgo),
      updatedAt: daysAgo(createdDaysAgo),
    });
  }

  await Product.insertMany(productDocs);
  const approved = productDocs.filter((product) => product.status === PRODUCT_STATUS.APPROVED);
  console.log(`[seed] inserted ${productDocs.length} products (${approved.length} approved, ${productDocs.length - approved.length} pending/rejected/archived)`);

  // ── 5. Product updates (for "Updated" badges in buyer library) ──────
  const findProduct = (nameStart) => productDocs.find((product) => product.name.startsWith(nameStart));
  const updatePlan = [
    [findProduct('Lumen SaaS Landing Kit'), [
      { version: '1.1.0', title: 'Added dark mode sections', notes: 'Every section now ships with a dark variant and matching tokens.', createdAt: daysAgo(21) },
      { version: '1.2.0', title: 'New pricing table + FAQ blocks', notes: 'Two new conversion blocks, plus improved mobile navigation.', createdAt: daysAgo(4) },
    ]],
    [findProduct('Figma Dashboard UI Kit'), [
      { version: '1.1.0', title: '24 new chart widgets', notes: 'Line, bar, donut and sparkline components with auto-layout.', createdAt: daysAgo(7) },
    ]],
    [findProduct('Next.js Commerce Starter'), [
      { version: '1.1.0', title: 'Upgraded to Next.js 16 + Stripe v2', notes: 'Refreshed dependencies and added a webhook signature example.', createdAt: daysAgo(3) },
    ]],
    [findProduct('Editorial People Illustrations'), [
      { version: '1.1.0', title: '6 new illustrations added', notes: 'Remote-work scenes added to the vector source files.', createdAt: daysAgo(12) },
    ]],
  ];
  for (const [product, updates] of updatePlan) {
    if (!product) continue;
    product.updates = updates.map((update) => ({ _id: new mongoose.Types.ObjectId(), ...update }));
    await Product.updateOne({ _id: product._id }, { $set: { updates: product.updates } });
  }

  // ── 6. Orders + payments over the last 8 months ─────────────────────
  const orderNumberUsed = new Set();
  const makeOrderNumber = (date) => {
    const yy = String(date.getFullYear()).slice(-2);
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const dd = String(date.getDate()).padStart(2, '0');
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let suffix;
    do {
      suffix = '';
      for (let i = 0; i < 4; i += 1) suffix += alphabet[Math.floor(rng() * alphabet.length)];
    } while (orderNumberUsed.has(`PM-${yy}${mm}${dd}-${suffix}`));
    orderNumberUsed.add(`PM-${yy}${mm}${dd}-${suffix}`);
    return `PM-${yy}${mm}${dd}-${suffix}`;
  };

  const buyers = await User.find({ _id: { $in: buyerIds } }).select('name email').lean();
  const buyerById = new Map(buyers.map((buyer) => [String(buyer._id), buyer]));

  const allocate = (items, discountAmount) => {
    if (!discountAmount) return;
    const subtotal = items.reduce((sum, item) => sum + item.lineTotal, 0);
    let remaining = Math.min(discountAmount, subtotal);
    items.forEach((item, index) => {
      if (remaining <= 0) return;
      const share = index === items.length - 1
        ? Math.min(item.lineTotal, remaining)
        : Math.min(item.lineTotal, Math.round((item.lineTotal / subtotal) * discountAmount), remaining);
      item.lineTotal -= share;
      remaining -= share;
    });
  };

  const orderDocs = [];
  const paymentDocs = [];
  const salesByProduct = new Map();
  const ownedByBuyer = new Map(buyerIds.map((id) => [String(id), []]));
  const couponByCode = new Map(coupons.map((coupon) => [coupon.code, coupon]));
  const buyerCouponUsed = new Set();

  const PAID_ORDERS = 44;
  for (let i = 0; i < PAID_ORDERS; i += 1) {
    // Spread evenly from ~8 months ago to yesterday so every chart month has bars.
    const day = 1 + Math.round(((PAID_ORDERS - 1 - i) / (PAID_ORDERS - 1)) * 232) + randInt(0, 2);
    const paidAt = daysAgo(day, randInt(1, 20));
    const buyer = buyers[i % buyers.length];
    const buyerId = buyer._id;

    // 1–3 distinct products; sometimes force a multi-seller basket.
    const itemCount = i % 6 === 0 ? 3 : i % 3 === 0 ? 2 : 1;
    let chosen = pickMany(approved, itemCount);
    if (itemCount > 1) {
      const firstSeller = String(chosen[0].sellerId);
      if (!chosen.some((product) => String(product.sellerId) !== firstSeller)) {
        const other = pick(approved.filter((product) => String(product.sellerId) !== firstSeller && !chosen.includes(product)));
        if (other) chosen = [...chosen.slice(0, -1), other];
      }
    }

    const items = chosen.map((product) => ({
      productId: product._id,
      name: product.name,
      slug: product.slug,
      thumbnail: product.thumbnail.url,
      categorySlug: product.categorySlug,
      sellerId: product.sellerId,
      sellerName: product.sellerStoreName || product.sellerName,
      regularPrice: product.price,
      unitPrice: product.effectivePrice,
      quantity: 1,
      lineTotal: product.effectivePrice,
    }));
    const subtotal = items.reduce((sum, item) => sum + item.lineTotal, 0);

    // Coupons on some orders (never reused by the same buyer).
    let coupon = null;
    const couponCandidate = i % 6 === 1 ? 'PIXEL10' : i % 8 === 3 ? 'WELCOME5' : null;
    if (couponCandidate && subtotal >= couponByCode.get(couponCandidate).minOrder && !buyerCouponUsed.has(`${buyerId}:${couponCandidate}`)) {
      const def = couponByCode.get(couponCandidate);
      const discountAmount = def.type === 'percent' ? Math.round((subtotal * def.value) / 100) : Math.min(def.value, subtotal);
      coupon = { code: def.code, type: def.type, value: def.value, discountAmount };
      buyerCouponUsed.add(`${buyerId}:${couponCandidate}`);
      def.usedBy.push(String(buyerId));
    }

    const discount = coupon?.discountAmount || 0;
    allocate(items, discount);
    const total = items.reduce((sum, item) => sum + item.lineTotal, 0);
    const orderNumber = makeOrderNumber(paidAt);

    const orderId = new mongoose.Types.ObjectId();
    orderDocs.push({
      _id: orderId,
      orderNumber,
      buyerId,
      buyerName: buyer.name,
      buyerEmail: buyer.email,
      items,
      coupon,
      subtotal,
      discount,
      total,
      currency: 'usd',
      status: ORDER_STATUS.PAID,
      stripeSessionId: `cs_test_seed_${orderId.toHexString().slice(-14)}`,
      paymentIntentId: `pi_3Seed${orderId.toHexString().slice(-12)}`,
      paidAt,
      failureReason: '',
      createdAt: new Date(paidAt.getTime() - 6 * 60 * 1000),
      updatedAt: paidAt,
    });

    paymentDocs.push({
      _id: new mongoose.Types.ObjectId(),
      orderId,
      orderNumber,
      buyerId,
      buyerName: buyer.name,
      buyerEmail: buyer.email,
      transactionId: `pi_3Seed${orderId.toHexString().slice(-12)}`,
      gateway: 'stripe',
      amount: total,
      currency: 'usd',
      status: PAYMENT_STATUS.PAID,
      validationDate: paidAt,
      gatewayRef: {
        sessionId: `cs_test_seed_${orderId.toHexString().slice(-14)}`,
        paymentIntentId: `pi_3Seed${orderId.toHexString().slice(-12)}`,
        receiptUrl: `https://pay.stripe.com/receipts/seed_${orderId.toHexString().slice(-8)}`,
        paymentMethodType: 'card',
        cardBrand: pick(['visa', 'mastercard', 'amex']),
        cardLast4: String(randInt(1000, 9999)),
        livemode: false,
        verifiedVia: i % 3 === 0 ? 'webhook' : 'verify',
      },
      createdAt: new Date(paidAt.getTime() - 5 * 60 * 1000),
      updatedAt: paidAt,
    });

    for (const item of items) {
      const key = String(item.productId);
      salesByProduct.set(key, (salesByProduct.get(key) || 0) + 1);
      ownedByBuyer.get(String(buyerId)).push({ product: chosen.find((p) => String(p._id) === key), orderId, orderNumber, paidAt });
    }
  }

  // Two pending orders + one cancelled order for a fuller admin view.
  const edgeOrders = [
    { buyerIndex: 0, status: ORDER_STATUS.PENDING, days: 0.2, productIndex: 0 },
    { buyerIndex: 1, status: ORDER_STATUS.PENDING, days: 0.5, productIndex: 5 },
    { buyerIndex: 2, status: ORDER_STATUS.CANCELLED, days: 3, productIndex: 8 },
  ];
  for (const edge of edgeOrders) {
    const product = approved[edge.productIndex];
    const buyer = buyers[edge.buyerIndex];
    const createdAt = daysAgo(edge.days);
    const orderId = new mongoose.Types.ObjectId();
    const orderNumber = makeOrderNumber(createdAt);
    const item = {
      productId: product._id,
      name: product.name,
      slug: product.slug,
      thumbnail: product.thumbnail.url,
      categorySlug: product.categorySlug,
      sellerId: product.sellerId,
      sellerName: product.sellerStoreName || product.sellerName,
      regularPrice: product.price,
      unitPrice: product.effectivePrice,
      quantity: 1,
      lineTotal: product.effectivePrice,
    };
    orderDocs.push({
      _id: orderId,
      orderNumber,
      buyerId: buyer._id,
      buyerName: buyer.name,
      buyerEmail: buyer.email,
      items: [item],
      coupon: null,
      subtotal: item.lineTotal,
      discount: 0,
      total: item.lineTotal,
      currency: 'usd',
      status: edge.status,
      stripeSessionId: `cs_test_seed_${orderId.toHexString().slice(-14)}`,
      paymentIntentId: null,
      paidAt: null,
      failureReason: '',
      createdAt,
      updatedAt: createdAt,
    });
    paymentDocs.push({
      _id: new mongoose.Types.ObjectId(),
      orderId,
      orderNumber,
      buyerId: buyer._id,
      buyerName: buyer.name,
      buyerEmail: buyer.email,
      transactionId: '',
      gateway: 'stripe',
      amount: item.lineTotal,
      currency: 'usd',
      status: edge.status === ORDER_STATUS.CANCELLED ? PAYMENT_STATUS.CANCELLED : PAYMENT_STATUS.PENDING,
      validationDate: null,
      gatewayRef: { sessionId: `cs_test_seed_${orderId.toHexString().slice(-14)}`, paymentIntentId: '', receiptUrl: '', paymentMethodType: '', cardBrand: '', cardLast4: '', livemode: false, verifiedVia: 'none' },
      createdAt,
      updatedAt: createdAt,
    });
  }

  await Order.insertMany(orderDocs);
  await Payment.insertMany(paymentDocs);

  // Backfill totalSales from paid orders.
  for (const [productId, units] of salesByProduct.entries()) {
    await Product.updateOne({ _id: productId }, { $set: { totalSales: units } });
  }
  // Keep the denormalized coupon counters consistent with seeded usage.
  for (const coupon of coupons) {
    coupon.usedCount = Math.max(coupon.usedCount || 0, coupon.usedBy.length);
    if (coupon.code === 'LIMITED') coupon.usedCount = coupon.maxUses;
  }
  await db.collection('user').updateOne({ _id: adminId }, { $set: { 'platform.coupons': coupons } });
  console.log(`[seed] inserted ${orderDocs.length} orders and ${paymentDocs.length} payments`);

  // ── 7. Reviews from verified purchases ──────────────────────────────
  const reviewDocs = [];
  const reviewedPairs = new Set();
  const commentPool = [...REVIEW_COMMENTS];
  // Shuffle the comment pool deterministically.
  for (let i = commentPool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [commentPool[i], commentPool[j]] = [commentPool[j], commentPool[i]];
  }

  for (const [buyerKey, purchases] of ownedByBuyer.entries()) {
    const buyer = buyerById.get(buyerKey);
    const uniqueProducts = [];
    const seenProducts = new Set();
    for (const purchase of purchases) {
      const key = String(purchase.product._id);
      if (seenProducts.has(key)) continue;
      seenProducts.add(key);
      uniqueProducts.push(purchase);
    }
    // Each buyer reviews 4–6 of the products they bought.
    const targets = pickMany(uniqueProducts, Math.min(uniqueProducts.length, randInt(4, 6)));
    for (const target of targets) {
      const pair = `${buyerKey}:${target.product._id}`;
      if (reviewedPairs.has(pair)) continue;
      reviewedPairs.add(pair);

      const rating = pick([5, 5, 5, 5, 4, 4, 4, 3]);
      const comment = commentPool[reviewDocs.length % commentPool.length];
      let createdAt = new Date(target.paidAt.getTime() + randInt(2, 12) * DAY);
      if (createdAt.getTime() > now - 60 * 60 * 1000) createdAt = new Date(now - randInt(2, 30) * 60 * 60 * 1000);

      reviewDocs.push({
        _id: new mongoose.Types.ObjectId(),
        productId: target.product._id,
        productName: target.product.name,
        productSlug: target.product.slug,
        sellerId: target.product.sellerId,
        buyerId: buyer._id,
        buyerName: buyer.name,
        buyerImage: null,
        orderId: target.orderId,
        rating,
        comment,
        isRemoved: false,
        removalReason: '',
        removedAt: null,
        removedBy: null,
        createdAt,
        updatedAt: createdAt,
      });
    }
  }

  await Review.insertMany(reviewDocs);

  // Backfill ratingAvg / ratingCount from reviews.
  const ratingAgg = new Map();
  for (const review of reviewDocs) {
    const key = String(review.productId);
    const entry = ratingAgg.get(key) || { sum: 0, count: 0 };
    entry.sum += review.rating;
    entry.count += 1;
    ratingAgg.set(key, entry);
  }
  for (const [productId, entry] of ratingAgg.entries()) {
    await Product.updateOne({ _id: productId }, { $set: { ratingAvg: round2(entry.sum / entry.count), ratingCount: entry.count } });
  }
  console.log(`[seed] inserted ${reviewDocs.length} verified-purchase reviews`);

  // ── 8. Wishlists + download history ─────────────────────────────────
  const wishlistPlan = [
    [buyerIds[0], [1, 4, 12, 18]],
    [buyerIds[1], [3, 9, 21]],
    [buyerIds[2], [6, 15]],
    [buyerIds[3], [0, 10, 16, 19]],
  ];
  for (const [buyerId, indexes] of wishlistPlan) {
    const ids = indexes.map((index) => approved[index]._id).filter((id) => !ownedByBuyer.get(String(buyerId)).some((purchase) => String(purchase.product._id) === String(id)));
    await User.updateOne({ _id: buyerId }, { $addToSet: { wishlist: { $each: ids } } });
  }

  const buyer1Purchases = ownedByBuyer.get(String(buyerIds[0]));
  const downloadEntries = buyer1Purchases.slice(0, 4).map((purchase, index) => ({
    productId: purchase.product._id,
    lastAccessedAt: daysAgo(index * 2 + 1, 3),
    count: 4 - index,
  }));
  if (downloadEntries.length > 0) {
    await User.updateOne({ _id: buyerIds[0] }, { $set: { downloads: downloadEntries } });
  }

  // ── 9. Seller applications ──────────────────────────────────────────
  await SellerApplication.insertMany([
    {
      userId: applicantId,
      userEmail: USERS.applicant.email,
      userName: USERS.applicant.name,
      userImage: null,
      storeName: 'Vector Vale',
      storeDescription: 'Hand-drawn vector illustration packs and editorial icon sets for product teams and publishers.',
      portfolioUrl: 'https://vectorvale.example.com',
      experience: 'I have worked as a freelance illustrator for 6 years and sold 2,000+ packs on other marketplaces.',
      contactPhone: '+1 (212) 555-0163',
      status: APPLICATION_STATUS.PENDING,
      rejectionReason: '',
      reviewedBy: null,
      reviewedAt: null,
      createdAt: daysAgo(2),
      updatedAt: daysAgo(2),
    },
    {
      userId: rejectedId,
      userEmail: USERS.rejected.email,
      userName: USERS.rejected.name,
      userImage: null,
      storeName: 'Becker Bundles',
      storeDescription: 'Bundle packs of templates and graphics for small businesses.',
      portfolioUrl: '',
      experience: 'Hobbyist designer.',
      contactPhone: '',
      status: APPLICATION_STATUS.REJECTED,
      rejectionReason: 'Please share a portfolio with 3–5 examples of your original work and re-apply.',
      reviewedBy: adminId,
      reviewedAt: daysAgo(9),
      createdAt: daysAgo(11),
      updatedAt: daysAgo(9),
    },
  ]);

  // ── 10. Summary ─────────────────────────────────────────────────────
  console.log('\n[seed] done — demo accounts');
  console.log('  Admin          admin@pixelmart.dev / Admin@123');
  console.log(`  Sellers        seller1..seller4@pixelmart.dev / ${SELLER_PASSWORD}`);
  console.log(`  Buyers         buyer1..buyer4@pixelmart.dev / ${BUYER_PASSWORD}`);
  console.log(`  Blocked buyer  blocked@pixelmart.dev / ${BUYER_PASSWORD}`);
  console.log(`  Applicant      applicant@pixelmart.dev / ${BUYER_PASSWORD} (pending seller application)`);
  console.log(`  Rejected       rejected@pixelmart.dev / ${BUYER_PASSWORD} (rejected seller application)`);
  console.log('  Coupons        PIXEL10 · WELCOME5 · EXPIRED10 · LIMITED');
  console.log(`  Sample files   ${features.cloudinary ? 'uploaded privately to Cloudinary' : 'placeholder keys (configure Cloudinary to test real downloads)'}`);
  console.log(`  Covers         ${features.cloudinary ? 'uploaded to Cloudinary' : 'inline SVG data URLs'}\n`);

  await mongoose.disconnect();
};

run().catch(async (error) => {
  console.error('[seed] failed:', error);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
