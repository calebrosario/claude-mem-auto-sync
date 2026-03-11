import type { Hooks, PluginInput } from "@opencode-ai/plugin"
import { basename } from "path"

// ============================================================================
// Configuration
// ============================================================================

const WORKER_PORT = process.env.CLAUDE_MEM_WORKER_PORT || "37777"
const WORKER_HOST = process.env.CLAUDE_MEM_WORKER_HOST || "127.0.0.1"
const DEBUG = process.env.CLAUDE_MEM_AUTO_SYNC_DEBUG === "true"

// ============================================================================
// Types
// ============================================================================

interface PendingObservation {
  tool: string
  args: unknown
  output: string
  timestamp: string
}

interface CompactionCheckpoint {
  type: "compaction_checkpoint"
  timestamp: string
  tools_used: string
  observation_count: number
  project: string
  session_duration_ms?: number
}

interface SessionSummary {
  contentSessionId: string
  project: string
  reason: "compaction" | "ended" | "deleted" | "first_command"
  pending_observations: number
  session_start?: string
  session_end: string
}

interface FirstCommandSync {
  type: "first_command_sync"
  timestamp: string
  command: string
  arguments: string
  project: string
  context_snippet: string
}

// ============================================================================
// State Management
// ============================================================================

// Track pending observations per session for checkpointing
const pendingObservations = new Map<string, PendingObservation[]>()

// Track session start times for duration calculation
const sessionStartTimes = new Map<string, number>()

// Track first command per session (for auto-sync)
const firstCommandSent = new Set<string>()

// ============================================================================
// Logging
// ============================================================================

function log(message: string, ...args: unknown[]) {
  if (DEBUG) {
    console.log(`[claude-mem-auto-sync] ${message}`, ...args)
  }
}

function logError(message: string, error: unknown) {
  console.error(`[claude-mem-auto-sync] ERROR: ${message}`, error)
}

// ============================================================================
// API Helpers
// ============================================================================

async function fetchMemoryContext(project: string): Promise<string> {
  try {
    const response = await fetch(
      `http://${WORKER_HOST}:${WORKER_PORT}/api/context/inject?projects=${encodeURIComponent(project)}`,
      { signal: AbortSignal.timeout(5000) }
    )
    
    if (!response.ok) {
      log(`Failed to fetch memory context: ${response.status}`)
      return ""
    }
    
    const text = await response.text()
    return text.trim()
  } catch (error) {
    log(`Could not fetch memory context:`, error)
    return ""
  }
}

async function sendObservation(
  sessionID: string,
  tool: string,
  args: unknown,
  output: string,
  cwd: string
): Promise<boolean> {
  try {
    const response = await fetch(
      `http://${WORKER_HOST}:${WORKER_PORT}/api/sessions/observations`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contentSessionId: sessionID,
          tool_name: tool,
          tool_input: args,
          tool_response: { output },
          cwd
        }),
        signal: AbortSignal.timeout(30000)
      }
    )
    
    return response.ok
  } catch (error) {
    logError(`Failed to send observation`, error)
    return false
  }
}

async function saveFirstCommandSync(
  sessionID: string,
  command: string,
  args: string,
  project: string,
  cwd: string
): Promise<boolean> {
  const pending = pendingObservations.get(sessionID) || []
  const startTime = sessionStartTimes.get(sessionID)
  
  // Get a snippet of recent context
  const contextSnippet = pending
    .slice(-5)
    .map(p => `${p.tool}: ${p.output.slice(0, 100)}...`)
    .join("\n")
  
  const sync: FirstCommandSync = {
    type: "first_command_sync",
    timestamp: new Date().toISOString(),
    command,
    arguments: args,
    project,
    context_snippet: contextSnippet || "(no prior context)"
  }
  
  try {
    const response = await fetch(
      `http://${WORKER_HOST}:${WORKER_PORT}/api/sessions/observations`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contentSessionId: sessionID,
          tool_name: "first_command_sync",
          tool_input: sync,
          tool_response: {
            synced: true,
            pending_count: pending.length,
            session_duration_ms: startTime ? Date.now() - startTime : undefined
          },
          cwd
        }),
        signal: AbortSignal.timeout(30000)
      }
    )
    
    if (response.ok) {
      firstCommandSent.add(sessionID)
      log(`✅ First command sync saved: /${command} (${pending.length} pending observations)`)
      return true
    } else {
      logError(`Failed to save first command sync: ${response.status}`, response)
      return false
    }
  } catch (error) {
    logError(`Failed to save first command sync`, error)
    return false
  }
}

