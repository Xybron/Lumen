export const proFeatures = Object.freeze(['listen', 'remote', 'create-share', 'ai-writing']);
// Missing plan claims in older signed leases never imply a paid entitlement.
export function licensePlan(grant, now = Date.now()) {
  return grant?.plan === 'pro' && (grant.proExpiresAt == null || grant.proExpiresAt * 1000 > now) ? 'pro' : 'free';
}
// Public deployment configuration. Never put service or signing secrets here.
export const distribution = {
  "issuer": "lumen-lab",
  "url": "https://fccuggjjzvcmnxjimnto.supabase.co",
  "publishableKey": "sb_publishable_FKVHu50EtrqeyRKidmdF2g_Ev3nkjx8",
  "publicKey": "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAT/WitUHUTo62n7CYNANj6YFbosnFf647mpLDyeAn+4c=\n-----END PUBLIC KEY-----\n",
  "version": "1.1.4",
  "channel": "stable"
};
