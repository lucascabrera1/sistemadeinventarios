import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { describe, it } from 'node:test';
import { readSecret } from '../src/utils/readSecret.js';

const createInput = () => {
  const input = new PassThrough();
  input.isTTY = true;
  input.rawModeCalls = [];
  input.setRawMode = (value) => {
    input.rawModeCalls.push(value);
    return input;
  };
  return input;
};

const createOutput = () => {
  const output = new PassThrough();
  output.setEncoding('utf8');
  return output;
};

describe('lectura de contraseñas sin eco', () => {
  it('lee una contraseña con Enter', async () => {
    const input = createInput();
    const output = createOutput();
    const promise = readSecret('Contraseña: ', { input, output });

    input.write('secreto\r');

    assert.equal(await promise, 'secreto');
    assert.equal(output.read(), 'Contraseña: \n');
    assert.deepEqual(input.rawModeCalls, [true, false]);
  });

  it('soporta backspace y saltos de línea LF', async () => {
    const input = createInput();
    const output = createOutput();
    const promise = readSecret('Contraseña: ', { input, output });

    input.write('secreto\u007f\u007f\u0008x\n');

    assert.equal(await promise, 'secrx');
    assert.equal(output.read(), 'Contraseña: \n');
  });

  it('cancela con Ctrl+C', async () => {
    const input = createInput();
    const output = createOutput();
    const promise = readSecret('Contraseña: ', { input, output });

    input.write('\u0003');

    await assert.rejects(promise, (error) => error.code === 'CLI_CANCELLED');
    assert.deepEqual(input.rawModeCalls, [true, false]);
  });

  it('cancela si la entrada termina sin Enter', async () => {
    const input = createInput();
    const output = createOutput();
    const promise = readSecret('Contraseña: ', { input, output });

    input.end();

    await assert.rejects(promise, (error) => error.code === 'CLI_CANCELLED');
    assert.deepEqual(input.rawModeCalls, [true, false]);
  });

  it('restaura el modo de terminal si la entrada emite un error', async () => {
    const input = createInput();
    const output = createOutput();
    const promise = readSecret('Contraseña: ', { input, output });

    input.emit('error', new Error('fallo de entrada'));

    await assert.rejects(
      promise,
      (error) => error.code === 'CLI_INPUT_ERROR',
    );
    assert.deepEqual(input.rawModeCalls, [true, false]);
  });

  it('rechaza entradas que no son una terminal interactiva', async () => {
    const input = new PassThrough();
    const output = createOutput();

    await assert.rejects(
      readSecret('Contraseña: ', { input, output }),
      (error) => error.code === 'TTY_REQUIRED',
    );
  });
});
