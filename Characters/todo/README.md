Aura Agent supports state folders containing three GIFs:

```text
Characters/default/
  waiting/
    transition_in.gif
    loop.gif
    transition_out.gif
  listening/
    transition_in.gif
    loop.gif
    transition_out.gif
  thinking/
    transition_in.gif
    loop.gif
    transition_out.gif
  answering/
    transition_in.gif
    loop.gif
    transition_out.gif
```

State changes crossfade directly between the state loop GIFs so the character responds promptly. The transition GIFs remain in the character pack but are not played during state changes. Flat `waiting.gif`, `listening.gif`, `thinking.gif`, `executing.gif`, `answering.gif`, and `error.gif` files are still supported as loop-only animations. A missing executing animation uses thinking; a missing error animation uses waiting. Other missing states use the built-in fallback character.
