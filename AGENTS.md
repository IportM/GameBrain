# GameBrain integration rules

- New image types (including FA, RGB and tractography) extend GameBrain; they are not separate tools. Reuse existing interface components and interaction state for the region tree, official Allen colours, hover previews, selection, isolation and navigation. Explain any scientifically necessary difference before introducing it.
- Never import user images or launch a registration for testing. The user performs imports and anatomical validation. Synthetic unit tests and compilation checks are allowed.
