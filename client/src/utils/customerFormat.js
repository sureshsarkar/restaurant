import { formatMoney } from '@rms/shared';

export const money = (p) => formatMoney(p);
export const dispName = (o, lang) => (lang === 'hi' && o.nameHi ? o.nameHi : o.name);

/** Display-only estimate of one portion's price; the authoritative total always comes from the server quote. */
export function estimateUnit(item, sizeId, addOnIds) {
  const size = item.sizes.find((s) => s._id === sizeId);
  let unit = item.basePrice + (size?.priceDelta || 0) + addOnIds.reduce((a, id) => a + (item.addOns.find((x) => x._id === id)?.priceDelta || 0), 0);
  const before = unit;
  if (item.offer?.type === 'percent') unit -= Math.round((unit * item.offer.value) / 100);
  else if (item.offer?.type === 'flat') unit -= Math.min(unit, item.offer.value);
  return { unit: Math.max(0, unit), before };
}

export const defaultSize = (item) => (item.sizes.find((s) => s.isDefault && s.isAvailable) || item.sizes.find((s) => s.isAvailable))?._id;

export const STEPS = [['placed', 'Placed'], ['confirmed', 'Confirmed'], ['preparing', 'Preparing'], ['ready', 'Ready'], ['served', 'Served']];
