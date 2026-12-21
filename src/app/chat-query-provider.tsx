"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { chatReset, chatUpdated } from "../lib/realtime";
import { notificationSessionChanged } from "./use-notification-stream";

export function ChatQueryProvider({ accountId, children }: { accountId: string; children: ReactNode }) {
  const [client] = useState(() => new QueryClient({
    defaultOptions: {
      queries: { staleTime: 30_000, gcTime: 5 * 60_000, retry: false, refetchOnWindowFocus: false },
    },
  }));

  useEffect(() => {
    const prefix = ["chat", accountId] as const;
    const summaryKey = [...prefix, "summary"] as const;
    const conversationKey = [...prefix, "conversation"] as const;

    function update() {
      void client.invalidateQueries({ queryKey: summaryKey, exact: true });
      void client.invalidateQueries({
        queryKey: conversationKey,
        predicate: ({ queryKey }) => queryKey[6] === "search" ||
          ((queryKey[6] === "history" || queryKey[6] === "media") && queryKey[7] === null) ||
          (queryKey[6] === "media" && typeof queryKey[7] === "number" && queryKey[7] < 0),
        refetchType: "none",
      });
    }

    function reset() {
      client.removeQueries({ queryKey: conversationKey });
      void client.invalidateQueries({ queryKey: summaryKey, exact: true });
    }

    function sessionChanged() {
      client.removeQueries({ queryKey: conversationKey });
      void client.resetQueries({ queryKey: summaryKey, exact: true });
    }

    window.addEventListener(chatUpdated, update);
    window.addEventListener(chatReset, reset);
    window.addEventListener(notificationSessionChanged, sessionChanged);
    return () => {
      window.removeEventListener(chatUpdated, update);
      window.removeEventListener(chatReset, reset);
      window.removeEventListener(notificationSessionChanged, sessionChanged);
      client.clear();
    };
  }, [accountId, client]);

  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
