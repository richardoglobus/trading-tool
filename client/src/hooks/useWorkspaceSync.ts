import { useEffect, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";

/** Sync non-secret dashboard preferences and demo trade records to the admin account. */
export function useWorkspaceSync(snapshot: Record<string, unknown>, onRestore: (state: Record<string, unknown>) => void) {
  const query = trpc.workspace.load.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const save = trpc.workspace.save.useMutation();
  const [ready, setReady] = useState(false);
  const handled = useRef(false);
  const encodedSnapshot = JSON.stringify(snapshot);

  useEffect(() => {
    if (!query.isSuccess || handled.current) return;
    handled.current = true;
    const remote = query.data.state;
    if (remote) onRestore(remote);
    setReady(true);
  }, [query.data, query.isSuccess, onRestore]);

  useEffect(() => {
    if (!ready) return;
    const timer = window.setTimeout(() => {
      try {
        const state = JSON.parse(encodedSnapshot) as Record<string, unknown>;
        save.mutate({ state });
      } catch {
        // Snapshot values are app-owned JSON data; ignore an unserializable value.
      }
    }, 700);
    return () => window.clearTimeout(timer);
  }, [encodedSnapshot, ready]);

  if (query.isError || save.isError) return "Cloud sync unavailable — check DATABASE_URL and the workspace_state migration.";
  if (!query.isSuccess || !ready || save.isPending) return "Syncing workspace…";
  return "Workspace synced to your account";
}
