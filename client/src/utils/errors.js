export function errorMessage(err, fallback = 'Something went wrong') {
  const e = err?.response?.data?.error;
  if (e?.details?.length) return e.details.map((d) => d.message).join('. ');
  return e?.message || err?.message || fallback;
}
