"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { WifiOff } from "lucide-react";
import {
  accessBeforeCheck,
  checkAppUser,
  knownDevice,
  type WorkspaceAccess,
} from "@/lib/app-access";
import { CloudAccount, useCloudAccount } from "./cloud-account";
import { AccountStorageProvider } from "./account-storage";
import { useOpenedInvite } from "./use-pending-invite";
import { BROKEN_INVITE } from "@/lib/pending-invite";
import { SetNewPassword } from "./set-new-password";

const VERIFY_FAILED =
  "Не удалось подтвердить вход. Проверьте интернет и повторите проверку или войдите ещё раз.";

export function AppAccess({ children }: { children: ReactNode }) {
  const account = useCloudAccount();
  const token = account.session?.access_token;
  const sessionUser = account.session?.user.id;
  const opened = useOpenedInvite();
  const invite = opened === BROKEN_INVITE ? null : opened;
  const [access, setAccess] = useState<WorkspaceAccess | null>(null);
  const [failure, setFailure] = useState("");
  const [retry, setRetry] = useState(0);
  // Supabase rotates the access token about hourly; reading it through a ref
  // keeps a refresh from re-verifying and remounting the open workspace.
  const tokenRef = useRef(token);
  useEffect(() => {
    tokenRef.current = token;
  }, [token]);

  useEffect(() => {
    let active = true;
    setFailure("");
    const currentToken = tokenRef.current;
    // Local data first: a weak network must not hide the plan.
    setAccess((current) =>
      accessBeforeCheck(
        account.loading,
        currentToken ? (sessionUser ?? null) : null,
        current,
        location,
      ),
    );
    if (account.loading || !sessionUser || !currentToken) return;
    void checkAppUser(currentToken, sessionUser).then(
      (mode) => {
        if (active) setAccess({ userId: sessionUser, mode });
      },
      (reason: unknown) => {
        if (!active) return;
        setAccess(null);
        setFailure(reason instanceof Error ? reason.message : VERIFY_FAILED);
      },
    );
    return () => {
      active = false;
    };
  }, [account.loading, account.signOuts, sessionUser, retry]);

  const offline = access?.mode === "offline";
  useEffect(() => {
    if (!offline) return;
    const recheck = () => setRetry((value) => value + 1);
    window.addEventListener("online", recheck);
    return () => window.removeEventListener("online", recheck);
  }, [offline]);

  // A reset link signs the person in: ask for the new password first.
  if (!account.loading && account.recovery && account.session)
    return (
      <main className="app-access">
        <div className="app-access-card">
          <span className="app-access-brand">вместе</span>
          <SetNewPassword onDone={account.finishRecovery} />
        </div>
      </main>
    );

  if (access)
    return (
      <AccountStorageProvider key={access.userId} userId={access.userId}>
        {offline ? (
          <p className="app-access-offline" role="status">
            <WifiOff size={14} aria-hidden="true" /> Нет связи — данные с этого
            устройства
          </p>
        ) : null}
        {children}
      </AccountStorageProvider>
    );

  const checking = account.loading || Boolean(sessionUser && !failure);
  return (
    <main className="app-access">
      <div className="app-access-card">
        <span className="app-access-brand">вместе</span>
        <h1>
          {invite
            ? "Вас пригласили в поездку"
            : "Ваши поездки начинаются здесь"}
        </h1>
        <p>
          {invite
            ? "Создайте аккаунт или войдите в свой — и сможете открыть общий план с друзьями."
            : "Войдите или создайте аккаунт, чтобы добавлять билеты, бронирования и документы в план поездки."}
        </p>
        {checking ? (
          <p role="status">Проверяем вход…</p>
        ) : (
          <>
            <CloudAccount
              key={invite ? "invited" : "own"}
              account={account}
              disabled={false}
              purpose="app"
              invite={invite ?? undefined}
              startWith={invite && !knownDevice() ? "signup" : "signin"}
            />
            {failure ? (
              <div role="alert">
                <p>{failure}</p>
                <button
                  className="button secondary"
                  onClick={() => setRetry((value) => value + 1)}
                >
                  Повторить проверку
                </button>
              </div>
            ) : null}
          </>
        )}
        <p className="app-access-privacy">
          <Link href="/privacy/">Конфиденциальность</Link>
        </p>
      </div>
    </main>
  );
}
