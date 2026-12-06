import React from 'react';
import { Wifi, WifiOff, RefreshCw, AlertTriangle, CheckCircle2, XCircle } from 'lucide-react';

export function SyncStatusBadge({ status, outboxCount = 0, version = 0 }) {
  const configs = {
    online: {
      label: 'Online',
      classes: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
      Icon: Wifi,
    },
    synced: {
      label: 'Synced',
      classes: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200',
      Icon: CheckCircle2,
    },
    syncing: {
      label: 'Syncing...',
      classes: 'border-indigo-500/40 bg-indigo-500/15 text-indigo-200',
      Icon: RefreshCw,
      spin: true,
    },
    offline: {
      label: outboxCount > 0 ? `Offline (${outboxCount} queued)` : 'Offline',
      classes: 'border-amber-500/40 bg-amber-500/15 text-amber-200',
      Icon: WifiOff,
    },
    conflict: {
      label: 'Conflict',
      classes: 'border-rose-500/50 bg-rose-500/20 text-rose-200',
      Icon: AlertTriangle,
    },
    error: {
      label: 'Sync error',
      classes: 'border-rose-500/50 bg-rose-500/20 text-rose-200',
      Icon: XCircle,
    },
  };

  const cfg = configs[status] || configs.online;
  const Icon = cfg.Icon;

  return (
    <div
      title={`Server snapshot version: v${version}`}
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${cfg.classes}`}
    >
      <Icon className={`h-3 w-3 ${cfg.spin ? 'animate-spin' : ''}`} />
      <span>{cfg.label}</span>
      {version > 0 && <span className="opacity-70">v{version}</span>}
    </div>
  );
}
