# SehVia navigation guard tests

Run with the bundled or system Node.js runtime:

```powershell
node tmp/navigation-tests/sehvia-navigation.test.js
```

The focused harness verifies that trusted user actions and explicitly captured
one-shot intents may change the active mask, while autosave, migration,
re-rendering, Core shadow checks and unbound programmatic calls are blocked and
logged. It also checks duplicate navigation suppression and the one-shot reload
intent used by the explicit “new customer” action.
