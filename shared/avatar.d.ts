/** Who a picture belongs to: a photo they chose, or a drawing made from the seed. */
export interface PersonAvatar { seed: string; photo: string | null }
/** The Lumen drawing for someone without a photo, as SVG. The same seed always gives the same picture. */
export function avatarSvg(seed: string): string;
/** The same drawing as an address for an <img>. */
export function avatarUrl(seed: string): string;
