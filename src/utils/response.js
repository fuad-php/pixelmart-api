export const sendSuccess = (res, data, { meta, status = 200, message } = {}) => {
  const body = { success: true, data };
  if (meta !== undefined) body.meta = meta;
  if (message) body.message = message;
  return res.status(status).json(body);
};

export const sendCreated = (res, data, options = {}) =>
  sendSuccess(res, data, { ...options, status: 201 });

export const sendNoContent = (res) => res.status(204).end();

export default sendSuccess;
