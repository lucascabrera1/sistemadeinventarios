import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import mongoose from 'mongoose';
import Product, * as productModule from '../../../src/models/Product.js';

const EMOJI = '\u{1F600}';
const ZWJ = '\u200D';
const ZWNJ = '\u200C';
const COMBINING_ACUTE = '\u0301';
const LONE_SURROGATE = '\uD800';
const NBSP = '\u00A0';
const BIDI_RLO = '\u202E';
const WORD_JOINER = '\u2060';
const BOM = '\uFEFF';
const PRIVATE_USE = '\uE000';
const NUL = '\u0000';
const BELL = '\u0007';
const LINE_SEPARATOR = '\u2028';
const PARAGRAPH_SEPARATOR = '\u2029';
const EN_SPACE = '\u2003';
const IDEOGRAPHIC_SPACE = '\u3000';

const buildValidProduct = (overrides = {}) => ({
  name: 'Producto de prueba',
  sku: 'SKU-001',
  priceCents: 1000,
  createdBy: new mongoose.Types.ObjectId(),
  ...overrides,
});

const validateProduct = (overrides = {}) => {
  const product = new Product(buildValidProduct(overrides));
  return { product, error: product.validateSync() };
};

const assertValid = (overrides = {}) => {
  const { product, error } = validateProduct(overrides);
  assert.equal(error, undefined);
  return product;
};

const assertInvalid = (overrides, field) => {
  const { error } = validateProduct(overrides);
  assert.ok(error, `Se esperaba un error de validación en ${field}`);
  assert.ok(error.errors[field], `Se esperaba error en ${field}`);
  return error;
};

const assertRequired = (field) => {
  const data = buildValidProduct();
  delete data[field];

  const error = new Product(data).validateSync();

  assert.ok(error);
  assert.ok(error.errors[field], `Se esperaba error en ${field}`);
  assert.equal(error.errors[field].kind, 'required');
};

const assertFieldMessage = (overrides, field, pattern) => {
  const error = assertInvalid(overrides, field);
  assert.match(error.errors[field].message, pattern);
};

