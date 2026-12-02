export function createGraph(root, nodes, dotNet) {
    root.classList.add("ts-graph");
    root.replaceChildren();
    const list = document.createElement("ul");
    list.className = "ninep-graph";
    for (const node of nodes) {
        const item = document.createElement("li");
        item.style.paddingLeft = `${Math.min(node.depth, 12) * 0.75}rem`;
        if (node.directory) {
            const label = document.createElement("span");
            label.className = "graph-directory";
            label.textContent = `/ ${node.name}`;
            item.append(label);
        }
        else {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "link-button graph-file";
            button.textContent = node.name;
            button.setAttribute("aria-label", `Read ${node.path} through 9P`);
            button.addEventListener("click", () => {
                void dotNet.invokeMethodAsync("OnNodeSelected", node.path);
            });
            item.append(button);
        }
        list.append(item);
    }
    root.append(list);
}
