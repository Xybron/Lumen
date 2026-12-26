/** A church owns its workspace and its license; operators retain individual identities. */
export interface WorkspaceLicense {
  workspaceId: string;
  scope: 'church-workspace';
  status: 'not-activated';
  /** A verified license issuer is not connected in this phase. */
  activationAvailable: false;
}

export interface ChurchWorkspaceProfile {
  id: string;
  name: string;
  location: string;
  /** Normalized PNG data, configured by a workspace administrator. */
  logo?: string;
  revision: number;
  updatedAt: string;
  mode: 'local' | 'provisioned';
}

export interface WorkspaceSettingsData {
  workspace: ChurchWorkspaceProfile;
  license: WorkspaceLicense;
}

/** Where the church's details are kept.
 * `computer`: here only, because this station belongs to no account. `account`: here and in the account.
 * `saving`: here, and on the way to the account. `waiting`: here, until the account can be reached. */
export type WorkspaceSync = 'computer' | 'account' | 'saving' | 'waiting';

export interface WorkspaceSettingsSnapshot extends WorkspaceSettingsData {
  sync: WorkspaceSync;
  access: { canManageWorkspace: boolean; localAccounts: true };
}

export interface WorkspaceSettingsUpdate {
  revision: number;
  name: string;
  location: string;
  /** Normalized PNG data, configured by a workspace administrator. */
  logo?: string;
}

/** What Lumen shows of a church, also where nobody has signed in yet. */
export interface WorkspaceBrand {
  /** Empty until the church has a name. */
  name: string;
  location: string;
  /** The logo's address on this station. A changed logo has another address. */
  logo: string | null;
  /** The colour behind the logo, when it needs its own to be seen well. */
  tile: string | null;
}
