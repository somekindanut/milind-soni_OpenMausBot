import type { RoutineRun } from "../routines.ts";
import type { Message } from "../store.ts";

export function toolResult(output?: string) {
  if (!output || output.length > 16_384 || !output.trimStart().startsWith("{")) return;
  try {
    const envelope = JSON.parse(output);
    const result = "exitCode" in envelope ? envelope.output : envelope;
    if (["sending", "unknown", "send-unknown", "delivery_unknown", "awaiting-result"].includes(result?.status)) return "uncertain";
    if ([result?.status, result?.failure_code].some(code => ["blocked", "missing_input", "missing_data", "permission_denied"].includes(code))) return "blocked";
    if (["pending", "accepted"].includes(result?.status)) return "pending";
    if (envelope.isError || envelope.ok === false || envelope.error || envelope.failure_code || ("exitCode" in envelope && envelope.exitCode !== 0) ||
        result?.ok === false || result?.failure_code || result?.error || result?.verified === false ||
        ["failed", "source_unavailable"].includes(result?.status)) return "failed";
    if (result?.verified === true && ["completed", "no_change"].includes(result.status) &&
        !output.includes("omitted]")) return "verified";
  } catch { return; }
}

export function routineResultCheck(settings: string | undefined, path: (thread: string) => Message[]) {
  const tools = new Map<string, string>();
  for (const entry of settings?.split(",") ?? []) {
    const match = /^routine:([^=]+)=(.+)$/.exec(entry.trim());
    if (match) tools.set(match[1]!, match[2]!);
  }
  if (!tools.size) return;
  return (run: RoutineRun, turnId?: string) => {
    const tool = tools.get(run.routineId);
    if (!tool || run.target !== "bot" || run.manual || run.triggerSource !== "schedule") return;
    try {
      const last = turnId && run.threadId ? path(run.threadId).findLast(row =>
        row.turnId === turnId && row.at >= (run.startedAt ?? run.createdAt) &&
        row.role === "bot" && row.kind === "activity" && row.tool?.itemId)?.tool : undefined;
      if (last?.name !== tool) return "The scheduled work is missing its final verification tool call.";
      const receipt = toolResult(last.output);
      if (last.ok === true && receipt === "verified") return;
      if (receipt === "uncertain" || receipt === "pending") return "The outcome is uncertain. Reconcile the previous attempt before repeating any action.";
      if (receipt === "blocked" || receipt === "failed") return "The verification tool reported a problem with the scheduled work.";
    } catch { return "Could not read the scheduled work's result. Check it before repeating any action."; }
    return "The final tool did not confirm the scheduled work. Check the result before repeating any action.";
  };
}
