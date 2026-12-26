/** The most there may be of each: characters of a text, or of a picture as base64. */
export const DETAIL_LIMITS: Readonly<{ name: 80; location: 120; displayName: 60; logo: 600000; photo: 200000 }>;
/** Words without the characters nobody sees that break a line or reverse a text. */
export function plainWords(words: string): string;
