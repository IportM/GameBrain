import { useI18n } from "./i18n";
import { AlertCircle, CheckCircle2, Circle, LoaderCircle, Square } from "lucide-react";
import { progressPercent, type TaskProgress } from "./taskProgress";
import { describeTaskFailure, taskFailureLogs } from "./taskFailure";

export type ImageTask = "image" | "atlas" | "modalities" | "connectivity";
type TaskStatus = "idle" | "uploading" | "running" | "completed" | "failed";

export function ImageWorkflow({ active, hasImage, hasRegions, hasExperiment = false, modalityCount, nativeConnectivity,
  importStatus, atlasStatus, modalityStatus, nativeStatus, busy, onNavigate, stoppedTasks,
}: {
  active: ImageTask;
  hasImage: boolean;
  hasRegions: boolean;
  hasExperiment?: boolean;
  modalityCount: number;
  nativeConnectivity: boolean;
  importStatus: TaskStatus;
  atlasStatus: TaskStatus;
  modalityStatus: TaskStatus;
  nativeStatus: TaskStatus;
  busy: boolean;
  onNavigate: (task: ImageTask) => void;
  stoppedTasks?: Partial<Record<ImageTask, boolean>>;
}) {
  const { t } = useI18n();
  const tasks = [
    { id: "image" as const, name: "Image", purpose: "Importer ou remplacer l'image de référence", ready: hasImage, status: importStatus, enabled: true, waiting: "À importer" },
    { id: "atlas" as const, name: "Recalage", purpose: "Appliquer les régions Allen à l'image", ready: hasRegions, status: atlasStatus, enabled: hasImage, waiting: "À calculer" },
    { id: "modalities" as const, name: "Modalités", purpose: "Ajouter et afficher les volumes complémentaires", ready: modalityCount > 0, status: modalityStatus, enabled: hasImage, waiting: "Facultatif" },
    { id: "connectivity" as const, name: "Connectivité", purpose: "Projeter une expérience Allen dans l'image", ready: nativeConnectivity, status: nativeStatus, enabled: hasRegions, waiting: hasExperiment ? "À projeter" : "Expérience à choisir" },
  ];
  return (
    <nav className="image-workflow" aria-label={t("Parcours de l'image personnelle")}>
      {tasks.map((task) => {
        const running = task.status === "running" || task.status === "uploading";
        const stopped = Boolean(stoppedTasks?.[task.id]);
        const failed = task.status === "failed" && !stopped;
        const Icon = failed ? AlertCircle : running ? LoaderCircle : task.ready ? CheckCircle2 : Circle;
        const disabled = !task.enabled || (busy && task.id !== active);
        const status = stopped ? "Stopped" : failed ? "Échec" : running ? "En cours" : task.ready
          ? task.id === "modalities" ? `${modalityCount} importée${modalityCount > 1 ? "s" : ""}` : "Disponible"
          : !task.enabled ? task.id === "connectivity" ? "Recalage requis" : "Image requise" : task.waiting;
        return <button type="button" key={task.id} aria-current={active === task.id ? "step" : undefined}
          disabled={disabled} title={`${t(task.purpose)} (${t(status)})`}
          onClick={() => onNavigate(task.id)}>
          <Icon size={16} className={`${running ? "is-spinning" : ""}${failed ? " is-error" : ""}`} aria-hidden="true" />
          <span><strong>{t(task.name)}{task.id === "modalities" && modalityCount > 0 && <b className="workflow-count" aria-hidden="true">{modalityCount}</b>}</strong>
            <small className={stopped || failed || running || !task.enabled ? undefined : "visually-hidden"}>{t(status)}</small>
          </span>
        </button>;
      })}
    </nav>
  );
}

export function WorkflowStatus({ status, title, message, logs = [], progress, onStop, stopping = false }: {
  status: TaskStatus;
  title: string;
  message: string;
  logs?: string[];
  progress?: TaskProgress | null;
  onStop?: () => void;
  stopping?: boolean;
}) {
  const { t } = useI18n();
  const running = status === "uploading" || status === "running";
  const percent = progressPercent(progress);
  const stopped = message === "Stopped by user";
  const failure = status === "failed" && !stopped ? describeTaskFailure(message, logs) : null;
  const details = failure ? taskFailureLogs(message, logs) : logs;
  const Icon = stopped ? Circle : status === "failed" ? AlertCircle : running ? LoaderCircle : status === "completed" ? CheckCircle2 : Circle;
  return <div className={`workflow-status is-${stopped ? "stopped" : status}`}>
    <div className="workflow-status-heading" role={status === "failed" && !stopped ? "alert" : "status"}>
      <Icon size={18} className={running ? "is-spinning" : undefined} aria-hidden="true" />
      <strong>{stopped ? "Stopped" : t(title)}</strong>
      {running && onStop && <button type="button" className="stop-tasks-button" disabled={stopping} onClick={onStop}>
        <Square size={13} aria-hidden="true" />{stopping ? "Stopping…" : "Stop"}
      </button>}
    </div>
    {(message || failure) && (running || status === "failed") && <p className="workflow-status-message" aria-live="polite">{failure ? t(failure.summary) : t(message)}</p>}
    {failure && <p className="workflow-status-message">{failure.guidance}</p>}
    {running && <div className="workflow-progress">
      <div className="workflow-progress-caption"><span>{progress ? t(progress.label) : t("Calcul en cours")}</span>
        <span>{percent !== null ? `${percent}%` : t("En cours")}</span></div>
      <div className="registration-progress" role="progressbar" aria-label={progress ? t(progress.label) : t(title)}
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent ?? undefined}>
        <span style={{ width: `${percent ?? 0}%` }} />
      </div>
      {percent !== null && progress?.unit === "slices" && <small>{progress.completed} / {progress.total} {t("coupes")}</small>}
    </div>}
    {details.length > 0 && <details className="workflow-logs">
      <summary>{t("Journal technique")}</summary>
      {message && !running && status !== "failed" && <p>{t(message)}</p>}
      <pre>{details.join("\n")}</pre>
    </details>}
  </div>;
}
