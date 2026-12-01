import { RefreshCw, Wifi, WifiOff } from "lucide-react";
import type { FeedStatus } from "@/lib/derivFeed";

export function StatusBadge({ status }: { status: FeedStatus }) {
  const label = status === "live" ? "LIVE DATA" : status === "connecting" ? "CONNECTING" : status === "error" ? "FEED ISSUE" : "OFFLINE";
  const Icon = status === "live" ? Wifi : status === "connecting" ? RefreshCw : WifiOff;
  return (
    <span className={`status-badge status-${status}`}>
      <Icon size={13} className={status === "connecting" ? "spin" : ""} />
      {label}
    </span>
  );
}
