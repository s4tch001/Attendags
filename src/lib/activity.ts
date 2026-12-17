export type ActivityEntry = {
  id: number;
  actorName: string;
  actorUsername: string;
  actorRole: "boss" | "employee" | "supervisor";
  action: string;
  details: string;
  createdAt: number;
};

export type ActivityPage = { entries: ActivityEntry[]; next: string | null; latestId?: number };
export type ActivityDelta = { entries: ActivityEntry[]; after: number; hasMore: boolean };
