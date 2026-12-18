import {
  createAnonymousBinding,
  createCsrfToken,
  createJtiBinding,
  parseCsrfCookie,
  verifyCsrfCookie,
} from '../utils/csrf.js';

const getUsableAnonymousCookie = (cookieValue, secret) => {
  const parsed = parseCsrfCookie(cookieValue);

  if (!parsed || parsed.prefix !== 'anon') {
    return null;
  }

  const isValid = verifyCsrfCookie({
    cookieValue,
    headerToken: parsed.rawToken,
    expectedBinding: parsed.binding,
    secret,
  });

  return isValid ? parsed : null;
};

const getUsableJtiCookie = (cookieValue, jti, secret) => {
  const parsed = parseCsrfCookie(cookieValue);

  if (!parsed || parsed.prefix !== 'jwt' || parsed.id !== jti) {
    return null;
  }

  const isValid = verifyCsrfCookie({
    cookieValue,
    headerToken: parsed.rawToken,
    expectedBinding: `jwt.${jti}`,
    secret,
  });

  return isValid ? parsed : null;
};

const issueAnonymousCsrf = ({ currentCookieValue, secret }) => {
  const parsed = getUsableAnonymousCookie(currentCookieValue, secret);

  if (parsed) {
    return {
      rawToken: parsed.rawToken,
      cookieValue: currentCookieValue,
      shouldSetCookie: false,
    };
  }

  return {
    ...createCsrfToken(createAnonymousBinding(), secret),
    shouldSetCookie: true,
  };
};

const rotateForLogin = ({ jti, secret }) =>
  createCsrfToken(createJtiBinding(jti), secret);

const rotateForLogout = ({ secret }) =>
  createCsrfToken(createAnonymousBinding(), secret);

const validateAnonymousCsrf = ({ cookieValue, headerToken, secret }) => {
  const parsed = parseCsrfCookie(cookieValue);

  if (!parsed || parsed.prefix !== 'anon') {
    return false;
  }

  return verifyCsrfCookie({
    cookieValue,
    headerToken,
    expectedBinding: parsed.binding,
    secret,
  });
};

const validateAuthenticatedCsrf = ({
  cookieValue,
  headerToken,
  jti,
  secret,
}) => {
  const parsed = parseCsrfCookie(cookieValue);

  if (!parsed || parsed.prefix !== 'jwt' || parsed.id !== jti) {
    return false;
  }

  return verifyCsrfCookie({
    cookieValue,
    headerToken,
    expectedBinding: `jwt.${jti}`,
    secret,
  });
};

const resolveCsrfToken = ({ currentCookieValue, jti, secret }) => {
  if (jti) {
    const parsed = getUsableJtiCookie(currentCookieValue, jti, secret);

    if (parsed) {
      return {
        rawToken: parsed.rawToken,
        cookieValue: currentCookieValue,
        shouldSetCookie: false,
      };
    }

    return {
      ...rotateForLogin({ jti, secret }),
      shouldSetCookie: true,
    };
  }

  return issueAnonymousCsrf({ currentCookieValue, secret });
};

export {
  issueAnonymousCsrf,
  resolveCsrfToken,
  rotateForLogin,
  rotateForLogout,
  validateAnonymousCsrf,
  validateAuthenticatedCsrf,
};
