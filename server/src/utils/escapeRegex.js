/** Makes user text safe to use inside a RegExp (no injection of patterns). */
export const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
