import { createHash } from 'node:crypto';
import { Router } from 'express';
import type { RemoteLogo } from '../../shared/remote-control.js';
import type { WorkspaceBrand } from '../../shared/workspace-settings.js';
import { logoTile } from '../../shared/logo-tile.js';
import sharp from './safe-sharp.js';
import { UNNAMED, type WorkspaceSettingsStore } from './workspace-settings.js';

// The church's name and logo for every place that shows the workspace, including the
// sign-in screens, where nobody has a session yet. Nothing else is given out here.

/** Sharp in the phone page's tile of 44 pixels, on screens with three dots to a pixel. */
const PHONE = 132;

async function tileFor(png: Buffer): Promise<string | null> {
  const { data, info } = await sharp(png).resize({ width: 64, height: 64, fit: 'inside' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return logoTile(data, info.width, info.height);
}

export class WorkspaceBranding {
  private logo?: { source: string; version: string; image: Buffer; tile: string | null; small?: Promise<string> };
  constructor(private readonly settings: WorkspaceSettingsStore) {}
  private async current() {
    const { workspace } = await this.settings.read(), source = workspace.logo ?? '';
    if (source && this.logo?.source !== source) {
      const image = Buffer.from(source.slice(source.indexOf(',') + 1), 'base64');
      this.logo = { source, image, version: createHash('sha256').update(image).digest('hex').slice(0, 16), tile: await tileFor(image).catch(() => null) };
    }
    return { workspace, logo: source ? this.logo! : null };
  }
  async read(): Promise<WorkspaceBrand> {
    const { workspace, logo } = await this.current();
    return { name: workspace.name === UNNAMED ? '' : workspace.name, location: workspace.location,
      logo: logo && `/api/workspace/logo/${logo.version}`, tile: logo?.tile ?? null };
  }
  async image() { return (await this.current()).logo; }
  /** Small enough to go along with a message to a phone. */
  async forPhones(): Promise<{ name: string; logo?: RemoteLogo }> {
    const { workspace, logo } = await this.current(), name = workspace.name === UNNAMED ? '' : workspace.name;
    if (!logo) return { name };
    logo.small ??= sharp(logo.image).resize({ width: PHONE, height: PHONE, fit: 'inside', withoutEnlargement: true }).webp({ quality: 88 }).toBuffer()
      .then(image => `data:image/webp;base64,${image.toString('base64')}`);
    return { name, logo: { image: await logo.small, tile: logo.tile } };
  }
}

export function createWorkspaceBrandRouter(brand: WorkspaceBranding): Router {
  const router = Router();
  router.get('/workspace/brand', async (_req, res) => {
    res.set('Cache-Control', 'private, no-store');
    try { res.json(await brand.read()); } catch { res.status(503).json({ error: 'The church’s details could not be read.' }); }
  });
  router.get('/workspace/logo/:version', async (req, res) => {
    const logo = await brand.image().catch(() => null);
    if (!logo) return res.status(404).end();
    // An address belongs to one logo, so a browser may keep it for good. An outdated one gets the logo of today.
    res.set('Cache-Control', req.params.version === logo.version ? 'private, max-age=31536000, immutable' : 'private, no-store');
    res.type('png').send(logo.image);
  });
  return router;
}
