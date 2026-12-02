const history = new Map();
export function createTerminal(input, dotNet) {
    if (history.has(input)) {
        return;
    }
    history.set(input, { values: [], index: 0 });
    input.addEventListener("keydown", (event) => {
        const state = history.get(input);
        if (!state) {
            return;
        }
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
        }
        else if (event.key === "ArrowDown" && state.values.length > 0) {
            event.preventDefault();
            state.index = Math.min(state.values.length, state.index + 1);
            input.value = state.index === state.values.length ? "" : state.values[state.index] ?? "";
        }
    });
}
