"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { createAccountStorage, type AccountStorage } from "@/lib/storage";

const StorageContext = createContext<AccountStorage | null>(null);
const UserContext = createContext("");

export function AccountStorageProvider({
  userId,
  children,
}: {
  userId: string;
  children: ReactNode;
}) {
  const storage = useMemo(() => createAccountStorage(userId), [userId]);
  return (
    <UserContext.Provider value={userId}>
      <StorageContext.Provider value={storage}>
        {children}
      </StorageContext.Provider>
    </UserContext.Provider>
  );
}

export function useAccountStorage() {
  const storage = useContext(StorageContext);
  if (!storage) throw new Error("Для открытия поездок нужно войти в аккаунт.");
  return storage;
}

/** Whose storage is open: known without a live session, e.g. offline. */
export const useStorageUserId = (): string => useContext(UserContext);
