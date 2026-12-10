# Browser Workspaces

Each browser receives a random, HttpOnly, SameSite=Strict cookie valid for one year.
Only its SHA-256 digest names the workspace in `registration/sessions/` (ignored by Git).
Keep the same browser profile and site address to recover the workspace after a restart.
Clearing cookies or using private browsing loses automatic access; the files are not
automatically deleted. Data stays on the hosting machine, not on the visitor's computer.

`sessionApi.ts` checks local access before dispatching to `browserSessions.ts`.
Each workspace has its own `createWorkspaceApi` state, task supervisor, active native
space, connectivity library, imports, caches and dissection files. Stop and Delete all
operate on that workspace only. An idle runtime is closed after 30 minutes without
requests or jobs; its files remain available. At most 16 runtimes are resident.

Allen resources and BraDiPho references are shared read-only. Visitor commands cannot
prepare closures in reference folders. Legacy `registration/imports`, connectivity and
`Mesh` data are preserved, but never assigned automatically to a visitor. An administrator
must explicitly migrate old data to its owner's workspace, with the server stopped.

The Vite file server denies direct access to private data directories. API responses
are non-cacheable and vary by cookie. Workspace ownership never comes from a URL,
image name, native-space ID or a caller-provided filesystem path.

This is not yet a public hosting configuration: the API remains local-only. Authentication,
HTTPS/Secure cookies, production serving, per-user disk quotas and untrusted
file processing isolation must be addressed before public exposure. A stolen cookie grants
access to its workspace. Tabs within the same browser profile intentionally share it.

Synthetic isolation tests (no image import or registration):

```bash
node --test tests/browser-sessions.test.mjs tests/connectivity-subject-lifecycle.test.mjs
```

## Shared Compute Queue and Disk Reserve

Batch processes share one FIFO slot by default, with at most two waiting processes per
session. Waiting jobs display their queue position; their execution watchdog starts only
when Python starts. Stop removes that session's waiting jobs and terminates its running
process trees, never another visitor's. The persistent interactive region picker is
excluded from this queue and uses one thread. Viewing prepared data needs no compute slot.
The queue is in memory: waiting jobs are not resumed automatically after a server restart.

Defaults adapt to the host, without hard-coded workstation paths. On the current 32 GiB,
16-logical-CPU test machine: one batch slot, eight threads per batch process and a 20 GiB
free-disk reserve. Override these environment variables before starting the server:

| Variable | Default |
| --- | --- |
| `GAMEBRAIN_COMPUTE_SLOTS` | 1 |
| `GAMEBRAIN_WAITING_PER_SESSION` | 2 |
| `GAMEBRAIN_JOB_THREADS` | Half the logical CPUs, capped at 8 |
| `GAMEBRAIN_MIN_FREE_GIB` | 20 for hosts with at least 24 GiB RAM, otherwise 10 |

New uploads reserve their declared size together, so concurrent transfers cannot each
claim the same free space. Chunked transfers are also checked. Free space is rechecked
at dequeue, during uploads and every second during batch jobs. Low disk stops the affected
transfer/job with a diagnostic; existing data is not automatically deleted. Deletion and
reading prepared assets remain available. This is a best-effort guard on the project
filesystem, not an OS quota: expansion size is unknown, external programs may write to
the disk, and bytes can be written between checks. No RAM limit or per-session storage
quota is implied. Reassess the slot/thread/reserve settings on the production server.
