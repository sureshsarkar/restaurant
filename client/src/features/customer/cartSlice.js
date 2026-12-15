import { createSlice } from '@reduxjs/toolkit';

const KEY = (qr) => `rms-cart:${qr}`;
const empty = { qr: null, lines: [], couponCode: '', tip: { type: 'percent', value: 0 }, customerName: '', customerPhone: '', specialInstructions: '', paymentChoice: 'pay_at_counter' };

const sameLine = (a, b) => a.menuItem === b.menuItem && a.size === b.size && a.addOns.join() === b.addOns.join() && (a.notes || '') === (b.notes || '');

const slice = createSlice({
  name: 'cart',
  initialState: empty,
  reducers: {
    hydrate(_, { payload: qr }) {
      try { return { ...empty, ...JSON.parse(localStorage.getItem(KEY(qr)) || '{}'), qr }; } catch { return { ...empty, qr }; }
    },
    addLine(state, { payload }) {
      const line = { ...payload, addOns: [...(payload.addOns || [])].sort() };
      const hit = state.lines.find((l) => sameLine(l, line));
      if (hit) hit.quantity = Math.min(20, hit.quantity + line.quantity); else state.lines.push({ ...line, key: crypto.randomUUID() });
    },
    setQuantity(state, { payload: { key, quantity } }) {
      if (quantity <= 0) state.lines = state.lines.filter((l) => l.key !== key);
      else { const l = state.lines.find((x) => x.key === key); if (l) l.quantity = Math.min(20, quantity); }
    },
    removeLine(state, { payload: key }) { state.lines = state.lines.filter((l) => l.key !== key); },
    dropMissing(state, { payload: validIds }) { state.lines = state.lines.filter((l) => validIds.includes(l.menuItem)); },
    setField(state, { payload: [k, v] }) { state[k] = v; },
    clearAfterOrder(state) { state.lines = []; state.couponCode = ''; state.specialInstructions = ''; state.tip = { type: 'percent', value: 0 }; },
  },
});

export const { hydrate, addLine, setQuantity, removeLine, dropMissing, setField, clearAfterOrder } = slice.actions;
export default slice.reducer;

/** Persists the cart (never the session token) so a page refresh at the table does not lose it. */
export const persistCart = (state) => { if (state.qr) { try { localStorage.setItem(KEY(state.qr), JSON.stringify(state)); } catch { /* storage full/blocked */ } } };