async function saveCompactionCheckpoint(
  sessionID: string,
  project: string,
  cwd: string
): Promise<boolean> {
  const pending = pendingObservations.get(sessionID) || []
  
  if (pending.length === 0) {
    log(`No pending observations for checkpoint`)
    return true
  }
  
  // Calculate session duration
  const startTime = sessionStartTimes.get(sessionID)
  const duration = startTime ? Date.now() - startTime : undefined
  
  // Summarize unique tools used
  const uniqueTools = [...new Set(pending.map(p => p.tool))]
  const toolSummary = uniqueTools.map(t => `- ${t}`).join("\n")
  
  const checkpoint: CompactionCheckpoint = {
    type: "compaction_checkpoint",
    timestamp: new Date().toISOString(),
    tools_used: toolSummary,
    observation_count: pending.length,
    project,
    session_duration_ms: duration
  }
  
  try {
    const response = await fetch(
      `http://${WORKER_HOST}:${WORKER_PORT}/api/sessions/observations`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contentSessionId: sessionID,
          tool_name: "compaction_checkpoint",
          tool_input: checkpoint,
          tool_response: {
            saved: true,
            pending_count: pending.length,
            tools_used: uniqueTools
          },
          cwd
        }),
        signal: AbortSignal.timeout(30000)
      }
    )
    
    if (response.ok) {
      // Clear pending after successful save
      pendingObservations.delete(sessionID)
      log(`✅ Saved compaction checkpoint: ${pending.length} observations, ${uniqueTools.length} unique tools`)
      return true
    } else {
      logError(`Failed to save checkpoint: ${response.status}`, response)
      return false
    }
  } catch (error) {
    logError(`Failed to save compaction checkpoint`, error)
    return false
  }
}

async function saveSessionSummary(
  sessionID: string,
  project: string,
  reason: "compaction" | "ended" | "deleted"
): Promise<boolean> {
  const pending = pendingObservations.get(sessionID) || []
  const startTime = sessionStartTimes.get(sessionID)
  
  const summary: SessionSummary = {
    contentSessionId: sessionID,
    project,
    reason,
    pending_observations: pending.length,
    session_start: startTime ? new Date(startTime).toISOString() : undefined,
    session_end: new Date().toISOString()
  }
  
  try {
    const response = await fetch(
      `http://${WORKER_HOST}:${WORKER_PORT}/api/sessions/summarize`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(summary),
        signal: AbortSignal.timeout(30000)
      }
    )
    
    if (response.ok) {
      // Cleanup
      pendingObservations.delete(sessionID)
      sessionStartTimes.delete(sessionID)
      firstCommandSent.delete(sessionID)
      log(`✅ Session ${reason}: ${sessionID} (${pending.length} pending observations)`)
      return true
    } else {
      logError(`Failed to save session summary: ${response.status}`, response)
      return false
    }
  } catch (error) {
    logError(`Failed to save session summary`, error)
    return false
  }
}

// ============================================================================
// Plugin Factory
// ============================================================================

