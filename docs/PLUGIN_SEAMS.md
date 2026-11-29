# Plugin Seams

LabKit 2 ships a module skeleton, not a third-party plugin runtime.

## Implemented now

- Static built-in module registration.
- Page contributions and route generation.
- Command and keybinding contributions.
- Settings section contributions.
- Module enable/disable state and error boundaries.
- A narrow `ModuleContext` exposing services, navigation, toast, dialogs, and commands.

## Deliberately not implemented

- Package installation or marketplace.
- Third-party signatures or permission approval.
- iframe or WASM sandboxes.
- Remote code loading.
- Capability grants for external plugins.
- Custom tool execution or run provenance UI.

## Future mapping

A future manifest may map `contributes.pages/tools/commands/entityTypes` onto the existing registry. Declarative pages can use host components; custom pages would require a separately designed sandbox and permission model. The current registry must not be treated as a security boundary for untrusted code.
