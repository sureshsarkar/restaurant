import { configureStore } from '@reduxjs/toolkit';
import auth, { sessionExpired, sessionRefreshed } from '@/features/auth/authSlice';
import cart, { persistCart } from '@/features/customer/cartSlice';
import { registerAuthHandlers } from '@/services/api';

export const store = configureStore({ reducer: { auth, cart } });
store.subscribe(() => persistCart(store.getState().cart));

registerAuthHandlers({
  onRefreshed: (data) => store.dispatch(sessionRefreshed(data)),
  onAuthFailure: () => store.dispatch(sessionExpired()),
});
