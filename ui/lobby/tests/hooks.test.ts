import assert from 'node:assert/strict';
import { test } from 'node:test';

import LobbyHooks from '../src/hooks';
import type { Hook } from '../src/interfaces';

const offer = (id: string): Hook => ({
  id,
  clock: '5+3',
  t: 420,
  s: 3,
  i: 1,
  perf: 'blitz',
  action: 'join',
});

test('new socket offers appear before the next lobby list refresh', () => {
  const hooks = new LobbyHooks();
  const standard = offer('standard');
  const hex = { ...offer('hex'), variant: 'glinski' as const };
  hooks.onCreate({ hook: hex });

  hooks.add(standard);
  hooks.add(hex);
  hooks.add(standard);

  assert.deepEqual(hooks.stepHooks, [standard, hex]);
  assert.equal(hooks.find(hex.id)?.action, 'cancel');
});

test('offers received during a list transition appear after that transition', () => {
  const hooks = new LobbyHooks();
  const challenge = offer('standard');
  hooks.stepping = true;
  hooks.add(challenge);
  assert.deepEqual(hooks.stepHooks, []);
  hooks.stepping = false;
  hooks.flush();
  assert.deepEqual(hooks.stepHooks, [challenge]);
});
