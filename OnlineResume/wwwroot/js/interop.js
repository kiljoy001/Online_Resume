export { createInspector, pushMessage } from "./inspector.js";
export { createGraph, setCurrentPath } from "./graph.js";
export { createTerminal, focusTerminal, prefersReducedMotion, scrollTerminal } from "./terminal.js";
export { animateRead } from "./flow.js";
export { initGitHubLive } from "./github-live.js";
export function downloadTextFile(filename, content) {
    const blob = new Blob([content], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
