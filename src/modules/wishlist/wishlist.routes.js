import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ApiError } from '../../utils/ApiError.js';
import { sendSuccess } from '../../utils/response.js';
import { objectIdSchema, validate } from '../../middlewares/validate.js';
import { verifyBuyer, verifyToken } from '../../middlewares/auth.js';
import { User } from '../../models/User.js';
import { Product } from '../../models/Product.js';
import { PRODUCT_STATUS } from '../../config/constants.js';
import { publicProduct } from '../../utils/serializers.js';

export const wishlistRouter = Router();
wishlistRouter.use(verifyToken, verifyBuyer);

const paramsSchema = z.object({ productId: objectIdSchema(z) });

wishlistRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.user.id).select('wishlist').lean();
    const ids = (user?.wishlist || []).map(String);
    if (ids.length === 0) return sendSuccess(res, []);

    const products = await Product.find({ _id: { $in: ids }, status: PRODUCT_STATUS.APPROVED }).lean();
    const byId = new Map(products.map((product) => [String(product._id), product]));
    // Preserve the order in which items were saved; drop products no longer available.
    const items = ids.map((id) => byId.get(id)).filter(Boolean).map(publicProduct);
    return sendSuccess(res, items);
  }),
);

wishlistRouter.post(
  '/:productId',
  validate({ params: paramsSchema }),
  asyncHandler(async (req, res) => {
    const product = await Product.findOne({ _id: req.params.productId, status: PRODUCT_STATUS.APPROVED }).select('_id').lean();
    if (!product) throw ApiError.notFound('Product not found or not available.', 'PRODUCT_NOT_FOUND');

    // $addToSet prevents duplicate wishlist entries.
    await User.updateOne({ _id: req.user.id }, { $addToSet: { wishlist: product._id } });
    return sendSuccess(res, { productId: String(product._id), saved: true }, { message: 'Saved to your wishlist.' });
  }),
);

wishlistRouter.delete(
  '/:productId',
  validate({ params: paramsSchema }),
  asyncHandler(async (req, res) => {
    await User.updateOne({ _id: req.user.id }, { $pull: { wishlist: req.params.productId } });
    return sendSuccess(res, { productId: req.params.productId, saved: false }, { message: 'Removed from your wishlist.' });
  }),
);
