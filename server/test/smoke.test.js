import { test } from 'node:test';
import assert from 'node:assert/strict';
import { logger } from '../src/util/logger.js';

test('logger has info/warn/error', () => {
  assert.equal(typeof logger.info, 'function');
  assert.equal(typeof logger.warn, 'function');
  assert.equal(typeof logger.error, 'function');
});
