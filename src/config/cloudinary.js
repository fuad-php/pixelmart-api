import { v2 as cloudinary } from 'cloudinary';
import { env, features } from './env.js';
import { ApiError } from '../utils/ApiError.js';

if (features.cloudinary) {
  cloudinary.config({
    cloud_name: env.CLOUDINARY_CLOUD_NAME,
    api_key: env.CLOUDINARY_API_KEY,
    api_secret: env.CLOUDINARY_API_SECRET,
    secure: true,
  });
}

export const isCloudinaryEnabled = () => features.cloudinary;

export const requireCloudinary = () => {
  if (!features.cloudinary) {
    throw ApiError.unavailable('File storage is not configured yet. Please try again later.', 'STORAGE_NOT_CONFIGURED');
  }
  return cloudinary;
};

/**
 * Uploads an in-memory buffer to Cloudinary.
 * Public images use resource_type "image" / type "upload".
 * Private product files use resource_type "raw" / type "private".
 */
export const uploadBuffer = (buffer, options = {}) => {
  const client = requireCloudinary();
  const {
    folder = 'pixelmart/misc',
    resourceType = 'image',
    deliveryType = 'upload',
    publicId,
    filename,
    format,
    tags,
  } = options;

  return new Promise((resolve, reject) => {
    const uploadOptions = {
      folder,
      resource_type: resourceType,
      type: deliveryType,
      unique_filename: true,
      overwrite: false,
      use_filename: Boolean(filename),
      ...(filename ? { filename } : {}),
      ...(format ? { format } : {}),
      ...(publicId ? { public_id: publicId } : {}),
      ...(tags ? { tags } : {}),
    };

    const stream = client.uploader.upload_stream(uploadOptions, (error, result) => {
      if (error) return reject(error);
      return resolve(result);
    });
    stream.end(buffer);
  });
};

export const destroyAsset = async (publicId, { resourceType = 'image', deliveryType = 'upload' } = {}) => {
  if (!features.cloudinary || !publicId) return null;
  try {
    return await cloudinary.uploader.destroy(publicId, {
      resource_type: resourceType,
      type: deliveryType,
      invalidate: true,
    });
  } catch (error) {
    console.warn('[cloudinary] destroy failed:', error?.message);
    return null;
  }
};

/**
 * Builds a short-lived signed URL for a privately stored raw product file.
 */
export const createPrivateDownloadUrl = (publicId, format, ttlSeconds = 300) => {
  requireCloudinary();
  const expiresAt = Math.floor(Date.now() / 1000) + ttlSeconds;
  const normalizedFormat = String(format || '').toLowerCase();
  // Cloudinary keeps the file extension inside the public_id of raw assets.
  const rawPublicId =
    normalizedFormat && !String(publicId).toLowerCase().endsWith(`.${normalizedFormat}`)
      ? `${publicId}.${normalizedFormat}`
      : publicId;
  const url = cloudinary.utils.private_download_url(rawPublicId, normalizedFormat, {
    resource_type: 'raw',
    type: 'private',
    expires_at: expiresAt,
  });
  return { url, expiresAt };
};

export default cloudinary;
