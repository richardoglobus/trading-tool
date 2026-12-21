import { useEffect, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";

/** Sync workspace preferences and demo records across open devices. */
export function useWorkspaceSync(snapshot: Record<string, unknown>, onRestore: (state: Record<string, unknown>) => void) {
  const query = trpc.workspace.load.useQuery(undefined, {
    retry: 2,
    refetchOnWindowFocus: true,
    refetchInterval: 15000,
  });
  const save = trpc.workspace.save.useMutation();
  const [ready, setReady] = useState(false);
  const [revision, setRevision] = useState(0);
  const initialized = useRef(false);
  const restoring = useRef(false);
  const saving = useRef(false);
  const lastRemote = useRef<string | null>(null);
  const lastSaved = useRef("");
  const restoreRef = useRef(onRestore);
  const saveRef = useRef(save.mutateAsync);
  const encoded = JSON.stringify(snapshot);
  const current = useRef(encoded);
  restoreRef.current = onRestore;
  saveRef.current = save.mutateAsync;
  current.current = encoded;

  useEffect(() => {
    if (!query.isSuccess) return;
    const remote = query.data.state;
    const serialized = remote ? JSON.stringify(remote) : null;
    if (!initialized.current) {
      initialized.current = true;
      lastRemote.current = serialized;
      if (remote) {
        restoring.current = true;
        restoreRef.current(remote);
      }
      setReady(true);
      return;
    }
    if (serialized === lastRemote.current) return;
    lastRemote.current = serialized;
    // Preserve unsaved edits on this device when both devices changed.
    if (remote && !saving.current && current.current === lastSaved.current) {
      restoring.current = true;
      restoreRef.current(remote);
      setRevision((value) => value + 1);
    }
  }, [query.dataUpdatedAt, query.isSuccess, query.data]);

  useEffect(() => {
    if (!ready) return;
    if (restoring.current) {
      restoring.current = false;
      lastSaved.current = encoded;
      return;
    }
    if (encoded === lastSaved.current || saving.current) return;
    const timer = window.setTimeout(async () => {
      if (saving.current) return;
      saving.current = true;
      try {
        await saveRef.current({ state: JSON.parse(encoded) as Record<string, unknown> });
        lastSaved.current = encoded;
        lastRemote.current = encoded;
        setRevision((value) => value + 1);
      } catch {
        // A later refresh or edit will retry the save.
      } finally {
        saving.current = false;
      }
    }, 700);
    return () => window.clearTimeout(timer);
  }, [encoded, ready, revision, query.dataUpdatedAt]);

  if (query.isError || save.isError) return "Cloud sync unavailable — check the workspace database.";
  if (!ready || save.isPending) return "Syncing workspace…";
  return "Workspace synced to your account";
}
