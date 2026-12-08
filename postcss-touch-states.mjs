// Make pointer states behave like a native iOS app on touch screens.
//
// 1. `:hover` sticks on touch devices after a tap or a swipe, so every rule
//    with `:hover` is wrapped in `@media (hover: hover) and (pointer: fine)`.
// 2. `:active` lights up whatever the finger lands on, even when it then
//    swipes between screens or scrolls. NativeFeel.tsx puts `tract-panning`
//    on <html> once a touch moves, and these rules are scoped to
//    `html:not(.tract-panning)` so the pressed look disappears like on iOS.

const HOVER_MEDIA = "(hover: hover) and (pointer: fine)";
const HTML_HEAD = /^html((?:\[[^\]]*\]|\.[\w-]+|#[\w-]+|:[\w-]+(?:\([^)]*\))?)*)/;

function scopeActive(selector) {
  if (!selector.includes(":active")) return selector;
  const match = selector.match(HTML_HEAD);
  if (match)
    return "html" + match[1] + ":not(.tract-panning)" + selector.slice(match[0].length);
  return "html:not(.tract-panning) " + selector;
}

const plugin = () => ({
  postcssPlugin: "tract-touch-states",
  OnceExit(root, { AtRule }) {
    root.walkRules((rule) => {
      // Keyframe steps are not selectors.
      if (rule.parent?.type === "atrule" && /keyframes$/i.test(rule.parent.name))
        return;
      if (rule.selector.includes(":active"))
        rule.selectors = rule.selectors.map(scopeActive);
      if (!rule.selector.includes(":hover")) return;
      if (rule.parent?.type === "atrule" && rule.parent.params === HOVER_MEDIA)
        return;
      const hover = rule.selectors.filter((s) => s.includes(":hover"));
      const rest = rule.selectors.filter((s) => !s.includes(":hover"));
      const media = new AtRule({ name: "media", params: HOVER_MEDIA });
      if (rest.length) {
        // Keep the non-hover selectors (e.g. ":focus-visible") unconditional.
        const copy = rule.clone({ selectors: hover });
        rule.selectors = rest;
        media.append(copy);
        rule.after(media);
      } else {
        rule.replaceWith(media);
        media.append(rule);
      }
    });
  },
});
plugin.postcss = true;
export default plugin;
