// What an account keeps of a church and of a person. The station and the lumen-identity
// service use the same rules, so neither offers what the other one refuses.

/** The most there may be of each: characters of a text, or of a picture as base64. */
export const DETAIL_LIMITS = Object.freeze({ name: 80, location: 120, displayName: 60, logo: 600_000, photo: 200_000 });

/** Words without the characters nobody sees that break a line or reverse a text. Copying a name can bring them along. */
export const plainWords = words => words.replace(/[\p{Cc}\p{Cs}\u2028-\u202e\u2066-\u2069]/gu, '').trim();
