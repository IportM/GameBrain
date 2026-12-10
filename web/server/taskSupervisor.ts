import { spawn, type ChildProcessWithoutNullStreams, type SpawnOptionsWithoutStdio } from "node:child_process";
import { kill, platform } from "node:process";

export async function terminateTree(child: ChildProcessWithoutNullStreams) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  let timer: ReturnType<typeof setTimeout>;
  let onClose: () => void;
  const closed = new Promise<void>((resolve, reject) => {
    timer = setTimeout(() => reject(new Error("The process did not stop within ten seconds")), 10_000);
    onClose = resolve;
    child.once("close", onClose);
  });
  // Attach rejection handling before the OS command can fail.
  void closed.catch(() => {});
  try {
    if (platform === "win32") {
      await new Promise<void>((resolve, reject) => {
        const command = spawn("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
        command.once("error", reject);
        command.once("close", (code) => code === 0 || child.exitCode !== null || child.signalCode !== null
          ? resolve() : reject(new Error("Windows could not stop the process tree")));
      });
    } else {
      // Scientific jobs have their own process group, including Python subprocesses.
      try { kill(-child.pid, "SIGKILL"); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error; child.kill("SIGKILL"); }
    }
    await closed;
  } finally { clearTimeout(timer!); child.off("close", onClose!); }
}

export function createTaskSupervisor(launch = spawn, terminate = terminateTree) {
  const children = new Set<ChildProcessWithoutNullStreams>();
  const uploads = new Set<() => void>();
  let stopping: Promise<void> | null = null;
  return {
    queueStatus: (): { running: number; waiting: number; positions: number[] } | null => null,
    get stopping() { return stopping !== null; },
    active(exclude?: ChildProcessWithoutNullStreams | null) {
      return uploads.size > 0 || [...children].some((child) => child !== exclude && child.exitCode === null && child.signalCode === null);
    },
    spawn(command: string, args: string[], options: SpawnOptionsWithoutStdio) {
      if (stopping) throw new Error("Tasks are being stopped");
      const child = launch(command, args, { ...options, detached: platform !== "win32" }) as ChildProcessWithoutNullStreams;
      children.add(child);
      child.once("close", () => children.delete(child));
      return child;
    },
    trackUpload(cancel: () => void) {
      uploads.add(cancel);
      return () => uploads.delete(cancel);
    },
    stop: terminate,
    stopAll() {
      if (stopping) return stopping;
      stopping = Promise.resolve().then(async () => {
        const errors: unknown[] = [];
        for (const cancel of [...uploads]) { try { cancel(); } catch (error) { errors.push(error); } }
        const results = await Promise.allSettled([...children].map((child) => terminate(child)));
        for (const result of results) if (result.status === "rejected") errors.push(result.reason);
        if (errors.length) throw errors[0];
      }).finally(() => { stopping = null; });
      return stopping;
    },
  };
}
