const test = require('node:test');
const assert = require('node:assert/strict');
const passing = () => ({ schemaVersion: 1, mode: 'packaged', platform: 'win32', arch: 'x64', result: 'passed',
  functionalChecksPassed: true, validationStage: 'output-continuity', outputContinuity: [{}, {}, {}] });

test('only a fully passing installed smoke run can qualify a release candidate', async () => {
  const { windowsCandidatePolicy } = await import('../scripts/windows-candidate-policy.mjs');
  assert.equal(windowsCandidatePolicy('release', passing()).publicDistributionAllowed, true);
  assert.throws(() => windowsCandidatePolicy('release', { ...passing(), result: 'failed' }), /not qualified/);
});

test('a private hardware test keeps output failures visible and cannot enable distribution', async () => {
  const { windowsCandidatePolicy } = await import('../scripts/windows-candidate-policy.mjs');
  for (const result of ['passed', 'failed']) {
    const policy = windowsCandidatePolicy('hardware-test', { ...passing(), result });
    assert.equal(policy.publicDistributionAllowed, false);
    assert.equal(policy.status, 'private-hardware-test-only');
    assert.equal(policy.installedSmoke, result === 'passed' ? 'passed' : 'functional-passed-output-failed');
  }
});

test('neither build purpose retains functional failures, wrong platforms or incomplete evidence', async () => {
  const { windowsCandidatePolicy } = await import('../scripts/windows-candidate-policy.mjs');
  for (const purpose of ['release', 'hardware-test']) for (const patch of [
    { mode: 'source' }, { platform: 'darwin' }, { arch: 'arm64' }, { schemaVersion: 0 },
    { functionalChecksPassed: false }, { validationStage: 'functional' }, { result: 'unknown' },
    { outputContinuity: [] }, { outputContinuity: undefined },
  ]) assert.throws(() => windowsCandidatePolicy(purpose, { ...passing(), ...patch }), /required/);
  assert.throws(() => windowsCandidatePolicy('unknown', passing()), /Unknown/);
});
