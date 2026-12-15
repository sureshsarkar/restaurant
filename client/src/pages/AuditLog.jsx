import { useCallback, useEffect, useState } from 'react';
import { ScrollText } from 'lucide-react';
import { usersApi } from '@/services/api';
import { errorMessage } from '@/utils/errors';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, ErrorState, Skeleton } from '@/components/ui/card';

export default function AuditLog() {
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(() => {
    setError(null);
    usersApi.auditLogs({ page, limit: 20 }).then(setData).catch((e) => setError(errorMessage(e)));
  }, [page]);
  useEffect(load, [load]);

  return (
    <div className="space-y-5">
      <div><h1 className="text-2xl font-bold">Audit log</h1><p className="text-sm text-neutral-500">Who did what, and when.</p></div>
      <Card className="overflow-hidden">
        {error ? <ErrorState message={error} onRetry={load} /> : !data ? <div className="space-y-3 p-5">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-10" />)}</div>
        : data.data.length === 0 ? <EmptyState icon={ScrollText} title="Nothing logged yet" /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b bg-neutral-50 text-xs uppercase text-neutral-500 dark:border-neutral-800 dark:bg-neutral-900"><tr><th className="px-4 py-3">When</th><th className="px-4 py-3">Who</th><th className="px-4 py-3">Action</th><th className="px-4 py-3">IP</th></tr></thead>
              <tbody>{data.data.map((l) => (
                <tr key={l._id} className="border-b last:border-0 dark:border-neutral-800">
                  <td className="whitespace-nowrap px-4 py-2.5 text-neutral-500">{new Date(l.createdAt).toLocaleString()}</td>
                  <td className="px-4 py-2.5">{l.actor?.name || '-'} <span className="text-xs text-neutral-500">{l.actorRole}</span></td>
                  <td className="px-4 py-2.5"><Badge>{l.action}</Badge></td>
                  <td className="px-4 py-2.5 text-neutral-500">{l.ip}</td>
                </tr>))}</tbody>
            </table>
          </div>
        )}
      </Card>
      {data?.meta?.pages > 1 && (
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
          <Button variant="outline" size="sm" disabled={page >= data.meta.pages} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      )}
    </div>
  );
}
