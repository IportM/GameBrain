export type TaskFailure = { kind: string; summary: string; guidance: string };

export function describeTaskFailure(message: string, logs: string[] = []): TaskFailure {
  const detail = [message, ...logs].join("\n");
  if (/ModuleNotFoundError|No module named|d[ée]pendance Python manquante|Python (?:executable|interpreter).*not found|Install Python|requirements-extraction/i.test(detail)) {
    return { kind: "dependency", summary: "A required Python dependency is unavailable.", guidance: "Run setup in the web folder, restart GameBrain, then retry." };
  }
  if (/out of memory|MemoryError|Array buffer allocation failed|allocation failed|WebGL.*context.*lost/i.test(detail)) {
    return { kind: "memory", summary: "The operation ran out of memory or lost the graphics context.", guidance: "Close other heavy applications and retry. For dissections, try the GLB view." };
  }
  if (/ENOSPC|No space left on device|disk (?:is )?full/i.test(detail)) {
    return { kind: "disk", summary: "There is not enough free disk space.", guidance: "Free some disk space, then retry the operation." };
  }
  if (/Failed to fetch|fetch failed|NetworkError|Load failed|network request failed|Transfert du fichier interrompu|File transfer interrupted|ECONNREFUSED|ERR_CONNECTION/i.test(detail)) {
    return { kind: "connection", summary: "GameBrain could not reach the server.", guidance: "Check the connection and that GameBrain is running, then retry. A calculation may still be running on the server." };
  }
  if (/\bHTTP (?:502|503|504)\b|timed? out|timeout|d[ée]pass[ée].*limite/i.test(detail)) {
    return { kind: "timeout", summary: "The server is unavailable or did not respond in time.", guidance: "Check the operation status before starting it again; preparation may still be running." };
  }
  if (/\bHTTP 5\d{2}\b/.test(detail)) {
    return { kind: "server", summary: "The server could not complete this request.", guidance: "Check the technical log and server status, then retry." };
  }
  if (/\bHTTP 404\b|Original dissection file unavailable|Prepared dissection could not be loaded|Fichier manquant|ENOENT/i.test(detail)) {
    return { kind: "missing-file", summary: "A required file is no longer available.", guidance: "Check the files on the server or import the data again. Other available results can still be used." };
  }
  if (/Original OBJ, MTL and texture are not available|Missing MTL|Missing texture|matching MTL|associated.*(?:missing|not found)/i.test(detail)) {
    return { kind: "bundle", summary: "The OBJ bundle is incomplete or unavailable.", guidance: "Choose the OBJ together with its matching MTL and JPG or PNG, or use a self-contained GLB." };
  }
  if (/Upload expired|Upload is unavailable|Incomplete upload|download is incomplete|size changed/i.test(detail)) {
    return { kind: "incomplete", summary: "The file transfer is incomplete or has expired.", guidance: "Retry the transfer. If it fails again, choose the source files again." };
  }
  if (/already exists|Choose another (?:stage|epoch)/i.test(message)) {
    return { kind: "duplicate", summary: message, guidance: "Choose a different epoch number; the existing epoch will not be overwritten." };
  }
  if (/does not match|mismatch|incompatible|g[ée]om[ée]tries incompatibles/i.test(detail)) {
    return { kind: "mismatch", summary: "These data do not match the expected image or model.", guidance: "Check that the files belong to the same dataset and that any required alignment has been completed." };
  }
  if (/unexpected token.*<|is not valid JSON|Unexpected end of JSON/i.test(detail)) {
    return { kind: "response", summary: "The server returned an unreadable response.", guidance: "Check that the GameBrain server is running, then retry." };
  }
  const technical = /Traceback|\w+(?:Error|Exception):|[A-Z]:[\\/]|\/(?:Users|home|var)\/|\n/i.test(message);
  return { kind: "other", summary: message && message.length <= 200 && !technical ? message : "The operation could not be completed.",
    guidance: "Review the technical log, then retry or choose another file." };
}

export function taskFailureLogs(message: string, logs: string[]) {
  return message && !logs.some((line) => line.includes(message)) ? [message, ...logs] : logs;
}
