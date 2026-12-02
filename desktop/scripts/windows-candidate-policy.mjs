// Private hardware-test builds can retain a performance failure for real-PC
// validation. They can never acquire the release-qualified provenance marker.
export function windowsCandidatePolicy(purpose, summary) {
  if (!['release', 'hardware-test'].includes(purpose)) throw new Error('Unknown Windows build purpose');
  if (summary?.schemaVersion !== 1 || summary.mode !== 'packaged' || summary.platform !== 'win32' || summary.arch !== 'x64'
    || summary.functionalChecksPassed !== true || summary.validationStage !== 'output-continuity'
    || !['passed', 'failed'].includes(summary.result) || summary.outputContinuity?.length !== 3) {
    throw new Error('Complete installed Windows functional checks and three output samples are required');
  }
  if (purpose === 'release') {
    if (summary.result !== 'passed') throw new Error('Output checks failed; installer is not qualified for distribution');
    return { installedSmoke: 'passed', status: 'candidate-awaiting-hosted-checksum-verification', publicDistributionAllowed: true };
  }
  return { installedSmoke: summary.result === 'passed' ? 'passed' : 'functional-passed-output-failed',
    status: 'private-hardware-test-only', publicDistributionAllowed: false };
}
