# claude-mem-auto-sync

An OpenCode plugin that extends [claude-mem](https://github.com/joshuadavidthomas/claude-mem) with automatic synchronization on context compaction and session lifecycle events.

## Features

- **Auto-save on compaction** — Preserves observations before context is compacted
- **Session summary on end** — Saves a summary when sessions end
- **Cleanup on delete** — Removes pending observations when sessions are deleted
- **Pending observation tracking** — Tracks in-flight observations for checkpointing
- **Memory context injection** — Injects relevant memories at session start

## Requirements

- [OpenCode](https://opencode.ai/) v1.0.110 or later
- [claude-mem](https://github.com/joshuadavidthomas/claude-mem) installed and running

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

## How It Works

### Lifecycle Hooks

| Event | Trigger | Action |
|-------|---------|--------|
| `session.compacted` | Context compaction imminent | Saves checkpoint observation with pending work |
| `session.idle` | Session becomes idle | Saves session summary |
| `session.deleted` | Session is deleted | Cleans up pending observations |
| `tool.execute.after` | After any tool execution | Captures observation (excludes memory tools) |
| `experimental.chat.system.transform` | Session start | Injects memory context |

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
