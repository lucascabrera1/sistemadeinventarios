import { Router } from 'express';
import {
  getCsrfToken,
  getMe,
  login,
  logout,
} from '../controllers/auth.controller.js';
import { requireAuth, requireGuest } from '../middlewares/auth.js';

const router = Router();

const noStore = (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
};

router.get('/csrf', getCsrfToken);
router.get('/me', noStore, requireAuth, getMe);
router.post('/login', requireGuest, login);
router.post('/logout', noStore, requireAuth, logout);

export default router;
