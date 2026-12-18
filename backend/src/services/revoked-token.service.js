import RevokedToken from '../models/RevokedToken.js';
import { JTI_PATTERN } from './session-token.service.js';

const normalizeDate = (value, fieldName) => {
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);

  if (Number.isNaN(date.getTime())) {
    throw new Error(`${fieldName} debe ser una fecha válida`);
  }

  return date;
};

const assertValidJti = (jti) => {
  if (typeof jti !== 'string' || !JTI_PATTERN.test(jti)) {
    throw new Error('jti inválido');
  }
};

const applyRevocation = ({ jti, expiresAt, upsert }) =>
  RevokedToken.updateOne(
    { jti },
    { $max: { expiresAt } },
    upsert ? { upsert: true } : {},
  );

const revokeToken = async ({ jti, expiresAt }) => {
  assertValidJti(jti);

  const normalizedExpiresAt = normalizeDate(expiresAt, 'expiresAt');

  try {
    await applyRevocation({
      jti,
      expiresAt: normalizedExpiresAt,
      upsert: true,
    });
  } catch (error) {
    if (error?.code !== 11000) {
      throw error;
    }

    const retryResult = await applyRevocation({
      jti,
      expiresAt: normalizedExpiresAt,
      upsert: false,
    });

    if (retryResult.matchedCount === 0) {
      try {
        await applyRevocation({
          jti,
          expiresAt: normalizedExpiresAt,
          upsert: true,
        });
      } catch (retryError) {
        if (retryError?.code !== 11000) {
          throw retryError;
        }
      }
    }
  }
};

const isTokenRevoked = async ({ jti, now = new Date() }) => {
  assertValidJti(jti);

  const normalizedNow = normalizeDate(now, 'now');
  const revokedToken = await RevokedToken.exists({
    jti,
    expiresAt: { $gt: normalizedNow },
  });

  return revokedToken !== null;
};

export { isTokenRevoked, revokeToken };
