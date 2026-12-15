// All money is stored as integer minor units (paise). Never use floats for arithmetic.
export const toMinor = (rupees) => Math.round(Number(rupees) * 100);
export const toMajor = (minor) => Number(minor) / 100;

export function formatMoney(minor, currency = 'INR', locale = 'en-IN') {
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(toMajor(minor));
}

// Percentage with basis points (1800 = 18.00%) to keep tax rates integer too.
export const percentOf = (amountMinor, basisPoints) => Math.round((amountMinor * basisPoints) / 10000);
