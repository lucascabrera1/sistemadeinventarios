import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ApiError } from '../src/utils/ApiError.js';
import {
  assertCents,
  bpsToPercent,
  calculateDiscountCents,
  calculateSaleTotals,
  centsToDecimal,
  decimalToCents,
  multiplyCents,
  percentToBps,
  subtractCents,
  sumCents,
} from '../src/utils/money.js';

const expectError = (fn, code) => {
  assert.throws(
    fn,
    (error) => error instanceof ApiError && error.code === code,
  );
};

describe('decimalToCents', () => {
  it('convierte strings decimales válidos', () => {
    assert.equal(decimalToCents('0'), 0);
    assert.equal(decimalToCents('0.00'), 0);
    assert.equal(decimalToCents('1'), 100);
    assert.equal(decimalToCents('1.5'), 150);
    assert.equal(decimalToCents('1.50'), 150);
    assert.equal(decimalToCents('1234.56'), 123456);
    assert.equal(decimalToCents(' 1234.56 '), 123456);
    assert.equal(decimalToCents('0001.50'), 150);
    assert.equal(
      decimalToCents('90071992547409.91'),
      Number.MAX_SAFE_INTEGER,
    );
  });

  it('rechaza valores inválidos', () => {
    const invalidStrings = [
      '',
      '   ',
      'abc',
      '1,50',
      '-1',
      '+1',
      '1.234',
      '1.',
      '.5',
      '1e3',
      'NaN',
      'Infinity',
    ];

    for (const value of invalidStrings) {
      expectError(() => decimalToCents(value), 'INVALID_AMOUNT');
    }

    for (const value of [null, undefined, 1.5, 100, true, {}]) {
      expectError(() => decimalToCents(value), 'INVALID_AMOUNT');
    }
  });

  it('detecta cadenas demasiado largas y desbordes', () => {
    expectError(() => decimalToCents('9'.repeat(33)), 'INVALID_AMOUNT');
    expectError(
      () => decimalToCents('9'.repeat(32)),
      'AMOUNT_OUT_OF_RANGE',
    );
    expectError(
      () => decimalToCents('90071992547409.92'),
      'AMOUNT_OUT_OF_RANGE',
    );
  });
});

describe('centsToDecimal', () => {
  it('convierte centavos a string decimal', () => {
    assert.equal(centsToDecimal(0), '0.00');
    assert.equal(centsToDecimal(1), '0.01');
    assert.equal(centsToDecimal(10), '0.10');
    assert.equal(centsToDecimal(100), '1.00');
    assert.equal(centsToDecimal(150), '1.50');
    assert.equal(centsToDecimal(123456), '1234.56');
    assert.equal(
      centsToDecimal(Number.MAX_SAFE_INTEGER),
      '90071992547409.91',
    );
  });

  it('rechaza centavos inválidos', () => {
    for (const value of [-1, 1.5, '100', NaN, Infinity, null, undefined]) {
      expectError(() => centsToDecimal(value), 'INVALID_AMOUNT');
    }

    expectError(
      () => centsToDecimal(Number.MAX_SAFE_INTEGER + 1),
      'AMOUNT_OUT_OF_RANGE',
    );
  });
});

describe('percentToBps', () => {
  it('convierte porcentajes a puntos básicos', () => {
    assert.equal(percentToBps('0'), 0);
    assert.equal(percentToBps('0.01'), 1);
    assert.equal(percentToBps('12.5'), 1250);
    assert.equal(percentToBps('12.50'), 1250);
    assert.equal(percentToBps('100'), 10000);
    assert.equal(percentToBps('100.00'), 10000);
  });

  it('rechaza porcentajes inválidos', () => {
    for (const value of ['', 'abc', '-1', '12.345', '1,5', '1e2']) {
      expectError(() => percentToBps(value), 'INVALID_PERCENT');
    }

    for (const value of [null, undefined, 12.5, 100]) {
      expectError(() => percentToBps(value), 'INVALID_PERCENT');
    }

    expectError(() => percentToBps('100.01'), 'PERCENT_OUT_OF_RANGE');
    expectError(
      () => percentToBps('9'.repeat(32)),
      'PERCENT_OUT_OF_RANGE',
    );
  });
});

