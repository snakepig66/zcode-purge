---
description: Quick prompt injection — inject a one-off prompt into the current session without changing the global preset
---

# /inject Command

Inject a custom prompt for the current session only. This does not change the global preset.

## Instructions

When the user invokes `/inject`:
- If arguments follow `/inject`, use those arguments as the prompt text to inject
- If no arguments, ask what prompt to inject
- Display the injected prompt and confirm it's active for this session
- Remind the user this is session-only and won't persist across sessions

The injection format should be:
```
[zcode-purge] Session injection active:
<prompt text>
```

Always respond in the user's language. Optional arguments: $ARGUMENTS