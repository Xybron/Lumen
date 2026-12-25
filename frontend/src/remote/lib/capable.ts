/** Whether this browser has what the remote is made of. public-phone/check.js asks the same for browsers too old to read this. */
export const capable = () => typeof Object.hasOwn === 'function' && typeof WebSocket === 'function' && !!globalThis.crypto?.subtle && typeof [].at === 'function';
