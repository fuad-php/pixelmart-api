import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendCreated } from '../../utils/response.js';
import { validate } from '../../middlewares/validate.js';
import { writeLimiter } from '../../middlewares/rateLimit.js';
import { mutatePlatform } from '../platform/platform.service.js';

export const contactRouter = Router();

const contactSchema = z.object({
  name: z.string().trim().min(2, 'Please enter your name').max(80, 'Name is too long'),
  email: z.email('Please enter a valid email address').max(120),
  subject: z.string().trim().min(3, 'Subject must be at least 3 characters').max(120, 'Subject is too long'),
  message: z.string().trim().min(10, 'Message must be at least 10 characters').max(2000, 'Message is too long'),
});

contactRouter.post(
  '/',
  writeLimiter,
  validate({ body: contactSchema }),
  asyncHandler(async (req, res) => {
    try {
      // Contact messages are embedded on the platform config document (no extra collection).
      await mutatePlatform((platform) => {
        platform.messages.push({ _id: new mongoose.Types.ObjectId(), ...req.body, createdAt: new Date() });
        if (platform.messages.length > 200) {
          platform.messages = platform.messages.slice(-200);
        }
      });
    } catch (error) {
      // Never fail the contact form because platform storage is not ready; keep a server log instead.
      console.warn('[contact] message could not be stored:', error?.message, '| from:', req.body.email);
    }

    return sendCreated(res, { received: true }, {
      message: 'Thanks for reaching out! Our team usually replies within one business day.',
    });
  }),
);
