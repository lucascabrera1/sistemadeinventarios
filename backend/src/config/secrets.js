const MIN_SECRET_BYTES = 32;
const MIN_SECRET_LENGTH = 43;

const isCanonicalBase64Url = (value) => {
  if (typeof value !== 'string' || value.length < MIN_SECRET_LENGTH) {
    return false;
  }

  if (value.length % 4 === 1) {
    return false;
  }

  if (!/^[A-Za-z0-9_-]+$/.test(value)) {
    return false;
  }

  const decoded = Buffer.from(value, 'base64url');

  if (decoded.length < MIN_SECRET_BYTES) {
    return false;
  }

  return decoded.toString('base64url') === value;
};

const assertValidSecret = (name, value) => {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`${name} es obligatorio`);
  }

  if (!isCanonicalBase64Url(value)) {
    throw new Error(
      `${name} debe ser base64url canónico y representar al menos ${MIN_SECRET_BYTES} bytes (${MIN_SECRET_LENGTH} caracteres mínimo)`,
    );
  }

  return value;
};

const assertSecretsDiffer = (nameA, valueA, nameB, valueB) => {
  if (valueA === valueB) {
    throw new Error(`${nameA} y ${nameB} deben ser diferentes`);
  }
};

export {
  assertSecretsDiffer,
  assertValidSecret,
  isCanonicalBase64Url,
  MIN_SECRET_BYTES,
  MIN_SECRET_LENGTH,
};
