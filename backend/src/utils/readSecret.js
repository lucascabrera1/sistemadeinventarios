import { ApiError } from './ApiError.js';

const CTRL_C = '\u0003';
const BACKSPACE = '\u0008';
const DELETE = '\u007f';
const CARRIAGE_RETURN = '\r';
const LINE_FEED = '\n';

const cancelledError = () =>
  new ApiError(130, 'Operación cancelada', 'CLI_CANCELLED');

const readSecret = (
  prompt,
  { input = process.stdin, output = process.stdout } = {},
) => {
  if (!input?.isTTY || typeof input.setRawMode !== 'function') {
    return Promise.reject(
      new ApiError(
        422,
        'La contraseña debe ingresarse en una terminal interactiva',
        'TTY_REQUIRED',
      ),
    );
  }

  output.write(prompt);

  return new Promise((resolve, reject) => {
    let value = '';
    let settled = false;

    const cleanup = () => {
      input.removeListener('data', onData);
      input.removeListener('end', onEnd);
      input.removeListener('error', onError);

      try {
        input.setRawMode(false);
      } catch {}

      try {
        input.pause();
      } catch {}
    };

    const settle = (resolver, result) => {
      if (settled) {
        return;
      }

      settled = true;
      cleanup();
      output.write('\n');
      resolver(result);
    };

    const onData = (chunk) => {
      for (const character of String(chunk)) {
        if (character === CTRL_C) {
          settle(reject, cancelledError());
          return;
        }

        if (character === CARRIAGE_RETURN || character === LINE_FEED) {
          settle(resolve, value);
          return;
        }

        if (character === BACKSPACE || character === DELETE) {
          value = [...value].slice(0, -1).join('');
          continue;
        }

        if (character < ' ') {
          continue;
        }

        value += character;
      }
    };

    const onEnd = () => {
      settle(reject, cancelledError());
    };

    const onError = () => {
      settle(
        reject,
        new ApiError(500, 'No se pudo leer la contraseña', 'CLI_INPUT_ERROR'),
      );
    };

    input.setEncoding('utf8');
    input.setRawMode(true);
    input.resume();
    input.on('data', onData);
    input.once('end', onEnd);
    input.once('error', onError);
  });
};

export { readSecret };
