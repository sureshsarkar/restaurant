export const rupeesToPaise = (v) => { const n = Math.round(parseFloat(v) * 100); return Number.isFinite(n) ? n : 0; };
export const paiseToRupees = (p) => (p / 100).toString();
