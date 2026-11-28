// Strictly in-memory operator Bearer token holder (never written to localStorage or sessionStorage).
let activeOperatorToken: string | null = null;
const listeners = new Set<(token: string | null) => void>();

export function getOperatorToken(): string | null {
  return activeOperatorToken;
}

export function setOperatorToken(token: string | null): void {
  activeOperatorToken = token;
  for (const listener of listeners) {
    listener(token);
  }
}

export function subscribeOperatorToken(listener: (token: string | null) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getOperatorAuthHeaders(): Record<string, string> {
  return activeOperatorToken ? { Authorization: `Bearer ${activeOperatorToken}` } : {};
}
