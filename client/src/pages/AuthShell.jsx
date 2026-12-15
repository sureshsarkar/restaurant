import { UtensilsCrossed } from 'lucide-react';
import { Card } from '@/components/ui/card';

export default function AuthShell({ title, subtitle, children }) {
  return (
    <div className="grid min-h-screen place-items-center bg-gradient-to-br from-brand-50 via-white to-orange-100 p-4 dark:from-charcoal-950 dark:via-charcoal-900 dark:to-charcoal-950">
      <div className="w-full max-w-md">
        <div className="mb-6 flex flex-col items-center gap-2 text-center">
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-brand-500 text-white shadow-lg"><UtensilsCrossed /></span>
          <h1 className="font-display text-2xl font-bold">{title}</h1>
          {subtitle && <p className="text-sm text-neutral-500">{subtitle}</p>}
        </div>
        <Card className="p-6">{children}</Card>
      </div>
    </div>
  );
}
