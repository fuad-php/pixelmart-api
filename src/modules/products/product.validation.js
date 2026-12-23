import { z } from 'zod';

export const imageInputSchema = z.object({
  url: z.string().trim().url('Image must be a valid URL (https://...)'),
  publicId: z.string().trim().max(250).optional().nullable(),
});

const baseProductSchema = z.object({
  name: z.string().trim().min(3, 'Product name must be at least 3 characters').max(120, 'Product name is too long'),
  categorySlug: z.string().trim().min(2, 'Please choose a category').max(60),
  shortDescription: z
    .string()
    .trim()
    .min(20, 'Short description must be at least 20 characters')
    .max(240, 'Short description must be 240 characters or fewer'),
  fullDescription: z
    .string()
    .trim()
    .min(40, 'Full description must be at least 40 characters')
    .max(8000, 'Full description is too long'),
  thumbnail: imageInputSchema,
  previewImages: z.array(imageInputSchema).max(4, 'You can add up to 4 preview images').optional(),
  // Amounts are integer cents.
  price: z
    .number({ error: 'Regular price is required' })
    .int('Price must be a whole number of cents')
    .min(100, 'Regular price must be at least $1.00')
    .max(10_000_000, 'Regular price is too high'),
  discountPrice: z
    .number({ error: 'Discount price must be a number' })
    .int('Discount price must be a whole number of cents')
    .min(100, 'Discount price must be at least $1.00')
    .max(10_000_000, 'Discount price is too high')
    .nullable()
    .optional(),
  tags: z
    .array(z.string().trim().min(2, 'Tags must be at least 2 characters').max(24, 'Tags must be 24 characters or fewer'))
    .min(1, 'Add at least one tag')
    .max(8, 'You can add up to 8 tags'),
  file: z.object({
    token: z.string().min(10, 'Upload the digital product file before saving'),
    name: z.string().trim().max(200).optional(),
    bytes: z.number().int().positive().optional(),
    format: z.string().trim().max(10).optional(),
  }),
});

const checkDiscount = (data, ctx) => {
  if (data.discountPrice !== null && data.discountPrice !== undefined && data.price !== undefined) {
    if (data.discountPrice >= data.price) {
      ctx.addIssue({
        code: 'custom',
        path: ['discountPrice'],
        message: 'Discount price must be lower than the regular price',
      });
    }
  }
};

export const createProductSchema = baseProductSchema.superRefine(checkDiscount);

export const updateProductSchema = baseProductSchema
  .partial()
  .superRefine(checkDiscount)
  .refine((data) => Object.keys(data).length > 0, 'Nothing to update');

export const normalizeTags = (tags = []) => {
  const seen = new Set();
  const result = [];
  for (const raw of tags) {
    const tag = String(raw).trim().replace(/\s+/g, ' ');
    const key = tag.toLowerCase();
    if (!tag || seen.has(key)) continue;
    seen.add(key);
    result.push(tag);
  }
  return result;
};
