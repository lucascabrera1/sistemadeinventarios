import { Router } from 'express';
import {
  createUser,
  getUserDetail,
  getUsers,
  updateUser,
} from '../controllers/users.controller.js';
import { authorizeRoles, requireAuth } from '../middlewares/auth.js';
import { ApiError } from '../utils/ApiError.js';

const JSON_MEDIA_TYPE = 'application/json';

const router = Router();

const noStore = (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
};

const requireJsonContentType = (req, _res, next) => {
  const contentType = req.get('content-type');
  const mediaType = contentType
    ?.split(';', 1)[0]
    .trim()
    .toLowerCase();

  if (mediaType !== JSON_MEDIA_TYPE) {
    next(
      new ApiError(
        415,
        'El tipo de contenido debe ser application/json',
        'UNSUPPORTED_MEDIA_TYPE',
      ),
    );
    return;
  }

  next();
};

router.get('/', requireAuth, authorizeRoles('admin'), getUsers);
router.post(
  '/',
  requireAuth,
  authorizeRoles('admin'),
  requireJsonContentType,
  createUser,
);
router.patch(
  '/:id',
  requireAuth,
  authorizeRoles('admin'),
  requireJsonContentType,
  updateUser,
);
router.get('/:id', requireAuth, authorizeRoles('admin'), getUserDetail);

router.use((error, req, _res, next) => {
  if (error instanceof URIError && error.status === 400) {
    const isUpdate = req.method === 'PATCH';
    const code = isUpdate ? 'VALIDATION_ERROR' : 'BAD_REQUEST';
    const details = isUpdate
      ? [
          {
            field: 'id',
            message: 'El ID de usuario no tiene un formato válido',
          },
        ]
      : undefined;

    next(new ApiError(400, 'ID de usuario inválido', code, details));
    return;
  }

  next(error);
});

export { noStore };
export default router;
