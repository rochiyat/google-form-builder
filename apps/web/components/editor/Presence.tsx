"use client";

import { useShallow } from "zustand/react/shallow";
import { usePeers, type Peer } from "@/lib/collab";

function Avatar({ peer, size = 32 }: { peer: Peer; size?: number }) {
  return (
    <span
      className="flex shrink-0 items-center justify-center overflow-hidden rounded-full border-2 bg-white text-xs font-medium uppercase text-white"
      style={{ width: size, height: size, borderColor: peer.color, background: peer.color }}
      title={`${peer.name} (${peer.email})`}
    >
      {peer.avatarUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={peer.avatarUrl} alt="" className="h-full w-full object-cover" referrerPolicy="no-referrer" />
      ) : (
        peer.name[0]
      )}
    </span>
  );
}

/** Avatar kolaborator yang sedang membuka editor ini (di header). */
export function Peers() {
  const peers = usePeers((s) => s.peers);
  if (!peers.length) return null;
  const shown = peers.slice(0, 3);
  return (
    <div className="mr-1 flex items-center -space-x-2" role="group" aria-label={`${peers.length} kolaborator sedang membuka formulir ini`}>
      {shown.map((p) => (
        <Avatar key={p.clientId} peer={p} />
      ))}
      {peers.length > shown.length && (
        <span
          className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-white bg-[var(--line)] text-xs"
          title={peers.slice(3).map((p) => p.name).join(", ")}
        >
          +{peers.length - shown.length}
        </span>
      )}
    </div>
  );
}

/** Kolaborator yang sedang menyunting kartu id. */
export function usePeersOn(id: string): Peer[] {
  return usePeers(useShallow((s) => s.peers.filter((p) => p.activeId === id)));
}

/**
 * Penanda di kartu yang sedang disunting orang lain: garis tepi berwarna dan label nama,
 * agar dua orang tidak mengetik di field yang sama (field yang sama = penulis terakhir menang).
 */
export function PeerMarker({ id, labelTop = "-top-2.5" }: { id: string; labelTop?: string }) {
  const peers = usePeersOn(id);
  if (!peers.length) return null;
  const color = peers[0].color;
  return (
    <>
      <span aria-hidden className="pointer-events-none absolute inset-0 z-10 rounded-[inherit] border-2" style={{ borderColor: color }} />
      <span
        className={`absolute right-2 z-10 max-w-[60%] truncate ${labelTop} rounded px-1.5 py-0.5 text-xs font-medium text-white`}
        style={{ background: color }}
      >
        {peers.map((p) => p.name).join(", ")}
      </span>
    </>
  );
}
