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

export interface WorkspaceSettingsSnapshot extends WorkspaceSettingsData {
  access: { canManageWorkspace: boolean; localAccounts: true };
}

export interface WorkspaceSettingsUpdate {
  revision: number;
  name: string;
  location: string;
  /** Normalized PNG data, configured by a workspace administrator. */
  logo?: string;
}
