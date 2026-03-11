# claude-mem-auto-sync

An OpenCode plugin that extends [claude-mem](https://github.com/joshuadavidthomas/claude-mem) with automatic synchronization on context compaction and session lifecycle events.

## Features

- **First command auto-sync** — Syncs context when user runs their first slash command
- **Auto-save on compaction** — Preserves observations before context is compacted
- **Session summary on end** — Saves a summary when sessions end
- **Cleanup on delete** — Removes pending observations when sessions are deleted
- **Pending observation tracking** — Tracks in-flight observations for checkpointing
- **Memory context injection** — Injects relevant memories at session start

## Requirements

- [OpenCode](https://opencode.ai/) v1.0.110 or later
- [claude-mem](https://github.com/joshuadavidthomas/claude-mem) installed and running

## Dependencies

| Package | Version | Purpose |
|---------|---------|--------|
| `claude-mem` | >=10.0.0 | Memory system MCP server (peer dependency) |
| `@opencode-ai/plugin` | ^1.2.24 | OpenCode plugin types (dev dependency) |

> **Note**: `claude-mem` runs as an MCP server. This plugin communicates with it via HTTP at `http://127.0.0.1:37777` by default.

## Installation

### Option 1: Direct Installation

Add to your OpenCode config (`~/.config/opencode/opencode.json`):

```json
{
  "plugin": [
    "file:///path/to/claude-mem-auto-sync/dist/plugin.js"
  ]
}
```

### Option 2: Symlink for Development

```bash
git clone https://github.com/calebrosario/claude-mem-auto-sync
cd claude-mem-auto-sync
bun install
bun run build

# Symlink to OpenCode plugins
mkdir -p ~/.config/opencode/plugins
ln -sf "$(pwd)" ~/.config/opencode/plugins/claude-mem-auto-sync
```

Then add to `~/.config/opencode/opencode.json`:

```json
{
  "plugin": [
    "file:///Users/YOU/.config/opencode/plugins/claude-mem-auto-sync/dist/plugin.js"
  ]
}
```

## Configuration

Set environment variables (optional):

```bash
export CLAUDE_MEM_WORKER_HOST="127.0.0.1"
export CLAUDE_MEM_WORKER_PORT="37777"
```

Enable debug logging:

```bash
export CLAUDE_MEM_AUTO_SYNC_DEBUG="true"
```

## How It Works

### Lifecycle Hooks

This plugin uses the following OpenCode hooks:

| Hook | Trigger | Action |
|------|---------|--------|
| `command.execute.before` | First slash command | Syncs pending context to memory |
| `experimental.session.compacting` | Before compaction starts | Saves checkpoint with pending work |
| `experimental.chat.system.transform` | Session start / first message | Injects memory context into system prompt |
| `tool.execute.after` | After any tool execution | Captures observation (excludes memory tools) |
| `event` | Session lifecycle events | Handles created/idle/deleted/compacted |

### First Command Sync

When you run your first slash command (e.g., `/plan`, `/code-review`), the plugin automatically syncs:

```json
{
  "type": "first_command_sync",
  "timestamp": "2026-03-11T10:30:00.000Z",
  "command": "plan",
  "arguments": "",
  "project": "my-project",
  "context_snippet": "..."
}
```

### Compaction Checkpoint

When context is compacted, the plugin saves an observation like:

```json
{
  "type": "compaction_checkpoint",
  "timestamp": "2026-03-11T09:34:00.000Z",
  "tools_used": "- Read\n- Edit\n- Bash",
  "observation_count": 15,
  "project": "my-project"
}
```

### Memory Context Injection

At session start, relevant memories are injected into the system prompt:

```
<memory-context>
[Previous observations from claude-mem...]

Use claude-mem MCP tools to search past work:
- search(query="...") → Find relevant observations
- timeline(anchor=ID) → Get context around results
- get_observations(ids=[...]) → Fetch full details
</memory-context>
```

## Available OpenCode Hooks

The OpenCode plugin API provides these hooks. This plugin uses the ones marked with ✓:

### Chat & Messaging
| Hook | Description | Used |
|------|-------------|------|
| `chat.message` | New message received | |
| `chat.params` | Modify LLM parameters | |
| `chat.headers` | Modify request headers | |
| `experimental.chat.system.transform` | Modify system prompt | ✓ |
| `experimental.chat.messages.transform` | Modify message history | |
| `experimental.text.complete` | Modify text completion | |

### Commands & Tools
| Hook | Description | Used |
|------|-------------|------|
| `command.execute.before` | Before slash command | ✓ |
| `tool.execute.before` | Before tool execution | |
| `tool.execute.after` | After tool execution | ✓ |
| `tool.definition` | Modify tool definitions | |

### Session Lifecycle
| Hook | Description | Used |
|------|-------------|------|
| `event` | Session events (created/idle/deleted/compacted) | ✓ |
| `experimental.session.compacting` | Before compaction | ✓ |

### Other
| Hook | Description | Used |
|------|-------------|------|
| `config` | Config loaded | |
| `auth` | Authentication provider | |
| `permission.ask` | Permission request | |
| `shell.env` | Shell environment | |

## Recommended Extensions

Consider adding these hooks for additional functionality:

### `chat.message`
Track conversation flow for better context understanding:
```typescript
"chat.message": async (input, output) => {
  // Log user/assistant messages for pattern analysis
}
```

### `tool.definition`
Enhance tool descriptions with project-specific context:
```typescript
"tool.definition": async (input, output) => {
  if (input.toolID === "bash") {
    output.description += "\n\nPrefer rtk wrapper for common operations."
  }
}
```

### `shell.env`
Inject project-specific environment variables:
```typescript
"shell.env": async (input, output) => {
  output.env["PROJECT_NAME"] = project
}
```

## Development

```bash
# Install dependencies
bun install

# Build
bun run build

# Watch mode
bun run dev
```

## Architecture

```
src/
├── plugin.ts          # Main plugin with all hooks
└── types.ts           # TypeScript interfaces (future)
```

## Related Projects

- [claude-mem](https://github.com/joshuadavidthomas/claude-mem) — Memory system for Claude Code / OpenCode
- [opencode-agent-skills](https://github.com/joshuadavidthomas/opencode-agent-skills) — Dynamic skills plugin for OpenCode
- [oh-my-opencode](https://github.com/code-yeongyu/oh-my-opencode) — Multi-agent orchestration for OpenCode

## License

MIT
