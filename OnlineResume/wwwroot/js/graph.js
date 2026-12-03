const states = new WeakMap();
function buildTree(nodes) {
    const items = new Map();
    for (const node of nodes) {
        items.set(node.path, { ...node, children: [] });
    }
    const roots = [];
    for (const item of items.values()) {
        const separator = item.path.lastIndexOf("/");
        const parentPath = separator > 0 ? item.path.slice(0, separator) : "";
        const parent = parentPath ? items.get(parentPath) : undefined;
        if (parent && parent !== item) {
            parent.children.push(item);
        }
        else {
            roots.push(item);
        }
    }
    const sort = (entries) => {
        entries.sort((left, right) => {
            if (left.directory !== right.directory) {
                return left.directory ? -1 : 1;
            }
            if (left.order !== right.order) {
                return left.order - right.order;
            }
            return left.name.localeCompare(right.name);
        });
        entries.forEach((entry) => sort(entry.children));
    };
    sort(roots);
    return roots;
}
function ancestors(path) {
    const result = [];
    let current = path;
    while (current.includes("/")) {
        current = current.slice(0, current.lastIndexOf("/"));
        if (current.length > 0) {
            result.push(current);
        }
        else {
            break;
        }
    }
    return result;
}
function rowFor(state, path) {
    return Array.from(state.root.querySelectorAll("[data-graph-row]"))
        .find((row) => row.dataset.graphRow === path);
}
function render(state) {
    const list = document.createElement("ul");
    list.className = "ninep-graph";
    list.setAttribute("aria-label", "9P namespace");
    const append = (items, parent) => {
        for (const item of items) {
            const entry = document.createElement("li");
            const row = document.createElement("button");
            row.type = "button";
            row.dataset.graphRow = item.path;
            row.dataset.kind = item.directory ? "directory" : "file";
            row.setAttribute("aria-current", item.path === state.currentPath ? "page" : "false");
            if (item.directory) {
                row.className = "graph-directory";
                row.textContent = (item.label || item.name) + "/";
                row.title = item.path;
                row.setAttribute("aria-expanded", state.expanded.has(item.path) ? "true" : "false");
                row.setAttribute("aria-label", `${item.label || item.name} directory, ${item.path}`);
                row.addEventListener("click", () => {
                    if (state.expanded.has(item.path)) {
                        state.expanded.delete(item.path);
                    }
                    else {
                        state.expanded.add(item.path);
                    }
                    render(state);
                    rowFor(state, item.path)?.focus();
                    void state.dotNet.invokeMethodAsync("OnDirectorySelected", item.path);
                });
                entry.append(row);
                if (state.expanded.has(item.path)) {
                    const children = document.createElement("ul");
                    append(item.children, children);
                    entry.append(children);
                }
            }
            else {
                row.className = "link-button graph-file";
                row.textContent = item.name;
                row.setAttribute("aria-label", `Read ${item.path} through 9P`);
                row.addEventListener("click", () => {
                    void state.dotNet.invokeMethodAsync("OnNodeSelected", item.path);
                });
                entry.append(row);
            }
            if (item.path === "/resume") {
                row.classList.add("graph-root");
            }
            parent.append(entry);
        }
    };
    append(state.roots, list);
    const scroll = document.createElement("div");
    scroll.className = "tree-scroll";
    const inner = document.createElement("div");
    inner.className = "tree-scroll-inner";
    inner.append(list);
    scroll.append(inner);
    state.root.replaceChildren(scroll);
}
export function createGraph(root, nodes, dotNet, currentPath) {
    root.classList.add("ts-graph");
    const expanded = new Set(nodes
        .filter((node) => node.directory && (node.path === "/resume" || node.path === "/resume/projects"))
        .map((node) => node.path));
    for (const ancestor of ancestors(currentPath)) {
        expanded.add(ancestor);
    }
    const state = {
        dotNet,
        expanded,
        currentPath,
        roots: buildTree(nodes),
        root
    };
    states.set(root, state);
    render(state);
    if (!root.dataset.keyboardBound) {
        root.dataset.keyboardBound = "true";
        root.addEventListener("keydown", (event) => {
            const buttons = Array.from(root.querySelectorAll("[data-graph-row]"));
            const active = document.activeElement;
            const index = active ? buttons.indexOf(active) : -1;
            if (index < 0) {
                return;
            }
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                const next = event.key === "ArrowDown" ? index + 1 : index - 1;
                buttons[Math.min(Math.max(next, 0), buttons.length - 1)]?.focus();
            }
            else if (event.key === "Home" || event.key === "End") {
                event.preventDefault();
                buttons[event.key === "Home" ? 0 : buttons.length - 1]?.focus();
            }
            else if (event.key === "ArrowRight" && active?.getAttribute("aria-expanded") === "false") {
                event.preventDefault();
                active.click();
            }
            else if (event.key === "ArrowLeft") {
                if (active?.getAttribute("aria-expanded") === "true") {
                    event.preventDefault();
                    active.click();
                }
                else {
                    const path = active?.dataset.graphRow;
                    if (path) {
                        const parentPath = path.slice(0, path.lastIndexOf("/"));
                        const parent = rowFor(states.get(root), parentPath);
                        if (parent) {
                            event.preventDefault();
                            parent.focus();
                        }
                    }
                }
            }
        });
    }
}
export function setCurrentPath(root, path) {
    const state = states.get(root);
    if (!state) {
        return;
    }
    state.currentPath = path;
    for (const ancestor of ancestors(path)) {
        if (state.roots.some((item) => item.directory && (item.path === ancestor || item.path.startsWith(ancestor + "/")))) {
            state.expanded.add(ancestor);
        }
    }
    render(state);
    rowFor(state, path)?.scrollIntoView({ block: "nearest", inline: "nearest" });
}
