import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import { validate } from '../../middlewares/validate.js';
import { aiLimiter } from '../../middlewares/rateLimit.js';
import { getRecommendations } from './ai.service.js';

export const aiRouter = Router();

const bodySchema = z.object({
  query: z
    .string({ error: 'Describe what you are looking for' })
    .trim()
    .min(3, 'Tell Pixel AI a little more (at least 3 characters)')
    .max(300, 'Please keep your request under 300 characters'),
});

aiRouter.post(
  '/recommend',
  aiLimiter,
  validate({ body: bodySchema }),
  asyncHandler(async (req, res) => {
    const result = await getRecommendations(req.body.query);
    return sendSuccess(res, result);
  }),
);
