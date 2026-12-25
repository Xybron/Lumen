import path from 'node:path';
import { distribution } from '../../../shared/distribution.js';
import { REMOTE_ORIGIN } from '../../../shared/remote-control.js';
import type { StationWorkspace } from '../../../shared/workspace.js';
import { stationUser, userCan } from '../auth.js';
import type { DistributionAccess } from '../distribution-access.js';
import { DATA_DIR, FRONTEND_DIST } from '../paths.js';
import type { createProduction } from '../production.js';
import { stationRemoteAccess } from '../station-remote.js';
import { WorkspaceSettingsStore } from '../workspace-settings.js';
import type { RelayHandle } from '../ws.js';
import { stationClock } from './clock.js';
import { createRemoteCloud, type RemoteCloudRequest } from './cloud.js';
import { createRemoteDesk, type RemoteDeskOptions } from './desk.js';
import { createRemoteDirect } from './direct.js';
import { createRemoteLinks } from './index.js';
import { remoteGatewayFromEnv } from './local-gateway.js';
import { createRemoteLocal } from './local.js';
import { createRemoteReach } from './reach.js';
import { createRemoteRelay } from './relay.js';
import type { RemoteDirect, RemoteStation } from './types.js';

// All the parts of shared remote links, put together for this station. types.ts says how they fit.

/** How old the church's name may be. */
const NAME_MS = 5000;

export interface RemoteStationSetup {
  access: DistributionAccess;
  workspace: StationWorkspace;
  production: Awaited<ReturnType<typeof createProduction>>;
  worship: RemoteDeskOptions['worship'];
  relay: RemoteDeskOptions['relay'] & Pick<RelayHandle, 'injectRemote'>;
  content: RemoteDeskOptions['content'];
  /** The station's own check of the internet. */
  online(): Promise<boolean>;
  /** Another relay and cloud, for tests. Only code can choose them: a setting could send phones somewhere else. */
  service?: { origin: string; request: RemoteCloudRequest };
}

export async function createRemoteStation({ access, workspace, production, worship, relay, content, online, service }: RemoteStationSetup): Promise<RemoteStation & Pick<RemoteDirect, 'handleUpgrade'>> {
  // An administrator's own address wins. Otherwise someone at an installed station can set one up in Share remote.
  const source = await remoteGatewayFromEnv() ?? (process.env.LUMEN_DATA_DIR ? stationRemoteAccess(DATA_DIR) : undefined);
  const settings = new WorkspaceSettingsStore(DATA_DIR, workspace);
  let name = '', namedAt = -Infinity;
  /** Settings and activation both write it, so it is read again while phones ask for it. */
  const readName = async () => { namedAt = stationClock(); const saved = await settings.read(); name = saved.workspace.name; };
  await readName().catch(() => {});

  const direct = createRemoteDirect({ isEngine: production.isEngine });
  const desk = createRemoteDesk({
    production: production.remote, worship, relay, content, assertProduction: access.assertProduction,
    rest: () => direct.rest, onrest: listener => direct.subscribe(listener),
  });
  const cloud = createRemoteCloud({ request: service?.request ?? access.remoteRequest.bind(access) });
  const links = await createRemoteLinks({
    directory: path.join(DATA_DIR, 'remote-links'), desk, direct, cloud, reach: createRemoteReach(),
    station() {
      if (stationClock() - namedAt > NAME_MS) void readName().catch(() => {});
      return !name || name === 'Church workspace' ? 'Lumen' : name;
    },
    ready: () => access.remoteReady(), assertPlan: access.assertRemote, used: () => access.remoteUsed(),
    allowed(id) { const user = stationUser(id); return !!user && userCan(user, '*', 'author'); },
    changed: () => { relay.injectRemote({ t: 'remote-links' }); },
    relay: wiring => createRemoteRelay({ ...wiring, origin: service?.origin ?? REMOTE_ORIGIN, version: process.env.LUMEN_APP_VERSION || distribution.version, cloud, online }),
    local: wiring => source ? createRemoteLocal({ ...wiring, pages: path.join(FRONTEND_DIST, 'phone'), source }) : null,
  });
  return {
    ...links, handleUpgrade: direct.handleUpgrade.bind(direct),
    async close() { try { await links.close(); } finally { desk.close(); direct.close(); } },
  };
}
