"use client";

import { useEffect, useState } from "react";
import { LogOut } from "lucide-react";
import { getMe, logout, type User } from "@/lib/api";
import { Menu } from "@/components/ui/Menu";

export function UserMenu() {
  const [user, setUser] = useState<User | null>(null);
  useEffect(() => void getMe().then(setUser), []);
  if (!user) return <span className="h-8 w-8 shrink-0 rounded-full bg-gray-200" aria-hidden="true" />;

  return (
    <Menu
      className="w-72 p-0"
      trigger={({ toggle }) => (
        <button onClick={toggle} className="rounded-full p-1 hover:bg-black/5" aria-label={`Akun: ${user.email}`}>
          <Avatar user={user} size={32} />
        </button>
      )}
    >
      {() => (
        <div className="flex flex-col items-center px-6 pb-5 pt-6 text-center">
          <Avatar user={user} size={64} />
          <p className="mt-3 font-medium">{user.name || user.email.split("@")[0]}</p>
          <p className="w-full truncate text-[var(--muted)]">{user.email}</p>
          <button
            onClick={logout}
            className="btn mt-5 rounded-full border border-[var(--line)] text-[var(--text)] hover:bg-black/5"
          >
            <LogOut size={16} />
            Keluar
          </button>
        </div>
      )}
    </Menu>
  );
}

function Avatar({ user, size }: { user: User; size: number }) {
  const initial = (user.name || user.email)[0]?.toUpperCase();
  return (
    <span
      className="flex items-center justify-center overflow-hidden rounded-full bg-[#7248b9] font-medium text-white"
      style={{ width: size, height: size, fontSize: size * 0.45 }}
    >
      {user.avatarUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={user.avatarUrl} alt="" referrerPolicy="no-referrer" className="h-full w-full object-cover" />
      ) : (
        initial
      )}
    </span>
  );
}
