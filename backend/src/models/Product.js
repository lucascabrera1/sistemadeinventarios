import mongoose from 'mongoose';

const GRAPHEME_SEGMENTER = new Intl.Segmenter(undefined, {
  granularity: 'grapheme',
});

const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;
const SKU_PATTERN = /^[A-Z0-9_-]{3,50}$/;

const UNICODE_CONTROL = /\p{Cc}/u;
const UNICODE_FORMAT = /\p{Cf}/u;
const UNICODE_UNPAIRED_SURROGATE = /\p{Cs}/u;
const UNICODE_PRIVATE_USE = /\p{Co}/u;
const BIDI_CONTROL = /\p{Bidi_Control}/u;
const UNICODE_LINE_OR_PARAGRAPH_SEPARATOR = /[\u2028\u2029]/;
const EDGE_LINE_CONTROL = /^[\t\n\r]|[\t\n\r]$/;
const TRIM_UNICODE_SPACES = /^\p{Zs}+|\p{Zs}+$/gu;

const countGraphemes = (value) => [
  ...GRAPHEME_SEGMENTER.segment(value),
].length;

const castStrictString = (value) => {
  if (value === undefined || typeof value === 'string') {
    return value;
  }

  throw new Error('El valor debe ser un string');
};

const castStrictNumber = (value) => {
  if (value === undefined || typeof value === 'number') {
    return value;
  }

  throw new Error('El valor debe ser un number');
};

const castStrictBoolean = (value) => {
  if (value === undefined || typeof value === 'boolean') {
    return value;
  }

  throw new Error('El valor debe ser un boolean');
};

const castStrictObjectId = (value) => {
  if (value === undefined) {
    return value;
  }

  if (value instanceof mongoose.Types.ObjectId) {
    return value;
  }

  if (typeof value === 'string' && OBJECT_ID_PATTERN.test(value)) {
    return new mongoose.Types.ObjectId(value);
  }

  throw new Error('El valor debe ser un ObjectId válido');
};

const normalizeText = (value) => {
  if (typeof value !== 'string') {
    return castStrictString(value);
  }

  return value.replace(TRIM_UNICODE_SPACES, '');
};

const toAsciiUppercase = (value) => {
  if (typeof value !== 'string') {
    return value;
  }

  return value.replace(/[a-z]/g, (character) => character.toUpperCase());
};

const hasDisallowedUnicode = (
  value,
  { allowLineControls = false } = {},
) => {
  if (
    UNICODE_UNPAIRED_SURROGATE.test(value) ||
    UNICODE_PRIVATE_USE.test(value) ||
    BIDI_CONTROL.test(value) ||
    UNICODE_LINE_OR_PARAGRAPH_SEPARATOR.test(value)
  ) {
    return true;
  }

  const withoutAllowedFormatCharacters = value.replace(
    /[\u200C\u200D]/gu,
    '',
  );

  if (UNICODE_FORMAT.test(withoutAllowedFormatCharacters)) {
    return true;
  }

  if (!allowLineControls) {
    return UNICODE_CONTROL.test(value);
  }

  const withoutAllowedLineControls = value
    .replace(/\r\n/g, '')
    .replace(/[\t\n]/g, '');

  return UNICODE_CONTROL.test(withoutAllowedLineControls);
};

const validateNameLength = (value) => {
  if (typeof value !== 'string') {
    return true;
  }

  const length = countGraphemes(value);

  return length >= 2 && length <= 120;
};

const validateNameCharacters = (value) => {
  if (typeof value !== 'string') {
    return true;
  }

  return !hasDisallowedUnicode(value);
};

const validateDescriptionLength = (value) => {
  if (typeof value !== 'string') {
    return true;
  }

  return countGraphemes(value) <= 500;
};

const validateDescriptionCharacters = (value) => {
  if (typeof value !== 'string') {
    return true;
  }

  if (EDGE_LINE_CONTROL.test(value)) {
    return false;
  }

  return !hasDisallowedUnicode(value, { allowLineControls: true });
};

const validateSku = (value) => {
  if (typeof value !== 'string') {
    return true;
  }

  return SKU_PATTERN.test(value);
};

const validatePriceCents = (value) => {
  return value === undefined || (
    Number.isSafeInteger(value) && value > 0
  );
};

const validateStock = (value) => {
  return value === undefined || (
    Number.isSafeInteger(value) && value >= 0
  );
};

const validateActive = (value) => {
  return value === undefined || typeof value === 'boolean';
};

const productSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'El nombre es obligatorio'],
      set: normalizeText,
      cast: castStrictString,
      validate: [
        {
          validator: validateNameLength,
          message: 'El nombre debe tener entre 2 y 120 grafemas',
        },
        {
          validator: validateNameCharacters,
          message: 'El nombre contiene caracteres no permitidos',
        },
      ],
    },
    description: {
      type: String,
      default: '',
      set: normalizeText,
      cast: castStrictString,
      validate: [
        {
          validator: validateDescriptionLength,
          message: 'La descripción no puede superar los 500 grafemas',
        },
        {
          validator: validateDescriptionCharacters,
          message: 'La descripción contiene caracteres no permitidos',
        },
      ],
    },
    sku: {
      type: String,
      required: [true, 'El SKU es obligatorio'],
      trim: true,
      set: toAsciiUppercase,
      cast: castStrictString,
      validate: {
        validator: validateSku,
        message:
          'El SKU debe tener entre 3 y 50 caracteres y solo permitir A-Z, 0-9, - y _',
      },
    },
    priceCents: {
      type: Number,
      required: [true, 'El precio es obligatorio'],
      cast: castStrictNumber,
      validate: {
        validator: validatePriceCents,
        message: 'priceCents debe ser un entero seguro positivo',
      },
    },
    stock: {
      type: Number,
      default: 0,
      cast: castStrictNumber,
      validate: {
        validator: validateStock,
        message: 'stock debe ser un entero seguro no negativo',
      },
    },
    active: {
      type: Boolean,
      default: true,
      cast: castStrictBoolean,
      validate: {
        validator: validateActive,
        message: 'active debe ser un booleano',
      },
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'createdBy es obligatorio'],
      cast: castStrictObjectId,
    },
  },
  {
    collection: 'products',
    timestamps: true,
    strict: 'throw',
    autoIndex: false,
    autoCreate: false,
  },
);

productSchema.index(
  { sku: 1 },
  { unique: true, name: 'sku_unique_idx' },
);

const Product = mongoose.model('Product', productSchema);

export default Product;
