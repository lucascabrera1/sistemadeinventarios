import { ApiError } from './ApiError.js';

const MAX_DECIMAL_LENGTH = 32;
const ONE_HUNDRED_PERCENT_BPS = 10000;
const MAX_SAFE_CENTS = BigInt(Number.MAX_SAFE_INTEGER);

const invalidAmount = (field) =>
  new ApiError(
    422,
    `${field} debe ser un decimal no negativo con hasta 2 decimales`,
    'INVALID_AMOUNT',
    [{ field }],
  );

const invalidCents = (field) =>
  new ApiError(
    422,
    `${field} debe ser un entero no negativo expresado en centavos`,
    'INVALID_AMOUNT',
    [{ field }],
  );

const invalidPercent = (field) =>
  new ApiError(
    422,
    `${field} debe ser un porcentaje no negativo con hasta 2 decimales`,
    'INVALID_PERCENT',
    [{ field }],
  );

const outOfRangeAmount = (field) =>
  new ApiError(
    422,
    `${field} excede el rango máximo permitido`,
    'AMOUNT_OUT_OF_RANGE',
    [{ field }],
  );

const outOfRangePercent = (field) =>
  new ApiError(
    422,
    `${field} no puede superar 100`,
    'PERCENT_OUT_OF_RANGE',
    [{ field }],
  );

const parseDecimalToHundredths = (value, field, invalidError, rangeError) => {
  if (typeof value !== 'string') {
    throw invalidError(field);
  }

  const normalized = value.trim();

  if (normalized.length === 0 || normalized.length > MAX_DECIMAL_LENGTH) {
    throw invalidError(field);
  }

  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) {
    throw invalidError(field);
  }

  const [whole, fraction = ''] = normalized.split('.');
  const hundredths =
    BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));

  if (hundredths > MAX_SAFE_CENTS) {
    throw rangeError(field);
  }

  return Number(hundredths);
};

export const assertCents = (value, field = 'importe') => {
  if (!Number.isInteger(value) || value < 0) {
    throw invalidCents(field);
  }

  if (!Number.isSafeInteger(value)) {
    throw outOfRangeAmount(field);
  }

  return value;
};

export const decimalToCents = (value, field = 'importe') =>
  parseDecimalToHundredths(value, field, invalidAmount, outOfRangeAmount);

export const centsToDecimal = (cents, field = 'importe') => {
  assertCents(cents, field);

  const value = BigInt(cents);

  return `${value / 100n}.${(value % 100n).toString().padStart(2, '0')}`;
};

export const percentToBps = (value, field = 'porcentaje') => {
  const bps = parseDecimalToHundredths(
    value,
    field,
    invalidPercent,
    outOfRangePercent,
  );

  if (bps > ONE_HUNDRED_PERCENT_BPS) {
    throw outOfRangePercent(field);
  }

  return bps;
};

export const bpsToPercent = (bps, field = 'porcentaje') => {
  if (!Number.isInteger(bps) || bps < 0) {
    throw invalidPercent(field);
  }

  if (!Number.isSafeInteger(bps)) {
    throw outOfRangePercent(field);
  }

  if (bps > ONE_HUNDRED_PERCENT_BPS) {
    throw outOfRangePercent(field);
  }

  const value = BigInt(bps);

  return `${value / 100n}.${(value % 100n).toString().padStart(2, '0')}`;
};

export const sumCents = (values, field = 'importe') => {
  if (!Array.isArray(values)) {
    throw invalidAmount(field);
  }

  let total = 0n;

  for (const value of values) {
    assertCents(value, field);
    total += BigInt(value);
  }

  if (total > MAX_SAFE_CENTS) {
    throw outOfRangeAmount(field);
  }

  return Number(total);
};

export const subtractCents = (minuend, subtrahend, field = 'importe') => {
  assertCents(minuend, field);
  assertCents(subtrahend, field);

  if (subtrahend > minuend) {
    throw new ApiError(
      422,
      `${field} no puede ser negativo`,
      'NEGATIVE_AMOUNT',
      [{ field }],
    );
  }

  return minuend - subtrahend;
};

export const multiplyCents = (cents, quantity, field = 'importe') => {
  assertCents(cents, field);

  if (!Number.isInteger(quantity) || quantity <= 0) {
    throw new ApiError(
      422,
      'La cantidad debe ser un entero positivo',
      'INVALID_QUANTITY',
      [{ field: 'quantity' }],
    );
  }

  if (!Number.isSafeInteger(quantity)) {
    throw new ApiError(
      422,
      'La cantidad excede el rango permitido',
      'QUANTITY_OUT_OF_RANGE',
      [{ field: 'quantity' }],
    );
  }

  const result = BigInt(cents) * BigInt(quantity);

  if (result > MAX_SAFE_CENTS) {
    throw outOfRangeAmount(field);
  }

  return Number(result);
};

export const calculateDiscountCents = (
  subtotalCents,
  discountBps,
  field = 'descuento',
) => {
  assertCents(subtotalCents, 'subtotal');

  if (
    !Number.isInteger(discountBps) ||
    discountBps < 0 ||
    discountBps > ONE_HUNDRED_PERCENT_BPS
  ) {
    throw new ApiError(
      422,
      `${field} debe ser un entero entre 0 y 10000 puntos básicos`,
      'INVALID_DISCOUNT',
      [{ field }],
    );
  }

  if (subtotalCents === 0 || discountBps === 0) {
    return 0;
  }

  const discount =
    (BigInt(subtotalCents) * BigInt(discountBps) + 5000n) / 10000n;

  if (discount > MAX_SAFE_CENTS) {
    throw outOfRangeAmount(field);
  }

  return Number(discount);
};

export const calculateSaleTotals = ({ items, discountBps = 0 } = {}) => {
  if (!Array.isArray(items) || items.length === 0) {
    throw new ApiError(
      422,
      'La venta debe incluir al menos un ítem',
      'INVALID_ITEMS',
      [{ field: 'items' }],
    );
  }

  let subtotal = 0n;

  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];

    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new ApiError(
        422,
        `El ítem ${index + 1} es inválido`,
        'INVALID_ITEM',
        [{ field: `items[${index}]` }],
      );
    }

    const lineTotal = multiplyCents(
      item.unitPriceCents,
      item.quantity,
      `items[${index}].subtotalCents`,
    );

    subtotal += BigInt(lineTotal);
  }

  if (subtotal > MAX_SAFE_CENTS) {
    throw outOfRangeAmount('subtotal');
  }

  const subtotalCents = Number(subtotal);
  const discountAmountCents = calculateDiscountCents(
    subtotalCents,
    discountBps,
  );
  const totalCents = subtractCents(
    subtotalCents,
    discountAmountCents,
    'total',
  );

  return {
    subtotalCents,
    discountAmountCents,
    totalCents,
  };
};