describe('modelo Product', () => {
  describe('configuración del esquema', () => {
    it('exporta únicamente el modelo como export default', () => {
      assert.deepEqual(Object.keys(productModule), ['default']);
      assert.equal(productModule.default, Product);
    });

    it('usa la colección products y las opciones aprobadas', () => {
      assert.equal(Product.collection.name, 'products');
      assert.equal(Product.schema.options.collection, 'products');
      assert.equal(Product.schema.options.timestamps, true);
      assert.equal(Product.schema.options.strict, 'throw');
      assert.equal(Product.schema.options.autoIndex, false);
      assert.equal(Product.schema.options.autoCreate, false);
      assert.equal(Product.schema.options.versionKey, '__v');
    });

    it('declara createdAt y updatedAt como fechas', () => {
      assert.equal(Product.schema.path('createdAt').instance, 'Date');
      assert.equal(Product.schema.path('updatedAt').instance, 'Date');
    });

    it('conserva _id como ObjectId predeterminado', () => {
      assert.equal(Product.schema.path('_id').instance, 'ObjectId');
      assert.equal(Product.schema.path('_id').options.auto, true);
    });

    it('declara únicamente el índice único y nombrado de sku', () => {
      const indexes = Product.schema.indexes();

      assert.equal(indexes.length, 1);

      const [fields, options] = indexes[0];

      assert.deepEqual(fields, { sku: 1 });
      assert.equal(options.unique, true);
      assert.equal(options.name, 'sku_unique_idx');
      assert.equal(Product.schema.path('sku').options.unique, undefined);
    });

    it('referencia createdBy al modelo User', () => {
      const createdByPath = Product.schema.path('createdBy');

      assert.equal(createdByPath.instance, 'ObjectId');
      assert.equal(createdByPath.options.ref, 'User');
    });

    it('no declara transformaciones ni métodos ni estáticos propios', () => {
      assert.equal(Product.schema.options.toJSON, undefined);
      assert.equal(Product.schema.options.toObject, undefined);
      assert.deepEqual(Object.keys(Product.schema.statics), []);
      assert.deepEqual(
        Object.keys(Product.schema.methods).filter(
          (name) => name !== 'initializeTimestamps',
        ),
        [],
      );
    });

    it('rechaza campos desconocidos por strict throw', () => {
      assert.throws(
        () => new Product(buildValidProduct({ desconocido: true })),
        (error) => {
          assert.equal(error.name, 'StrictModeError');
          return true;
        },
      );
    });

    it('importa el modelo sin abrir una conexión a MongoDB', () => {
      assert.equal(mongoose.connection.readyState, 0);
      assert.equal(Product.db.readyState, 0);
    });
  });

  describe('valores iniciales', () => {
    it('acepta un producto válido con los valores predeterminados', () => {
      const product = assertValid();

      assert.ok(product._id instanceof mongoose.Types.ObjectId);
      assert.equal(product.name, 'Producto de prueba');
      assert.equal(product.description, '');
      assert.equal(product.sku, 'SKU-001');
      assert.equal(product.priceCents, 1000);
      assert.equal(product.stock, 0);
      assert.equal(product.active, true);
      assert.ok(product.createdBy instanceof mongoose.Types.ObjectId);
    });

    it('aplica los defaults cuando los campos opcionales son undefined', () => {
      const product = assertValid({
        description: undefined,
        stock: undefined,
        active: undefined,
      });

      assert.equal(product.description, '');
      assert.equal(product.stock, 0);
      assert.equal(product.active, true);
    });

    it('conserva valores explícitos válidos', () => {
      const product = assertValid({
        description: 'Descripción',
        stock: 25,
        active: false,
      });

      assert.equal(product.description, 'Descripción');
      assert.equal(product.stock, 25);
      assert.equal(product.active, false);
    });

    it('recorta espacios ordinarios y Unicode permitidos sin alterar los internos', () => {
      const product = assertValid({
        name: `${EN_SPACE}  Producto${NBSP}  de   prueba  ${IDEOGRAPHIC_SPACE}`,
        description: `${IDEOGRAPHIC_SPACE}  Descripción${NBSP}  con   espacios  ${EN_SPACE}`,
      });

      assert.equal(product.name, `Producto${NBSP}  de   prueba`);
      assert.equal(
        product.description,
        `Descripción${NBSP}  con   espacios`,
      );
    });
  });

  describe('name', () => {
    it('es obligatorio', () => {
      assertRequired('name');
    });

    it('aplica trim y conserva espacios internos repetidos', () => {
      const product = assertValid({ name: '  Producto   de prueba  ' });

      assert.equal(product.name, 'Producto   de prueba');
    });

    it('aplica trim a espacios Unicode en los extremos', () => {
      const product = assertValid({ name: `${NBSP}Producto${NBSP}` });

      assert.equal(product.name, 'Producto');
    });

    it('acepta y conserva caracteres Unicode sin normalizar', () => {
      const unicodeName = assertValid({ name: '  Producto  日本語  ' });
      const decomposedName = assertValid({
        name: `  e${COMBINING_ACUTE}e${COMBINING_ACUTE}  `,
      });

      assert.equal(unicodeName.name, 'Producto  日本語');
      assert.equal(
        decomposedName.name,
        `e${COMBINING_ACUTE}e${COMBINING_ACUTE}`,
      );
    });

    it('admite separadores Unicode internos', () => {
      const product = assertValid({ name: `Pro${NBSP}ducto` });

      assert.equal(product.name, `Pro${NBSP}ducto`);
    });

    it('admite ZWJ y ZWNJ como parte del texto', () => {
      const emojiName = assertValid({
        name: `A${EMOJI}${ZWJ}\u{1F4BB}`,
      });
      const zwnjName = assertValid({ name: `A${ZWNJ}b` });

      assert.equal(emojiName.name, `A${EMOJI}${ZWJ}\u{1F4BB}`);
      assert.equal(zwnjName.name, `A${ZWNJ}b`);
    });

    it('exige al menos 2 grafemas', () => {
      assertFieldMessage({ name: 'A' }, 'name', /entre 2 y 120 grafemas/);
      assertFieldMessage(
        { name: EMOJI },
        'name',
        /entre 2 y 120 grafemas/,
      );
      assertFieldMessage(
        { name: `e${COMBINING_ACUTE}` },
        'name',
        /entre 2 y 120 grafemas/,
      );
    });

    it('permite hasta 120 grafemas', () => {
      assertValid({ name: 'AB' });
      assertValid({ name: 'a'.repeat(120) });
      assertValid({ name: EMOJI.repeat(120) });
    });

    it('rechaza más de 120 grafemas', () => {
      assertFieldMessage(
        { name: 'a'.repeat(121) },
        'name',
        /entre 2 y 120 grafemas/,
      );
      assertFieldMessage(
        { name: EMOJI.repeat(121) },
        'name',
        /entre 2 y 120 grafemas/,
      );
    });

    it('rechaza tipos que no sean string', () => {
      for (const value of [123, true, {}, [], null]) {
        const error = assertInvalid({ name: value }, 'name');

        assert.equal(error.errors.name.name, 'CastError');
      }
    });

    it('rechaza controles, formatos no permitidos y caracteres problemáticos', () => {
      const invalidNames = [
        'Pro\tducto',
        'Pro\nducto',
        'Pro\rducto',
        'Pro\r\nducto',
        `Pro${NUL}ducto`,
        `Pro${BELL}ducto`,
        `Pro${BIDI_RLO}ducto`,
        `Pro${WORD_JOINER}ducto`,
        `Pro${BOM}ducto`,
        `Pro${PRIVATE_USE}ducto`,
        `Pro${LONE_SURROGATE}ducto`,
      ];

      for (const name of invalidNames) {
        assertFieldMessage(
          { name },
          'name',
          /El nombre contiene caracteres no permitidos/,
        );
      }
    });

    it('rechaza controles prohibidos en ambos extremos', () => {
      const controls = ['\t', '\n', '\r', '\r\n', NUL, BELL];

      for (const control of controls) {
        const invalidNames = [
          `${control}Producto`,
          `Producto${control}`,
          ` ${control}Producto `,
          ` Producto${control} `,
        ];

        for (const name of invalidNames) {
          assertFieldMessage(
            { name },
            'name',
            /El nombre contiene caracteres no permitidos/,
          );
        }
      }
    });

    it('rechaza formatos prohibidos en ambos extremos', () => {
      const formats = [
        BIDI_RLO,
        WORD_JOINER,
        BOM,
        PRIVATE_USE,
        LONE_SURROGATE,
      ];

      for (const format of formats) {
        const invalidNames = [
          `${format}Producto`,
          `Producto${format}`,
          ` ${format}Producto `,
          ` Producto${format} `,
        ];

        for (const name of invalidNames) {
          assertFieldMessage(
            { name },
            'name',
            /El nombre contiene caracteres no permitidos/,
          );
        }
      }
    });

    it('rechaza U+2028 y U+2029 en cualquier posición', () => {
      for (const separator of [LINE_SEPARATOR, PARAGRAPH_SEPARATOR]) {
        const invalidNames = [
          `${separator}Producto`,
          `Producto${separator}`,
          `Pro${separator}ducto`,
        ];

        for (const name of invalidNames) {
          assertFieldMessage(
            { name },
            'name',
            /El nombre contiene caracteres no permitidos/,
          );
        }
      }
    });
  });

  describe('description', () => {
    it('es opcional y por defecto es string vacío', () => {
      const product = assertValid();

      assert.equal(product.description, '');
    });

    it('aplica trim y admite string vacío', () => {
      const trimmed = assertValid({
        description: '  Descripción con espacios  ',
      });
      const empty = assertValid({ description: '' });
      const spacesOnly = assertValid({ description: '   ' });

      assert.equal(trimmed.description, 'Descripción con espacios');
      assert.equal(empty.description, '');
      assert.equal(spacesOnly.description, '');
    });

    it('permite hasta 500 grafemas', () => {
      assertValid({ description: 'a'.repeat(500) });
      assertValid({ description: EMOJI.repeat(500) });
    });

    it('rechaza más de 500 grafemas', () => {
      assertFieldMessage(
        { description: 'a'.repeat(501) },
        'description',
        /no puede superar los 500 grafemas/,
      );
      assertFieldMessage(
        { description: EMOJI.repeat(501) },
        'description',
        /no puede superar los 500 grafemas/,
      );
    });

    it('permite tabuladores, LF y CRLF internos', () => {
      const description = 'linea 1\nlinea 2\tcolumna\r\nsiguiente';
      const product = assertValid({ description });

      assert.equal(product.description, description);
    });

    it('admite ZWJ y ZWNJ', () => {
      const description = `A${ZWNJ}B ${EMOJI}${ZWJ}\u{1F4BB}`;
      const product = assertValid({ description });

      assert.equal(product.description, description);
    });

    it('rechaza tipos que no sean string', () => {
      for (const value of [123, true, {}, [], null]) {
        const error = assertInvalid({ description: value }, 'description');

        assert.equal(error.errors.description.name, 'CastError');
      }
    });

    it('rechaza CR aislado y otros controles o caracteres problemáticos', () => {
      const invalidDescriptions = [
        'linea\rlinea',
        `linea${NUL}linea`,
        `linea${BELL}linea`,
        `linea${BIDI_RLO}linea`,
        `linea${WORD_JOINER}linea`,
        `linea${BOM}linea`,
        `linea${PRIVATE_USE}linea`,
        `linea${LONE_SURROGATE}linea`,
      ];

      for (const description of invalidDescriptions) {
        assertFieldMessage(
          { description },
          'description',
          /La descripción contiene caracteres no permitidos/,
        );
      }
    });

    it('mantiene tabuladores, LF y CRLF internos al recortar espacios de los extremos', () => {
      const description = 'linea 1\nlinea 2\tcolumna\r\nsiguiente';
      const product = assertValid({ description: `  ${description}  ` });

      assert.equal(product.description, description);
    });

    it('rechaza tabuladores, LF, CRLF y CR en ambos extremos', () => {
      const controls = ['\t', '\n', '\r\n', '\r'];

      for (const control of controls) {
        const invalidDescriptions = [
          `${control}Descripción`,
          `Descripción${control}`,
          ` ${control}Descripción `,
          ` Descripción${control} `,
        ];

        for (const description of invalidDescriptions) {
          assertFieldMessage(
            { description },
            'description',
            /La descripción contiene caracteres no permitidos/,
          );
        }
      }
    });

    it('rechaza otros controles y formatos prohibidos en ambos extremos', () => {
      const invalidCharacters = [
        NUL,
        BELL,
        BIDI_RLO,
        WORD_JOINER,
        BOM,
        PRIVATE_USE,
        LONE_SURROGATE,
      ];

      for (const character of invalidCharacters) {
        const invalidDescriptions = [
          `${character}Descripción`,
          `Descripción${character}`,
          ` ${character}Descripción `,
          ` Descripción${character} `,
        ];

        for (const description of invalidDescriptions) {
          assertFieldMessage(
            { description },
            'description',
            /La descripción contiene caracteres no permitidos/,
          );
        }
      }
    });

    it('rechaza U+2028 y U+2029 en cualquier posición', () => {
      for (const separator of [LINE_SEPARATOR, PARAGRAPH_SEPARATOR]) {
        const invalidDescriptions = [
          `${separator}Descripción`,
          `Descripción${separator}`,
          `Des${separator}cripción`,
        ];

        for (const description of invalidDescriptions) {
          assertFieldMessage(
            { description },
            'description',
            /La descripción contiene caracteres no permitidos/,
          );
        }
      }
    });
  });

  describe('sku', () => {
    it('es obligatorio', () => {
      assertRequired('sku');
    });

    it('aplica trim y mayúsculas ASCII', () => {
      const product = assertValid({ sku: '  sku-001  ' });

      assert.equal(product.sku, 'SKU-001');
    });

    it('conserva guiones y guiones bajos sin quitarlos ni reemplazarlos', () => {
      const hyphen = assertValid({ sku: 'abc-123' });
      const underscore = assertValid({ sku: 'abc_123' });

      assert.equal(hyphen.sku, 'ABC-123');
      assert.equal(underscore.sku, 'ABC_123');
      assert.notEqual(hyphen.sku, underscore.sku);
    });

    it('acepta entre 3 y 50 caracteres ASCII válidos', () => {
      assertValid({ sku: 'ABC' });
      assertValid({ sku: 'A'.repeat(50) });
      assertValid({ sku: 'a1_-Z9' });
    });

    it('rechaza longitudes fuera de rango después de normalizar', () => {
      assertFieldMessage(
        { sku: '  ab  ' },
        'sku',
        /entre 3 y 50 caracteres/,
      );
      assertFieldMessage(
        { sku: 'A'.repeat(51) },
        'sku',
        /entre 3 y 50 caracteres/,
      );
      assertFieldMessage(
        { sku: 'a'.repeat(51) },
        'sku',
        /entre 3 y 50 caracteres/,
      );
    });

    it('rechaza caracteres fuera del alfabeto ASCII permitido', () => {
      const invalidSkus = [
        'ABC 123',
        'ABC.123',
        'ABC/123',
        'ABC@123',
        'ABC\t123',
        'ABC\n123',
        'ABC\r123',
        'ABCÁ',
        `ABC${EMOJI}`,
        '\u00DFab',
        '\uFB03',
        '\u0131ab',
      ];

      for (const sku of invalidSkus) {
        assertFieldMessage(
          { sku },
          'sku',
          /El SKU debe tener entre 3 y 50 caracteres/,
        );
      }
    });

    it('rechaza tipos que no sean string', () => {
      for (const value of [123, true, {}, [], null]) {
        const error = assertInvalid({ sku: value }, 'sku');

        assert.equal(error.errors.sku.name, 'CastError');
      }
    });

    it('permite validar en memoria dos documentos con el mismo sku', () => {
      const first = assertValid({ sku: 'ABC-123' });
      const second = assertValid({ sku: 'abc-123' });

      assert.equal(first.sku, 'ABC-123');
      assert.equal(second.sku, 'ABC-123');
    });
  });

  describe('priceCents', () => {
    it('es obligatorio', () => {
      assertRequired('priceCents');
    });

    it('acepta enteros seguros positivos', () => {
      const one = assertValid({ priceCents: 1 });
      const max = assertValid({ priceCents: Number.MAX_SAFE_INTEGER });

      assert.equal(one.priceCents, 1);
      assert.equal(max.priceCents, Number.MAX_SAFE_INTEGER);
    });

    it('rechaza cero, negativos, decimales y valores no seguros', () => {
      const invalidPrices = [
        0,
        -1,
        1.5,
        Number.MAX_SAFE_INTEGER + 1,
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
      ];

      for (const priceCents of invalidPrices) {
        assertFieldMessage(
          { priceCents },
          'priceCents',
          /entero seguro positivo/,
        );
      }
    });

    it('rechaza strings y otros tipos sin conversión automática', () => {
      for (const value of ['100', true, false, {}, []]) {
        const error = assertInvalid({ priceCents: value }, 'priceCents');

        assert.equal(error.errors.priceCents.name, 'CastError');
      }
    });

    it('rechaza null como campo obligatorio', () => {
      const error = assertInvalid({ priceCents: null }, 'priceCents');

      assert.equal(error.errors.priceCents.kind, 'required');
    });
  });

  describe('stock', () => {
    it('tiene valor predeterminado 0', () => {
      const product = assertValid();

      assert.equal(product.stock, 0);
    });

    it('acepta cero y enteros seguros positivos', () => {
      const zero = assertValid({ stock: 0 });
      const max = assertValid({ stock: Number.MAX_SAFE_INTEGER });

      assert.equal(zero.stock, 0);
      assert.equal(max.stock, Number.MAX_SAFE_INTEGER);
    });

    it('rechaza negativos, decimales y valores no seguros', () => {
      const invalidStocks = [
        -1,
        1.5,
        Number.MAX_SAFE_INTEGER + 1,
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
      ];

      for (const stock of invalidStocks) {
        assertFieldMessage(
          { stock },
          'stock',
          /entero seguro no negativo/,
        );
      }
    });

    it('rechaza strings, booleanos y otros tipos sin conversión automática', () => {
      for (const value of ['0', true, false, {}, []]) {
        const error = assertInvalid({ stock: value }, 'stock');

        assert.equal(error.errors.stock.name, 'CastError');
      }
    });

    it('rechaza null', () => {
      const error = assertInvalid({ stock: null }, 'stock');

      assert.equal(error.errors.stock.name, 'ValidatorError');
      assert.match(error.errors.stock.message, /entero seguro no negativo/);
    });
  });

  describe('active', () => {
    it('tiene valor predeterminado true', () => {
      const product = assertValid();

      assert.equal(product.active, true);
    });

    it('acepta booleanos true y false', () => {
      assert.equal(assertValid({ active: true }).active, true);
      assert.equal(assertValid({ active: false }).active, false);
    });

    it('rechaza strings, números y otros tipos sin conversión automática', () => {
      for (const value of ['true', 'false', 1, 0, {}, []]) {
        const error = assertInvalid({ active: value }, 'active');

        assert.equal(error.errors.active.name, 'CastError');
      }
    });

    it('rechaza null', () => {
      const error = assertInvalid({ active: null }, 'active');

      assert.equal(error.errors.active.name, 'ValidatorError');
      assert.match(error.errors.active.message, /booleano/);
    });
  });

  describe('createdBy', () => {
    it('es obligatorio', () => {
      assertRequired('createdBy');
    });

    it('acepta un ObjectId válido', () => {
      const createdBy = new mongoose.Types.ObjectId();
      const product = assertValid({ createdBy });

      assert.equal(product.createdBy, createdBy);
    });

    it('acepta y convierte un ObjectId hexadecimal canónico de 24 caracteres', () => {
      const hex = '0123456789abcdef01234567';
      const product = assertValid({ createdBy: hex });

      assert.ok(product.createdBy instanceof mongoose.Types.ObjectId);
      assert.equal(product.createdBy.toHexString(), hex);
    });

    it('acepta un ObjectId válido aunque no exista en la base', () => {
      const product = assertValid({
        createdBy: new mongoose.Types.ObjectId(),
      });

      assert.ok(product.createdBy instanceof mongoose.Types.ObjectId);
    });

    it('rechaza null como campo obligatorio', () => {
      const error = assertInvalid({ createdBy: null }, 'createdBy');

      assert.equal(error.errors.createdBy.kind, 'required');
    });

    it('rechaza valores no convertibles o no canónicos', () => {
      const invalidCreatedByValues = [
        'no-es-objectid',
        'abcdefghijkl',
        '0123456789abcdef0123456',
        '0123456789abcdef012345678',
        123,
        123456789012,
        {},
        [],
        true,
        Buffer.alloc(12),
      ];

      for (const createdBy of invalidCreatedByValues) {
        const error = assertInvalid({ createdBy }, 'createdBy');

        assert.equal(error.errors.createdBy.name, 'CastError');
      }
    });
  });
});
