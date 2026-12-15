let loading;
/** Loads Razorpay Checkout on demand (only guests who choose to pay online download it). */
export function loadCheckout() {
  if (window.Razorpay) return Promise.resolve(window.Razorpay);
  loading ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://checkout.razorpay.com/v1/checkout.js';
    s.async = true;
    s.onload = () => (window.Razorpay ? resolve(window.Razorpay) : reject(new Error('Payment window could not load')));
    s.onerror = () => { loading = null; reject(new Error('Could not reach the payment provider. Check your connection and try again.')); };
    document.head.appendChild(s);
  });
  return loading;
}