export async function createPlugin(context: PluginInput): Promise<Hooks> {
  const project = basename(context.directory)
  const directory = context.directory
  
  log(`Plugin initialized for project: ${project}`)
  
  return {
    // ========================================================================
    // Memory Context Injection (Session Start)
    // Fires on first message to inject relevant memories
    // ========================================================================
    "experimental.chat.system.transform": async (_input, output) => {
      const memoryContext = await fetchMemoryContext(project)
      
      if (memoryContext) {
        output.system.push(`
<memory-context>
${memoryContext}

Use claude-mem MCP tools to search past work:
- search(query="...") → Find relevant observations
- timeline(anchor=ID) → Get context around results
- get_observations(ids=[...]) → Fetch full details
</memory-context>
`)
        log(`Injected memory context (${memoryContext.length} chars)`)
      }
    },
    
    // ========================================================================
    // First Command Detection (Auto-Sync)
    // Syncs context when user runs their first slash command
    // ========================================================================
    "command.execute.before": async (input, _output) => {
      const { command, sessionID, arguments: args } = input
      
      // Track session start time
      if (!sessionStartTimes.has(sessionID)) {
        sessionStartTimes.set(sessionID, Date.now())
      }
      
      // Only sync on first command per session
      if (!firstCommandSent.has(sessionID)) {
        log(`🚀 First command detected: /${command}`)
        await saveFirstCommandSync(sessionID, command, args, project, directory)
      }
    },
    
    // ========================================================================
    // Tool Execution Observer
    // Captures all tool calls for observation tracking
    // ========================================================================
    "tool.execute.after": async (input, output) => {
      const { tool, sessionID, args } = input
      
      // Skip internal/memory tools to avoid recursion
      const skipTools = [
        "search",
        "timeline", 
        "get_observations",
        "save_memory",
        "IMPORTANT"
      ]
      
      if (skipTools.includes(tool)) {
        return
      }
      
      // Track session start time
      if (!sessionStartTimes.has(sessionID)) {
        sessionStartTimes.set(sessionID, Date.now())
      }
      
      // Track pending observations for checkpointing
      const pending = pendingObservations.get(sessionID) || []
      pending.push({
        tool,
        args,
        output: output.output,
        timestamp: new Date().toISOString()
      })
      pendingObservations.set(sessionID, pending)
      
      // Send observation to worker
      await sendObservation(sessionID, tool, args, output.output, directory)
      
      log(`Captured tool execution: ${tool}`)
    },
    
    // ========================================================================
    // Pre-Compaction Hook (Experimental)
    // Fires BEFORE compaction starts - ideal timing for checkpoint
    // ========================================================================
    "experimental.session.compacting": async (input, output) => {
      const { sessionID } = input
      
      log(`🔄 Session compacting: ${sessionID}`)
      await saveCompactionCheckpoint(sessionID, project, directory)
      
      // Add context about what was checkpointed
      const pending = pendingObservations.get(sessionID) || []
      if (pending.length > 0) {
        output.context.push(
          `[claude-mem-auto-sync] Checkpointed ${pending.length} observations before compaction. ` +
          `Use search() to retrieve relevant context.`
        )
      }
    },
    
    // ========================================================================
    // Lifecycle Event Handler
    // Handles session lifecycle events (created, idle, deleted, compacted)
    // ========================================================================
    "event": async ({ event }: { event: any }) => {
      const sessionID = event.properties?.id || event.properties?.sessionID
      
      if (!sessionID) {
        return
      }
      
      // COMPACTED: Backup handler if experimental hook wasn't called
      if (event.type === "session.compacted") {
        log(`🔄 Context compaction event for session ${sessionID}`)
        await saveCompactionCheckpoint(sessionID, project, directory)
        return
      }
      
      // SESSION ENDED: Save final summary
      if (event.type === "session.idle") {
        log(`🏁 Session ended: ${sessionID}`)
        await saveSessionSummary(sessionID, project, "ended")
        return
      }
      
      // SESSION DELETED: Cleanup
      if (event.type === "session.deleted") {
        pendingObservations.delete(sessionID)
        sessionStartTimes.delete(sessionID)
        firstCommandSent.delete(sessionID)
        log(`🗑️ Cleaned up session ${sessionID}`)
        return
      }
      
      // SESSION CREATED: Initialize tracking
      if (event.type === "session.created") {
        sessionStartTimes.set(sessionID, Date.now())
        log(`🆕 Session created: ${sessionID}`)
        return
      }
    }
  }
}
