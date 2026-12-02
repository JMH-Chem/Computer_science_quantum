export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function apiErrorText(problem: unknown): string {
  if (problem instanceof ApiError && problem.message.startsWith("[")) {
    try {
      const issues: { msg?: string }[] = JSON.parse(problem.message);
      const messages = [
        ...new Set(issues.map(({ msg }) => msg).filter(Boolean)),
      ];
      if (messages.length) return messages.join(" · ");
    } catch {
      // Preserve the server message for responses without field diagnostics.
    }
  }
  return problem instanceof Error ? problem.message : String(problem);
}

export async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, {
    ...options,
    headers: { "Content-Type": "application/json", ...options?.headers },
  });
  if (!response.ok) {
    let message = `${response.status} ${response.statusText}`;
    try {
      const data = await response.json();
      message =
        typeof data.detail === "string"
          ? data.detail
          : JSON.stringify(data.detail ?? data);
    } catch {
      /* preserve status */
    }
    throw new ApiError(response.status, message);
  }
  return response.json() as Promise<T>;
}
