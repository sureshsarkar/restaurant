import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import { authApi, refreshSession, setAccessToken } from '@/services/api';
import { errorMessage } from '@/utils/errors';

export const bootstrap = createAsyncThunk('auth/bootstrap', async () => {
  try { return await refreshSession(); } catch { return null; }
});

export const login = createAsyncThunk('auth/login', async (body, { rejectWithValue }) => {
  try { return await authApi.login(body); } catch (e) { return rejectWithValue(errorMessage(e, 'Login failed')); }
});

export const logout = createAsyncThunk('auth/logout', async () => {
  try { await authApi.logout(); } catch { /* cookie may already be gone */ }
});

const initial = { user: null, permissions: [], accessToken: null, status: 'loading', error: null };

const slice = createSlice({
  name: 'auth',
  initialState: initial,
  reducers: {
    sessionRefreshed(state, { payload }) { state.accessToken = payload.accessToken; state.user = payload.user; state.permissions = payload.permissions; },
    sessionExpired() { setAccessToken(null); return { ...initial, status: 'ready' }; },
    userUpdated(state, { payload }) { state.user = { ...state.user, ...payload }; },
  },
  extraReducers: (b) => {
    const accept = (state, { payload }) => {
      state.status = 'ready';
      if (payload) { state.accessToken = payload.accessToken; state.user = payload.user; state.permissions = payload.permissions; setAccessToken(payload.accessToken); }
    };
    b.addCase(bootstrap.fulfilled, accept)
      .addCase(login.pending, (s) => { s.error = null; })
      .addCase(login.fulfilled, accept)
      .addCase(login.rejected, (s, a) => { s.error = a.payload; })
      .addCase(logout.fulfilled, () => { setAccessToken(null); return { ...initial, status: 'ready' }; });
  },
});

export const { sessionRefreshed, sessionExpired, userUpdated } = slice.actions;
export default slice.reducer;
