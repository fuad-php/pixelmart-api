import Stripe from 'stripe';
import { env, features } from './env.js';
import { ApiError } from '../utils/ApiError.js';

export const stripe = features.stripe
  ? new Stripe(env.STRIPE_SECRET_KEY, { maxNetworkRetries: 2, timeout: 20_000 })
  : null;

export const requireStripe = () => {
  if (!stripe) {
    throw ApiError.unavailable('Online payments are not configured yet. Please try again later.', 'PAYMENTS_NOT_CONFIGURED');
  }
  return stripe;
};

export default stripe;
