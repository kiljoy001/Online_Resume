export function animateRead(root: HTMLElement, path: string): void {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    return;
  }

  root.classList.remove("flowing");
  root.dataset.flowPath = path;
  void root.offsetWidth;
  root.classList.add("flowing");
  window.setTimeout(() => root.classList.remove("flowing"), 260);
}
