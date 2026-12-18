import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';

const getRequestPath = (req) => {
  const originalUrl =
    typeof req?.originalUrl === 'string' ? req.originalUrl : req?.url;

  if (typeof originalUrl !== 'string') {
    return '';
  }

  return originalUrl.split('?', 1)[0].replace(/\/+$/, '') || '/';
};

const UPDATE_USER_PATH_PATTERN = /^\/api\/users\/[^/]+$/;

const isCreateUserRequest = (req) =>
  req?.method === 'POST' &&
  getRequestPath(req).toLowerCase() === '/api/users';

const isUpdateUserRequest = (req) =>
  req?.method === 'PATCH' &&
  UPDATE_USER_PATH_PATTERN.test(getRequestPath(req).toLowerCase());

const isUserWriteRequest = (req) =>
  isCreateUserRequest(req) || isUpdateUserRequest(req);

const getUserWriteLogMessage = (req) =>
  isCreateUserRequest(req)
    ? 'POST /api/users: error interno durante la creación de usuario'
    : 'PATCH /api/users/:id: error interno durante la actualización de usuario';

const normalizeError = (error, req) => {
  const isUserWrite = isUserWriteRequest(req);

  if (error instanceof ApiError) {
    return error;
  }

  if (
    isUpdateUserRequest(req) &&
    error.type === 'charset.unsupported' &&
    error.status === 415
  ) {
    return new ApiError(
      415,
      'El conjunto de caracteres del contenido no está soportado',
      'UNSUPPORTED_MEDIA_TYPE',
    );
  }

  if (
    isUserWrite &&
    (error.type === 'entity.too.large' ||
      error.status === 413 ||
      error.statusCode === 413)
  ) {
    return new ApiError(
      413,
      'El cuerpo de la solicitud es demasiado grande',
      'PAYLOAD_TOO_LARGE',
    );
  }

  if (error instanceof SyntaxError && error.status === 400 && 'body' in error) {
    return isUserWrite
      ? new ApiError(400, 'Datos inválidos', 'VALIDATION_ERROR')
      : new ApiError(
          400,
          'El cuerpo de la solicitud no es JSON válido',
          'INVALID_JSON',
        );
  }

  if (error.name === 'ValidationError') {
    const details = Object.values(error.errors || {}).map((item) => ({
      field: item.path,
      message: item.message,
    }));

    return new ApiError(
      isUserWrite ? 400 : 422,
      'Datos inválidos',
      'VALIDATION_ERROR',
      details,
    );
  }

  if (error.name === 'CastError') {
    return new ApiError(
      400,
      `Valor inválido para el campo ${error.path}`,
      'CAST_ERROR',
    );
  }

  if (error.code === 11000) {
    if (isUserWrite) {
      return new ApiError(
        409,
        'El email ya está registrado',
        'EMAIL_ALREADY_EXISTS',
      );
    }

    const field = Object.keys(error.keyValue || {})[0] || 'campo';

    return new ApiError(
      409,
      `El ${field} ya está registrado`,
      'DUPLICATE_KEY',
      [{ field }],
    );
  }

  return new ApiError(500, 'Error interno del servidor', 'INTERNAL_ERROR');
};

export const errorHandler = (error, req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }

  const normalizedError = normalizeError(error, req);

  if (normalizedError.statusCode >= 500) {
    if (isUserWriteRequest(req)) {
      console.error(getUserWriteLogMessage(req));
    } else {
      console.error(error);
    }
  }

  const response = {
    error: {
      message: normalizedError.message,
      code: normalizedError.code,
    },
  };

  if (normalizedError.details !== undefined) {
    response.error.details = normalizedError.details;
  }

  if (
    env.nodeEnv === 'development' &&
    normalizedError.statusCode >= 500 &&
    !isUserWriteRequest(req)
  ) {
    response.error.stack = error.stack;
  }

  res.status(normalizedError.statusCode).json(response);
};
