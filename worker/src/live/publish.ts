// Publish the latest tick to the live WebSocket hub.

import type { Env } from "../env.js";
import type { Snapshot } from "../market/snapshot.js";
import type { LiveSnapshot } from "../live/hub.js";
import { liveSnapshotFromSnapshot } from "../live/hub.js";

/** Broadcast the latest snapshot to every live WebSocket client. */
export async function publishLive(env: Env, tick: { snapshot?: Snapshot }): Promise<void> {
  if (!env.LIVE_HUB) {
    return;
  }
  const snapshot = tick.snapshot;
  if (!snapshot || typeof snapshot.captured_at !== "string") {
    return;
  }

  const id = env.LIVE_HUB.idFromName("goldbot");
  const stub = env.LIVE_HUB.get(id);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (stub as any).broadcast(liveSnapshotFromSnapshot(snapshot));
}