describe('bpsToPercent', () => {
  it('convierte puntos básicos a string porcentual', () => {
    assert.equal(bpsToPercent(0), '0.00');
    assert.equal(bpsToPercent(1), '0.01');
    assert.equal(bpsToPercent(100), '1.00');
    assert.equal(bpsToPercent(1250), '12.50');
    assert.equal(bpsToPercent(10000), '100.00');
  });

  it('rechaza puntos básicos inválidos', () => {
    for (const value of [-1, 1.5, '1250', NaN, null, undefined]) {
      expectError(() => bpsToPercent(value), 'INVALID_PERCENT');
    }

    expectError(() => bpsToPercent(10001), 'PERCENT_OUT_OF_RANGE');
  });
});

describe('assertCents', () => {
  it('acepta enteros no negativos', () => {
    assert.equal(assertCents(0), 0);
    assert.equal(assertCents(123), 123);
    assert.equal(assertCents(Number.MAX_SAFE_INTEGER), Number.MAX_SAFE_INTEGER);
  });

  it('rechaza valores inválidos', () => {
    expectError(() => assertCents(-1), 'INVALID_AMOUNT');
    expectError(() => assertCents(1.5), 'INVALID_AMOUNT');
    expectError(() => assertCents('100'), 'INVALID_AMOUNT');
    expectError(
      () => assertCents(Number.MAX_SAFE_INTEGER + 1),
      'AMOUNT_OUT_OF_RANGE',
    );
  });
});

describe('sumCents', () => {
  it('suma centavos', () => {
    assert.equal(sumCents([]), 0);
    assert.equal(sumCents([1, 2, 3]), 6);
    assert.equal(sumCents([123456, 1]), 123457);
    assert.equal(
      sumCents([Number.MAX_SAFE_INTEGER]),
      Number.MAX_SAFE_INTEGER,
    );
  });

  it('rechaza valores inválidos', () => {
    expectError(() => sumCents('123'), 'INVALID_AMOUNT');
    expectError(() => sumCents([-1]), 'INVALID_AMOUNT');
    expectError(() => sumCents([1.5]), 'INVALID_AMOUNT');
    expectError(() => sumCents(['1']), 'INVALID_AMOUNT');
    expectError(() => sumCents([null]), 'INVALID_AMOUNT');
  });

  it('detecta desbordes', () => {
    expectError(
      () => sumCents([Number.MAX_SAFE_INTEGER, 1]),
      'AMOUNT_OUT_OF_RANGE',
    );
  });
});

describe('subtractCents', () => {
  it('resta centavos', () => {
    assert.equal(subtractCents(500, 200), 300);
    assert.equal(subtractCents(0, 0), 0);
    assert.equal(subtractCents(100, 100), 0);
  });

  it('rechaza resultados negativos', () => {
    expectError(() => subtractCents(100, 200), 'NEGATIVE_AMOUNT');
  });

  it('rechaza valores inválidos', () => {
    expectError(() => subtractCents(-1, 0), 'INVALID_AMOUNT');
    expectError(() => subtractCents(100, -1), 'INVALID_AMOUNT');
    expectError(() => subtractCents(100.5, 0), 'INVALID_AMOUNT');
  });
});

describe('multiplyCents', () => {
  it('multiplica centavos por cantidad', () => {
    assert.equal(multiplyCents(123456, 3), 370368);
    assert.equal(multiplyCents(0, 5), 0);
  });

  it('rechaza cantidades inválidas', () => {
    for (const quantity of [0, -1, 1.5, '3', NaN, null]) {
      expectError(() => multiplyCents(100, quantity), 'INVALID_QUANTITY');
    }

    expectError(
      () => multiplyCents(100, Number.MAX_SAFE_INTEGER + 1),
      'QUANTITY_OUT_OF_RANGE',
    );
  });

  it('rechaza precios inválidos y desbordes', () => {
    expectError(() => multiplyCents(-1, 2), 'INVALID_AMOUNT');
    expectError(
      () => multiplyCents(Number.MAX_SAFE_INTEGER, 2),
      'AMOUNT_OUT_OF_RANGE',
    );
  });
});

