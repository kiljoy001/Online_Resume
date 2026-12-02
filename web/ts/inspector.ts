import type { WireMessage } from "./contracts.js";

const maxRows = 200;

export function createInspector(root: HTMLElement): void {
  root.classList.add("ts-inspector");
  root.replaceChildren();
  const empty = document.createElement("p");
  empty.className = "meta";
  empty.textContent = "No 9P messages yet.";
  root.append(empty);
}

export function pushMessage(root: HTMLElement, message: WireMessage): void {
  root.querySelector(".meta")?.remove();
  const row = document.createElement("article");
  row.className = "ninep-message ts-message";
  row.tabIndex = 0;

  const head = document.createElement("strong");
  head.textContent = `${message.direction} ${message.type}`;

  const meta = document.createElement("span");
  meta.className = "meta";
  meta.textContent = `tag ${message.tag} · ${message.size} bytes`;

  const hex = document.createElement("code");
  hex.textContent = message.hex;

  row.append(head, meta, hex);
  root.append(row);
  while (root.children.length > maxRows) {
    root.firstElementChild?.remove();
  }

  root.scrollTop = root.scrollHeight;
}
