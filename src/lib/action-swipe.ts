export function swipeActionAt(target: EventTarget | null, clientX: number) {
  if (!(target instanceof Element) || target.closest("[data-tg-swipe-ignore]")) return null;
  const surface = target.closest<HTMLElement>("[data-tg-swipe]");
  if (!surface) return null;
  if (surface.dataset.tgSwipe === "message") return surface;
  if (clientX <= 20 || clientX >= window.innerWidth - 20) return null;
  if (surface.dataset.tgSwipe === "open-row") return surface;

  // Keep the side of the list available for paging, including Safari's edge.
  const right = surface.getBoundingClientRect().right;
  return clientX >= right - 90 ? surface : null;
}
