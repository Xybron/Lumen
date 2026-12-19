export const distribution: { issuer: string; url: string; publishableKey: string; publicKey: string; version: string; channel: string };
export interface SignedDocument { payload: string; signature: string }
export type LicensePlan = 'free' | 'pro';
export interface UpgradeRequest { id: string; status: 'pending' | 'fulfilled' | 'declined'; requestedAt: string; reviewedAt: string | null }
export interface UpgradeRequestResult { request: UpgradeRequest | null; alreadyPro: boolean }
export type ProFeature = 'listen' | 'remote' | 'create-share' | 'ai-writing';
export const proFeatures: readonly ProFeature[];
export function licensePlan(grant: Pick<LicenseGrant, 'plan' | 'proExpiresAt'> | null, now?: number): LicensePlan;
/** Free plan Pro time, as the server last counted it. Times are Unix seconds. */
export interface ProTimeGrant { allowanceSeconds: number; usedSeconds: number; graceSeconds: number; graceUntil: number | null; aiQuickSeconds: number; aiLongSeconds: number; cloudPaused: boolean; resetsAt: number }
/** Pro plan monthly Cloud listening fair use. */
export interface FairUseGrant { cloudListenSeconds: number; cloudListenLimitSeconds: number; resetsAt: number }
export interface LicenseGrant { kind: 'license'; issuer: string; version: 1; workspaceId: string; ownerId: string; deviceId: string; name: string; location: string; issuedAt: number; expiresAt: number; plan?: LicensePlan; proExpiresAt?: number | null; proTime?: ProTimeGrant | null; fairUse?: FairUseGrant | null }
export interface ProTimeStatus {
  allowanceSeconds: number; remainingSeconds: number; inUse: boolean;
  /** Time has run out while a Pro feature was running; it may finish until graceEndsAt. */
  overtime: boolean; graceEndsAt: string | null;
  aiQuickMinutes: number; aiLongMinutes: number;
  /** The monthly budget for free Pro time is used: Cloud listening and AI resume at cloudResumesAt. */
  cloudPaused: boolean; cloudResumesAt: string;
}
export interface FairUseStatus { cloudListenSeconds: number; cloudListenLimitSeconds: number; resetsAt: string }
export interface Release { platform: string; arch: string; channel: string; version: string; minimum_version: string; download_url: string; sha256: string; notes: string; published_at: string }
export interface AccessStatus {
  canRelease: boolean; productionAllowed: boolean; releasePending: boolean; released: boolean; releaseBlockedReason: string | null; otherComputer: string | null;
  managed: boolean; checking: boolean; admitted: boolean; ready: boolean; complete: boolean;
  plan: LicensePlan; proExpiresAt: string | null; features: Record<ProFeature, boolean>;
  proTime: ProTimeStatus | null; fairUse: FairUseStatus | null;
  account: { email: string; signedIn: boolean } | null;
  workspace: { id: string; name: string; location: string; license_status: string } | null;
  offlineUntil: string | null; issue: string | null; cloudSession: boolean;
  version: string; update: { required: boolean; release: Release } | null; updateError: string | null;
}
