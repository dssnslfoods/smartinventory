import type { ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { useFishFlowVersion } from '@/hooks/useFishMasterV2';

// Picks the v1 or v2 screen for a route from app_settings.fish_flow_version.
// A failed read already resolves to v1 inside the hook, so v1 stays the
// fallback; the spinner only covers the first load.

export function FlowSwitch({ v1, v2 }: { v1: ReactNode; v2: ReactNode }) {
  const { data, isLoading } = useFishFlowVersion();
  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 size={22} className="animate-spin" style={{ color: 'var(--text-muted)' }} />
      </div>
    );
  }
  return <>{data === 'v2' ? v2 : v1}</>;
}
