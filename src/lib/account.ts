export type AccountRole = "master" | "boss" | "employee" | "supervisor";
export type ManagedRole = Exclude<AccountRole, "master">;

export type AccountSummary = {
  id: string;
  name: string;
  username: string;
  role: AccountRole;
};

export type ManagedAccount = Omit<AccountSummary, "role"> & { role: ManagedRole; revision: number };

export const roleLabels: Record<AccountRole, string> = {
  master: "Master",
  boss: "Boss",
  employee: "Employee",
  supervisor: "Supervisor",
};

export function normalizeUsername(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const username = value.trim();
  return /^[a-z\d][a-z\d._-]{2,31}$/i.test(username) ? username.toLowerCase() : null;
}

export const maxPasswordLength = 256;
export const minNewPasswordLength = 12;

export function isLoginPassword(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= maxPasswordLength;
}

export function isNewPassword(value: unknown): value is string {
  return isLoginPassword(value) && Array.from(value).length >= minNewPasswordLength && value.trim().length > 0;
}

export function isManagedRole(value: unknown): value is ManagedRole {
  return value === "boss" || value === "employee" || value === "supervisor";
}

export function isAccountId(value: unknown): value is string {
  return typeof value === "string" && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value);
}
