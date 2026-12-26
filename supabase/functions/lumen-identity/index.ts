import { createClient } from 'npm:@supabase/supabase-js@2.118.0';
import { createIdentityHandler, StepError } from './handler.ts';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } });
async function ask(name: string, details: object) {
  // Well before a station stops waiting (15 s), so nothing it gave up on is carried out later.
  const { data, error } = await db.rpc(name, details).abortSignal(AbortSignal.timeout(6000));
  if (error) throw new StepError(`${name} unavailable ${error.code || 'without an answer'}`);
  return data;
}
Deno.serve(createIdentityHandler({
  account: async token => {
    const { data, error } = await db.auth.getUser(token);
    // A token that has ended is an answer. A service that is down is not.
    if (error && (!error.status || error.status >= 500)) throw new StepError(`account check unavailable ${error.status ?? 'without an answer'}`);
    return data.user?.email_confirmed_at ? data.user.id : undefined;
  },
  installed: async (deviceId, secretHash) => await ask('lumen_identity_installed', { p_device: deviceId, p_hash: secretHash }) === true,
  sync: async (proof, sent) => {
    const who = 'owner' in proof ? { p_device: null, p_hash: null, p_owner: proof.owner } : { p_device: proof.deviceId, p_hash: proof.secretHash, p_owner: null };
    const answer = await ask('lumen_identity_sync', { ...who, p_sent: sent });
    if (!answer) throw new StepError('lumen_identity_sync gave no answer');
    return answer;
  },
}));
