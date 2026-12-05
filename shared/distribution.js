export const proFeatures = Object.freeze(['listen', 'remote', 'create-share', 'ai-writing']);
// Missing plan claims in older signed leases never imply a paid entitlement.
export function licensePlan(grant, now = Date.now()) {
  return grant?.plan === 'pro' && (grant.proExpiresAt == null || grant.proExpiresAt * 1000 > now) ? 'pro' : 'free';
}
// Public deployment configuration. Never put service or signing secrets here.
export const distribution = {
  "issuer": "lumen-lab",
  "url": "https://xfppsgiothkvhndmbixx.supabase.co",
  "publishableKey": "sb_publishable_4jSgOWLWJviBajnzSGg_OA_LxsZXa9a",
  "publicKey": "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAFnTDIlNy1En6rmUkGqqt0sp5sth12c5yn3pGdqu80IA=\n-----END PUBLIC KEY-----\n",
  "version": "1.1.4",
  "channel": "stable"
};
