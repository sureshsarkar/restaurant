import { cn } from '@/lib/utils';

export const Card = ({ className, ...p }) => (
  <div className={cn('rounded-xl border border-neutral-200 bg-white shadow-sm dark:border-neutral-800 dark:bg-charcoal-900', className)} {...p} />
);
export const CardHeader = ({ className, ...p }) => <div className={cn('p-5 pb-2', className)} {...p} />;
export const CardTitle = ({ className, ...p }) => <h3 className={cn('font-semibold leading-tight', className)} {...p} />;
export const CardContent = ({ className, ...p }) => <div className={cn('p-5 pt-3', className)} {...p} />;

export function Badge({ className, tone = 'neutral', ...p }) {
  const tones = {
    neutral: 'bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300',
    brand: 'bg-brand-100 text-brand-700 dark:bg-brand-700/20 dark:text-brand-400',
    green: 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400',
    red: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400',
  };
  return <span className={cn('inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium', tones[tone], className)} {...p} />;
}

export const Skeleton = ({ className }) => <div className={cn('animate-pulse rounded-md bg-neutral-200 dark:bg-neutral-800', className)} />;

export function EmptyState({ icon: Icon, title, description, action }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-14 text-center">
      {Icon && <Icon className="h-10 w-10 text-neutral-400" aria-hidden />}
      <p className="font-medium">{title}</p>
      {description && <p className="max-w-sm text-sm text-neutral-500">{description}</p>}
      {action}
    </div>
  );
}

export function ErrorState({ message = 'Something went wrong.', onRetry }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-3 py-12 text-center">
      <p className="text-sm text-red-600">{message}</p>
      {onRetry && <button onClick={onRetry} className="text-sm font-medium text-brand-600 underline">Try again</button>}
    </div>
  );
}
