"use client";

import { Bell, ClipboardList, KeyRound, LogOut, Menu, MessageCircle, Moon, Sun, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { MouseEvent, ReactNode, RefObject } from "react";
import { roleLabels, type AccountSummary } from "../lib/account";
import type { ChatSummary } from "../lib/chat";
import { ActivityDialog } from "./activity-dialog";
import { PushSettings, removeDevicePush } from "./push-settings";
import { PushGuide } from "./push-guide";
import { ChangePasswordDialog } from "./change-password-dialog";
import { NotificationList, useLiveNotifications } from "./live-notifications";
import { notificationSessionChanged } from "./use-notification-stream";
import { getServerTheme, getTheme, subscribeToTheme, toggleTheme, setThemeAccount } from "./theme";

function ChatLink({ accountId }: { accountId: string }) {
  const pathname = usePathname();
  const { data } = useQuery({
    queryKey: ["chat", accountId, "summary"],
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/chat?summary=1", { signal, cache: "no-store" });
      if (!response.ok) throw new Error("Unable to load chat summary.");
      return await response.json() as ChatSummary;
    },
  });
  const unreadCount = data?.unreadCount ?? 0;

  return (
    <Link href="/workspace/chat" prefetch={false} className="icon-button notification-trigger chat-trigger"
      data-unread={unreadCount > 0 || undefined}
      aria-label={unreadCount ? `Messages, ${unreadCount} unread` : "Messages"}
      aria-current={pathname === "/workspace/chat" ? "page" : undefined}>
      <MessageCircle aria-hidden="true" size={20} />
      {unreadCount > 0 && <span className="notification-badge chat-unread-badge" aria-hidden="true">{unreadCount > 99 ? "99+" : unreadCount}</span>}
    </Link>
  );
}

