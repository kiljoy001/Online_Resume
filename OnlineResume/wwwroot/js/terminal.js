const history = new Map();
export function createTerminal(input, dotNet, pane) {
    if (pane && !pane.dataset.terminalBound) {
        pane.dataset.terminalBound = "true";
        pane.addEventListener("click", () => input.focus());
    }
    if (history.has(input)) {
        return;
    }
    history.set(input, { values: [], index: 0 });
    input.addEventListener("keydown", (event) => {
        const state = history.get(input);
        if (!state) {
            return;
        }
        void dotNet.invokeMethodAsync("OnTerminalKey");
        if (event.key === "Enter") {
            event.preventDefault();
            const command = input.value.trim();
            if (!command) {
                return;
            }
            state.values.push(command);
            state.index = state.values.length;
            input.value = "";
            void dotNet.invokeMethodAsync("OnTerminalCommand", command);
            return;
        }
        if (event.key === "ArrowUp" && state.values.length > 0) {
            event.preventDefault();
            state.index = Math.max(0, state.index - 1);
            input.value = state.values[state.index] ?? "";
            void dotNet.invokeMethodAsync("OnTerminalDraft", input.value);
        }
        else if (event.key === "ArrowDown" && state.values.length > 0) {
            event.preventDefault();
            state.index = Math.min(state.values.length, state.index + 1);
            input.value = state.index === state.values.length ? "" : state.values[state.index] ?? "";
            void dotNet.invokeMethodAsync("OnTerminalDraft", input.value);
        }
    });
}
export function prefersReducedMotion() {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
export function scrollTerminal(element) {
    element.scrollTop = element.scrollHeight;
}
export function focusTerminal(input) {
    const pane = input.closest(".terminal-pane");
    const scrollTop = pane?.scrollTop ?? 0;
    const pageX = window.scrollX;
    const pageY = window.scrollY;
    input.focus({ preventScroll: true });
    if (pane) {
        pane.scrollTop = scrollTop;
        requestAnimationFrame(() => {
            pane.scrollTop = scrollTop;
            window.scrollTo(pageX, pageY);
        });
    }
}
