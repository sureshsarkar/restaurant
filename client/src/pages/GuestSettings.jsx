import { useState } from 'react';
import { toast } from 'sonner';
import { Save } from 'lucide-react';
import { settingsApi } from '@/services/api';
import { errorMessage } from '@/utils/errors';
import { money } from '@/utils/customerFormat';
import { paiseToRupees, rupeesToPaise } from '@/utils/money';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/input';

const DEFAULTS = { enabled: true, pointsPer100: 10, pointValue: 10, minRedeem: 100, birthdayBonus: 100, tiers: [{ name: 'silver', minSpent: 500000, discountPercent: 0 }, { name: 'gold', minSpent: 2000000, discountPercent: 3 }, { name: 'platinum', minSpent: 5000000, discountPercent: 5 }] };

/** Loyalty programme and reservation rules. Everything the server uses is configured here; nothing is hardcoded. */
export default function GuestSettings({ settings, onSaved }) {
  const l = { ...DEFAULTS, ...(settings.loyalty || {}) };
  const r = { durationMin: 90, graceMin: 15, holdWindowMin: 30, ...(settings.reservations || {}) };
  const [loy, setLoy] = useState({ enabled: l.enabled, pointsPer100: String(l.pointsPer100), pointValue: String(l.pointValue), minRedeem: String(l.minRedeem), birthdayBonus: String(l.birthdayBonus) });
  const [tiers, setTiers] = useState(() => ['silver', 'gold', 'platinum'].map((name) => { const t = l.tiers.find((x) => x.name === name) || DEFAULTS.tiers.find((x) => x.name === name); return { name, minSpent: paiseToRupees(t.minSpent), discountPercent: String(t.discountPercent) }; }));
  const [res, setRes] = useState({ durationMin: String(r.durationMin), graceMin: String(r.graceMin), holdWindowMin: String(r.holdWindowMin) });
  const [busy, setBusy] = useState(false);
  const num = (v) => Number(v) || 0;
  const save = async () => {
    setBusy(true);
    try {
      const updated = await settingsApi.update({
        loyalty: { enabled: loy.enabled, pointsPer100: num(loy.pointsPer100), pointValue: Math.round(num(loy.pointValue)), minRedeem: Math.round(num(loy.minRedeem)), birthdayBonus: Math.round(num(loy.birthdayBonus)), tiers: tiers.map((t) => ({ name: t.name, minSpent: rupeesToPaise(t.minSpent), discountPercent: num(t.discountPercent) })) },
        reservations: { durationMin: Math.round(num(res.durationMin)), graceMin: Math.round(num(res.graceMin)), holdWindowMin: Math.round(num(res.holdWindowMin)) },
      });
      toast.success('Settings saved'); onSaved(updated);
    } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  const worth = num(loy.pointValue);
  return (
    <div className="space-y-5">
      <Card>
        <CardHeader><CardTitle>Loyalty programme</CardTitle><p className="text-sm text-neutral-500">Customers who give a phone number earn points on what they pay. Points are redeemed by staff at the counter.</p></CardHeader>
        <CardContent className="space-y-4">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={loy.enabled} onChange={(e) => setLoy({ ...loy, enabled: e.target.checked })} /><b>Loyalty programme is on</b></label>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Points per ₹100 paid" htmlFor="lo-earn"><Input id="lo-earn" type="number" min="0" step="0.5" value={loy.pointsPer100} onChange={(e) => setLoy({ ...loy, pointsPer100: e.target.value })} /></Field>
            <Field label="Value of 1 point (paise)" htmlFor="lo-val" hint={`1 point = ${money(worth)}`}><Input id="lo-val" type="number" min="1" step="1" value={loy.pointValue} onChange={(e) => setLoy({ ...loy, pointValue: e.target.value })} /></Field>
            <Field label="Minimum to redeem (points)" htmlFor="lo-min"><Input id="lo-min" type="number" min="1" value={loy.minRedeem} onChange={(e) => setLoy({ ...loy, minRedeem: e.target.value })} /></Field>
            <Field label="Birthday bonus (points)" htmlFor="lo-bday"><Input id="lo-bday" type="number" min="0" value={loy.birthdayBonus} onChange={(e) => setLoy({ ...loy, birthdayBonus: e.target.value })} /></Field>
          </div>
          <p className="text-xs text-neutral-500">Earning {loy.pointsPer100 || 0} points per ₹100 gives back about {(((num(loy.pointsPer100) * worth) / 10000) * 100).toFixed(1)}% as points.</p>
          <div>
            <p className="mb-2 text-sm font-medium">Membership tiers</p>
            <div className="space-y-2">{tiers.map((t, i) => (
              <div key={t.name} className="grid grid-cols-[90px_1fr_1fr] items-end gap-2">
                <span className="pb-2 text-sm font-medium capitalize">{t.name}</span>
                <Field label={i === 0 ? 'Total spend needed (₹)' : undefined}><Input aria-label={`${t.name} spend`} inputMode="decimal" value={t.minSpent} onChange={(e) => setTiers(tiers.map((x, j) => (j === i ? { ...x, minSpent: e.target.value } : x)))} /></Field>
                <Field label={i === 0 ? 'Automatic discount (%)' : undefined}><Input aria-label={`${t.name} discount`} inputMode="decimal" value={t.discountPercent} onChange={(e) => setTiers(tiers.map((x, j) => (j === i ? { ...x, discountPercent: e.target.value } : x)))} /></Field>
              </div>))}</div>
            <p className="mt-2 text-xs text-neutral-500">A member’s tier discount (or their own discount, whichever is higher) is applied at the POS when their phone number is entered. It is not combined with a coupon, a manual discount or redeemed points.</p>
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Reservations</CardTitle><p className="text-sm text-neutral-500">How long a booking holds a table and when a no-show is released.</p></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-3">
          <Field label="Default dining time (minutes)" htmlFor="rs-dur" hint="30 – 360"><Input id="rs-dur" type="number" min="30" max="360" step="15" value={res.durationMin} onChange={(e) => setRes({ ...res, durationMin: e.target.value })} /></Field>
          <Field label="Hold a late guest for (minutes)" htmlFor="rs-grace" hint="Then the booking becomes a no-show"><Input id="rs-grace" type="number" min="0" max="120" value={res.graceMin} onChange={(e) => setRes({ ...res, graceMin: e.target.value })} /></Field>
          <Field label="Show as reserved on the floor (minutes before)" htmlFor="rs-hold"><Input id="rs-hold" type="number" min="0" max="240" value={res.holdWindowMin} onChange={(e) => setRes({ ...res, holdWindowMin: e.target.value })} /></Field>
        </CardContent>
      </Card>
      <Button onClick={save} loading={busy}><Save className="h-4 w-4" /> Save loyalty & reservations</Button>
    </div>
  );
}