function Drawer({
  children,
  dialogRef,
  side,
  title,
}: {
  children: ReactNode;
  dialogRef: RefObject<HTMLDialogElement | null>;
  side: "left" | "right";
  title: string;
}) {
  const id = `${side}-drawer`;

  function closeOnBackdrop(event: MouseEvent<HTMLDialogElement>) {
    if (event.target === event.currentTarget) event.currentTarget.close();
  }

  return (
    <dialog
      ref={dialogRef}
      id={id}
      aria-labelledby={`${id}-title`}
      className={`drawer drawer-${side}`}
      onClick={closeOnBackdrop}
    >
      <div className="drawer-panel">
        <div className="drawer-header">
          <h2 id={`${id}-title`} className="text-xl font-semibold tracking-tight">{title}</h2>
          <button
            type="button"
            className="icon-button"
            onClick={() => dialogRef.current?.close()}
            aria-label={`Close ${title.toLowerCase()}`}
          >
            <X aria-hidden="true" size={20} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

export function WorkspaceShell({ account, canRenew = false, children }: {
  account?: AccountSummary;
  canRenew?: boolean;
  children: ReactNode;
}) {
  const accountDrawer = useRef<HTMLDialogElement>(null);
  const notificationsDrawer = useRef<HTMLDialogElement>(null);
  const passwordDialog = useRef<HTMLDialogElement>(null);
  const pushGuide = useRef<HTMLDialogElement>(null);
  const [passwordNotice, setPasswordNotice] = useState("");
  const [logoutNotice, setLogoutNotice] = useState("");
  const [activityOpen, setActivityOpen] = useState(false);
  const notifications = useLiveNotifications();
  const theme = useSyncExternalStore(subscribeToTheme, getTheme, getServerTheme);
  const initials = account?.name.split(/\s+/u).slice(0, 2).map((part) => Array.from(part)[0]).join("").toUpperCase();

  useEffect(() => { setThemeAccount(account?.id); }, [account?.id]);

  useEffect(() => {
    if (canRenew) void fetch("/api/auth/session", { method: "POST" }).catch(() => {});
  }, [canRenew]);

  return (
    <>
      <a className="skip-link" href="#main-content">Skip to main content</a>
      <header className="app-header">
        <div className="app-header-inner">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            {account && (
              <button
                type="button"
                className="icon-button"
                aria-label="Open account menu"
                aria-haspopup="dialog"
                aria-controls="left-drawer"
                onClick={() => accountDrawer.current?.showModal()}
              >
                <Menu aria-hidden="true" size={20} />
              </button>
            )}
            <Link className="app-brand" href="/" prefetch={false}>
              <span className="brand-mark" aria-hidden="true">
                {/* eslint-disable-next-line @next/next/no-img-element -- Already optimized, and native markup needs no inline styles. */}
                <img src="/attendags-mark.webp" alt="" width={30} height={30} />
              </span>
              <span className="truncate">Attendags</span>
            </Link>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {account && (account.role === "boss" || account.role === "employee") && <ChatLink accountId={account.id} />}
            <button
              type="button"
              className="icon-button"
              aria-label="Dark mode"
              aria-pressed={theme === "dark"}
              onClick={toggleTheme}
            >
              {theme === "dark" ? <Sun aria-hidden="true" size={19} /> : <Moon aria-hidden="true" size={19} />}
            </button>
            {notifications && (
              <button
                type="button"
                className="icon-button notification-trigger"
                aria-label="Open notifications"
                aria-haspopup="dialog"
                aria-controls="right-drawer"
                onClick={() => {
                  notificationsDrawer.current?.showModal();
                  void notifications.loadHistory();
                }}
              >
                <Bell aria-hidden="true" size={20} />
                {notifications.hasUnread && <span className="notification-badge"><span className="sr-only">Unread notifications</span></span>}
              </button>
            )}
          </div>
        </div>
      </header>

      {children}
      {account && (
        <>
          <Drawer dialogRef={accountDrawer} side="left" title="Account">
            <div className="drawer-body">
              <div className="flex items-center gap-4">
                <div className="account-avatar" aria-hidden="true">{initials}</div>
                <div className="min-w-0 wrap-anywhere">
                  <p className="text-lg font-semibold tracking-tight">{account.name}</p>
                  <p className="text-sm text-(--ink-muted)">@{account.username}</p>
                  <p className="text-sm font-medium text-(--accent)">{roleLabels[account.role]}</p>
                </div>
              </div>
            </div>
            <div className="drawer-footer">
              {account.role !== "master" && <PushSettings accountId={account.id} onGuide={() => pushGuide.current?.showModal()} />}
              <button type="button" className="mb-2 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-(--accent) underline underline-offset-2"
                aria-haspopup="dialog" aria-controls="activity-dialog" onClick={() => setActivityOpen(true)}>
                <ClipboardList aria-hidden="true" size={17} />
                Check logs
              </button>
              <div className="mb-4">
                <button type="button" className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-(--accent) underline underline-offset-2"
                  aria-haspopup="dialog" aria-controls="change-password-dialog" onClick={() => {
                    setPasswordNotice("");
                    passwordDialog.current?.showModal();
                  }}>
                  <KeyRound aria-hidden="true" size={17} />
                  Change password
                </button>
                <p role="status" className="text-sm text-(--accent)">{passwordNotice}</p>
              </div>
              <form method="post" action="/api/auth/logout" onSubmit={async event => {
                if (account.role === "master") return;
                event.preventDefault();
                const form = event.currentTarget;
                setLogoutNotice("");
                try { await removeDevicePush(); } catch { setLogoutNotice("Unable to remove device notifications. Please try logging out again."); return; }
                form.submit();
              }}>
                <button type="submit" className="outline-button w-full">
                  <LogOut aria-hidden="true" size={17} />
                  Log out
                </button>
                <p role="status" className="text-sm text-(--accent)">{logoutNotice}</p>
              </form>
            </div>
          </Drawer>
          {activityOpen && <ActivityDialog onClose={() => setActivityOpen(false)} />}
          <PushGuide key={account.id} accountId={account.id} role={account.role} dialogRef={pushGuide} />
          <ChangePasswordDialog dialogRef={passwordDialog} onChanged={() => {
            setPasswordNotice("Password changed.");
            if (notifications) window.dispatchEvent(new Event(notificationSessionChanged));
          }} />
          {notifications && (
            <Drawer dialogRef={notificationsDrawer} side="right" title="Notifications">
              <NotificationList feed={notifications} onNavigate={() => notificationsDrawer.current?.close()} />
            </Drawer>
          )}
        </>
      )}
    </>
  );
}
