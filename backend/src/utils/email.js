const EMAIL_MAX_LENGTH = 254;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const normalizeEmail = (email) => {
  if (typeof email !== 'string') {
    return email;
  }

  return email.trim().toLowerCase();
};

const isValidEmail = (email) => {
  if (typeof email !== 'string') {
    return false;
  }

  const normalizedEmail = normalizeEmail(email);

  return (
    normalizedEmail.length > 0 &&
    normalizedEmail.length <= EMAIL_MAX_LENGTH &&
    EMAIL_PATTERN.test(normalizedEmail)
  );
};

export { EMAIL_MAX_LENGTH, isValidEmail, normalizeEmail };
