# Local Worker runtime smoke

Run from the repository root:

```sh
bun --no-env-file run --filter @vex/api test:runtime
```

This opt-in script builds the current `apps/api/server/entry.ts` and all its real Durable Object classes, then runs them in local workerd through Miniflare. It does not use `dist`, a deployed Worker, or fake SDK modules. Its files intentionally do not use `.test.ts`: ordinary `bun test` neither starts workerd nor depends on a stale build. The API development typecheck includes this directory.

## Isolation

- The launcher creates a temporary directory and starts a child with only PATH, temporary HOME/TMPDIR, production NODE_ENV and the temporary-directory path. Bun dotenv loading and child auto-install are disabled.
- `Bun.build` uses the actual entry, Worker resolution conditions and Babel's TC39 `2023-11` decorator transform. Babel configuration discovery is disabled. `__VEX_LOCAL_DEV__` is false and `process.env.NODE_ENV` is production.
- The harness does not load Vite, Wrangler, `.env`, `.dev.vars`, generated Wrangler configuration or existing build artifacts. It is a runtime verification bundle, not proof that the deployment bundler/configuration is correct.
- D1, KV, R2 and SQLite DOs are local. Auth secrets, owner signup code and master key are synthetic fixtures. No AI/browser remote bindings or container configuration are supplied; no sandbox container runs.
- Worker outbound fetches are rejected and counted; the run fails if any occur. Miniflare metadata lookup and shared development registration are disabled. Runtime persistence and generated bundle files stay in the temporary directory, removed on completion or failure.
- Requests use `getWorker().fetch`, which calls the actual Worker through Miniflare's local binding proxy, with redirects disabled. This avoids Bun's host-side `dispatchFetch`/dispatcher incompatibility. HTTPS URLs are synthetic Worker request URLs, not remote HTTPS connections.

## Assertions

1. Anonymous HTTP requests are rejected.
2. Real Better Auth owner signup and bearer sessions use locally migrated D1.
3. UserHub initialization creates its real SQLite schema and reads empty account memory.
4. Memory writes persist and stale revision writes return a conflict without overwriting.
5. Anonymous, foreign-account and nonexistent-bot socket requests are rejected; the development bootstrap route is closed.
6. A real UserHub WebSocket invokes `listBots`; malformed `setUserMemory` input is rejected by the callable's schema.
7. Explicit UserHub eviction followed by HTTP and socket reconnection retains memory and the same single Vector roster entry.
8. The BotAgent recovers an interrupted turn on reconnect (see below).
9. Account disablement rejects the existing bearer token for new HTTP requests and socket admission.

Sockets and Miniflare are disposed in `finally`; background runtime errors also fail the run. The deliberate invalid callable input emits an expected Agents `RPC error: ZodError` log. The OAuth provider may also print its existing CIMD compatibility warning; the harness does not alter production compatibility flags to silence it.

## Interrupted turn: what the test proves

[The recovery fixture](recovery.ts) sends two messages through the authenticated BotAgent socket. A test-only SQLite trigger rejects the update that would close the first turn. The fixture waits until `listQueue` shows the second message paused, then drops the trigger so startup recovery can write normally.

The **approval is seeded**: the fixture inserts an approval event and its open card projection directly in that bot’s local SQLite storage. It reads the cursor through `subscribe`, closes the socket, explicitly evicts the BotAgent and reconnects to the same owner. Recovery, not the fixture, appends the expired answer and interruption error. A second eviction replays the same two records from the old cursor and none from the recovered cursor. The waiting item remains paused across both evictions. Retrying the original client ID returns the original turn ID; retrying the waiting client ID returns `{ turnId: null }` rather than starting another turn.

This checks a fresh object instance over retained local storage, not a process crash, hibernating socket, or deployed Cloudflare restart. It tests expiration of an existing approval, not tool-generated approval creation or delivery to a live waiter. No model, runner, or container executes the turn; the test does not establish exactly-once external effects or exercise explicit queue resume. Account disablement checks new admission, not revocation of an already-open socket.