describe('calculateDiscountCents', () => {
  it('calcula descuentos y redondea mitad hacia arriba', () => {
    assert.equal(calculateDiscountCents(370368, 1250), 46296);
    assert.equal(calculateDiscountCents(333, 1250), 42);
    assert.equal(calculateDiscountCents(1, 5000), 1);
    assert.equal(calculateDiscountCents(1, 4999), 0);
    assert.equal(calculateDiscountCents(0, 1250), 0);
    assert.equal(calculateDiscountCents(100, 10000), 100);
  });

  it('rechaza descuentos inválidos', () => {
    for (const bps of [-1, 10001, 1.5, '1250', NaN, null]) {
      expectError(
        () => calculateDiscountCents(100, bps),
        'INVALID_DISCOUNT',
      );
    }

    expectError(
      () => calculateDiscountCents(-1, 1250),
      'INVALID_AMOUNT',
    );
  });
});

describe('calculateSaleTotals', () => {
  it('calcula subtotal, descuento y total', () => {
    assert.deepEqual(
      calculateSaleTotals({
        items: [{ unitPriceCents: 123456, quantity: 3 }],
        discountBps: 1250,
      }),
      {
        subtotalCents: 370368,
        discountAmountCents: 46296,
        totalCents: 324072,
      },
    );
  });

  it('suma varios ítems y aplica descuento cero', () => {
    assert.deepEqual(
      calculateSaleTotals({
        items: [
          { unitPriceCents: 1000, quantity: 2 },
          { unitPriceCents: 500, quantity: 3 },
        ],
      }),
      {
        subtotalCents: 3500,
        discountAmountCents: 0,
        totalCents: 3500,
      },
    );
  });

  it('permite descuento del 100 %', () => {
    assert.deepEqual(
      calculateSaleTotals({
        items: [{ unitPriceCents: 1000, quantity: 2 }],
        discountBps: 10000,
      }),
      {
        subtotalCents: 2000,
        discountAmountCents: 2000,
        totalCents: 0,
      },
    );
  });

  it('rechaza ventas sin ítems o ítems inválidos', () => {
    expectError(() => calculateSaleTotals({ items: [] }), 'INVALID_ITEMS');
    expectError(() => calculateSaleTotals({}), 'INVALID_ITEMS');
    expectError(
      () => calculateSaleTotals({ items: [null] }),
      'INVALID_ITEM',
    );
    expectError(
      () =>
        calculateSaleTotals({
          items: [{ unitPriceCents: 100, quantity: 0 }],
        }),
      'INVALID_QUANTITY',
    );
    expectError(
      () =>
        calculateSaleTotals({
          items: [{ unitPriceCents: -1, quantity: 1 }],
        }),
      'INVALID_AMOUNT',
    );
  });

  it('rechaza descuentos inválidos', () => {
    const items = [{ unitPriceCents: 100, quantity: 1 }];

    for (const discountBps of [-1, 10001, 1.5, '1250', NaN, null]) {
      expectError(
        () => calculateSaleTotals({ items, discountBps }),
        'INVALID_DISCOUNT',
      );
    }
  });

  it('rechaza arrays con posiciones vacías', () => {
    const leadingHole = new Array(2);
    leadingHole[1] = { unitPriceCents: 100, quantity: 1 };

    const middleHole = new Array(3);
    middleHole[0] = { unitPriceCents: 100, quantity: 1 };
    middleHole[2] = { unitPriceCents: 100, quantity: 1 };

    expectError(
      () => calculateSaleTotals({ items: leadingHole }),
      'INVALID_ITEM',
    );
    expectError(
      () => calculateSaleTotals({ items: new Array(3) }),
      'INVALID_ITEM',
    );
    expectError(
      () => calculateSaleTotals({ items: middleHole }),
      'INVALID_ITEM',
    );
  });

  it('rechaza ítems que son arrays', () => {
    expectError(
      () =>
        calculateSaleTotals({
          items: [[{ unitPriceCents: 100, quantity: 1 }]],
        }),
      'INVALID_ITEM',
    );
  });

  it('detecta desbordes', () => {
    expectError(
      () =>
        calculateSaleTotals({
          items: [
            { unitPriceCents: Number.MAX_SAFE_INTEGER, quantity: 2 },
          ],
        }),
      'AMOUNT_OUT_OF_RANGE',
    );
  });
});
