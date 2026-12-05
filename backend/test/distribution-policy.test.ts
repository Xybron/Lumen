import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { verifyLicense, releasePolicy, compareVersions } from '../src/distribution-policy.js';
import { licensePlan } from '../../shared/distribution.js';
const keys = generateKeyPairSync('ed25519'), pub = keys.publicKey.export({type:'spki',format:'pem'}) as string;
const signed = (data: unknown) => { const payload = Buffer.from(JSON.stringify(data)).toString('base64url'); return { payload, signature: sign(null, Buffer.from(payload), keys.privateKey).toString('base64url') }; };
const now = Date.now(), issuedAt = Math.floor(now/1000), expected = { issuer:'lumen-lab', deviceId:'device', ownerId:'owner' };
const license = { ...expected, kind:'license', version:1, workspaceId:'workspace', name:'Test church', location:'', issuedAt, expiresAt:issuedAt+30*86400 };
test('signed plans default to Free, reject invalid claims and expire Pro independently of core access', () => {
  assert.equal(licensePlan(verifyLicense(signed(license),pub,expected,now)), 'free');
  const active = verifyLicense(signed({...license,plan:'pro',proExpiresAt:issuedAt+60}),pub,expected,now);
  assert.equal(licensePlan(active,now), 'pro');
  assert.equal(licensePlan(active,(issuedAt+60)*1000), 'free');
  assert.doesNotThrow(() => verifyLicense(signed(active),pub,expected,(issuedAt+61)*1000));
  assert.equal(licensePlan({plan:'pro',proExpiresAt:null},now), 'pro');
  for (const patch of [{plan:'admin'},{proExpiresAt:'never'},{proExpiresAt:-1}]) assert.throws(()=>verifyLicense(signed({...license,...patch}),pub,expected,now));
});
test('offline licenses require a signature, matching computer and owner, valid dates and a maximum of 30 days', () => {
  assert.equal(verifyLicense(signed(license),pub,expected,now).name,'Test church');
  assert.throws(() => verifyLicense({...signed(license),payload:Buffer.from(JSON.stringify({...license,expiresAt:issuedAt+99*86400})).toString('base64url')},pub,expected,now));
  for (const patch of [{deviceId:'other'},{ownerId:'other'},{issuer:'other'},{expiresAt:issuedAt+31*86400},{expiresAt:issuedAt},{expiresAt:'forever'},{kind:'release'}]) assert.throws(() => verifyLicense(signed({...license,...patch}),pub,expected,now));
  assert.throws(() => verifyLicense(signed(license),pub,expected,(license.expiresAt+1)*1000));
  assert.throws(() => verifyLicense(signed(license),pub,expected,now,now+600000));
  assert.doesNotThrow(() => verifyLicense(signed(license),pub,expected,now,now+60000));
});
test('update policy uses semantic numeric order and only trusted target-specific HTTPS releases', () => {
  const target = {issuer:'lumen-lab',platform:'darwin',arch:'arm64',channel:'stable',version:'1.1.0'};
  const release = {platform:target.platform,arch:target.arch,channel:target.channel,version:'1.10.0',minimum_version:'1.1.0',download_url:'https://downloads.example.com/lumen.dmg',sha256:'a'.repeat(64),notes:'Update',published_at:new Date(now).toISOString()};
  const doc = (r:unknown) => signed({ ...target,kind:'release',checkedAt:issuedAt,release:r });
  assert.equal(compareVersions('1.10.0','1.9.0'),1);
  assert.equal(releasePolicy(doc(release),pub,target)?.required,false);
  assert.equal(releasePolicy(doc({...release,minimum_version:'1.2.0'}),pub,target)?.required,true);
  assert.equal(releasePolicy(doc(null),pub,target),null);
  assert.equal(releasePolicy(doc({...release,version:'1.1.0'}),pub,target),null);
  for (const patch of [{download_url:'http://example.com/app'},{download_url:'javascript:alert(1)'},{sha256:''},{arch:'x64'},{minimum_version:'2.0.0'}]) assert.throws(() => releasePolicy(doc({...release,...patch}),pub,target));
});
