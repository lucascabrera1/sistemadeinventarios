import { parseCookieHeader } from '../utils/cookies.js';

const parseCookies = (req, _res, next) => {
  const { cookies, duplicates } = parseCookieHeader(req.headers.cookie);

  req.cookies = cookies;
  req.cookieDuplicates = duplicates;

  next();
};

export { parseCookies };
