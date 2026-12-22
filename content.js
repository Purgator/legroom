// Legroom — adds scrollable space after the end of the page so the footer
// can be brought up to the middle of the screen.

const SPACER_ID = "__legroom_spacer__";
let enabled = false;
let spacerMode_ = "flow"; // mode of the spacer currently in the page
let spacerTop = 0; // `top` of the spacer, in absolute mode

// App-style pages (Azure DevOps, Gmail…) size their layout to the viewport
// and scroll in inner containers; a spacer there breaks the layout
// (fixed-height flex/grid shells squash or overlay the app) and is useless
// anyway since the document never scrolls. Only add legroom when document
// scrolling isn't disabled AND the page content is actually taller than the
// viewport — the one case where a footer needs lifting.
function scrollingDisabled() {
  const hidden = (v) => v === "hidden" || v === "clip";
  return (
    hidden(getComputedStyle(document.documentElement).overflowY) ||
    hidden(getComputedStyle(document.body).overflowY)
  );
}

// How the spacer can sit under the page without disturbing it:
// - "flow": <body> stacks its children vertically (block, or a column
//   flexbox), so a last child simply lands below everything else;
// - "absolute": <body> is a row flexbox, a grid… (picard.fr centres its page
//   with `display: flex; justify-content: center`), where one more child
//   becomes a column or a cell and squeezes the real content. The spacer is
//   then taken out of the flow and pinned just under the content.
function spacerMode() {
  const style = getComputedStyle(document.body);
  if (["block", "flow-root", "list-item"].includes(style.display)) return "flow";
  if (
    style.display === "flex" &&
    style.flexDirection === "column" &&
    style.flexWrap === "nowrap"
  ) {
    return "flow";
  }
  return "absolute";
}

// Height of the page without the legroom. An absolute spacer has to be
// hidden for the measure; that can clamp the scroll position when the user
// is inside the legroom, so put it back (no paint happens in between).
function contentHeight(spacer) {
  const scroller = document.scrollingElement || document.documentElement;
  if (!spacer) return scroller.scrollHeight;
  if (spacerMode_ === "flow") return scroller.scrollHeight - spacer.offsetHeight;
  const top = scroller.scrollTop;
  spacer.style.setProperty("display", "none", "important");
  const height = scroller.scrollHeight;
  spacer.style.setProperty("display", "block", "important");
  if (scroller.scrollTop !== top) scroller.scrollTo({ top, behavior: "instant" });
  return height;
}

// Pins an absolute spacer right under the content. `top` is relative to the
// spacer's containing block, which is not always the top of the document.
function pinSpacer(spacer, height) {
  const scroller = document.scrollingElement || document.documentElement;
  const origin = spacer.getBoundingClientRect().top + scroller.scrollTop - spacerTop;
  const top = Math.round(height - origin);
  if (top === spacerTop) return;
  spacerTop = top;
  spacer.style.setProperty("top", top + "px", "important");
}

function isTransparent(color) {
  return !color || color === "transparent" || /rgba\(.*,\s*0\)$/.test(color);
}

// Effective background color at the bottom of the page: the last visible
// element in <body> (usually the footer), then its ancestors, then <html>.
function resolveSiteColor() {
  let bottom = null;
  for (let el = document.body.lastElementChild; el; el = el.previousElementSibling) {
    if (el.id === SPACER_ID || el instanceof HTMLScriptElement || el instanceof HTMLStyleElement) continue;
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") continue;
    const rect = el.getBoundingClientRect();
    if (style.position === "fixed" || rect.height === 0 || rect.width === 0) continue;
    bottom = el;
    break;
  }
  for (let el = bottom; el; el = el.parentElement) {
    const color = getComputedStyle(el).backgroundColor;
    if (!isTransparent(color)) return color;
  }
  const htmlColor = getComputedStyle(document.documentElement).backgroundColor;
  return isTransparent(htmlColor) ? "#fff" : htmlColor;
}

function addSpacer(mode) {
  const spacer = document.createElement("div");
  spacer.id = SPACER_ID;
  spacerMode_ = mode;
  spacerTop = 0;
  // 50vh of dead space lets the very bottom of the page reach mid-screen.
  spacer.style.cssText = [
    "display: block",
    "height: 50vh",
    "width: 100%",
    "min-width: 0",
    "max-width: none",
    "min-height: 0",
    "max-height: none",
    "box-sizing: border-box",
    "flex: 0 0 auto",
    "float: none",
    "transform: none",
    "pointer-events: none",
    `background: ${resolveSiteColor()}`,
    "border: 0",
    "margin: 0",
    "padding: 0",
    ...(mode === "absolute"
      ? ["position: absolute", "top: 0", "left: 0", "right: auto", "bottom: auto"]
      : ["position: static"]),
  ].join(" !important;") + " !important;";
  spacer.setAttribute("aria-hidden", "true");
  document.body.appendChild(spacer);
  return spacer;
}

function removeSpacer() {
  const spacer = document.getElementById(SPACER_ID);
  if (spacer) spacer.remove();
}

function syncSpacer() {
  if (!enabled || scrollingDisabled()) {
    removeSpacer();
    return;
  }
  const mode = spacerMode();
  let spacer = document.getElementById(SPACER_ID);
  if (spacer && spacerMode_ !== mode) {
    // The page changed the layout of <body>: start over in the right mode.
    spacer.remove();
    spacer = null;
  }
  const scroller = document.scrollingElement || document.documentElement;
  const height = contentHeight(spacer);
  if (height <= scroller.clientHeight + 1) {
    removeSpacer();
    return;
  }
  if (!spacer) {
    spacer = addSpacer(mode);
  } else if (spacer !== document.body.lastElementChild) {
    document.body.appendChild(spacer);
    spacer.style.setProperty("background", resolveSiteColor(), "important");
  }
  if (mode === "absolute") pinSpacer(spacer, height);
}

async function apply() {
  const { exceptions = [] } = await chrome.storage.sync.get("exceptions");
  enabled =
    !legroomHostMatches(location.hostname, LEGROOM_BUILTIN_EXCEPTIONS) &&
    !legroomHostMatches(location.hostname, exceptions);
  syncSpacer();
}

// Some sites rebuild <body> content after load; re-add the spacer if it gets
// wiped and keep it as the last element of the page. SPAs may also switch
// document scrolling off after load — pull the spacer back out then. Pages
// also grow and shrink without touching <body> (lazy-loaded content…), which
// the resize observer catches: an absolute spacer has to follow the content.
// Throttled to one check per animation frame: syncSpacer reads computed
// styles and scrollHeight, and busy SPAs (Discord…) mutate the DOM
// constantly — checking on every mutation would force layout each time.
let checkScheduled = false;
function scheduleCheck() {
  if (!enabled || checkScheduled) return;
  checkScheduled = true;
  requestAnimationFrame(() => {
    checkScheduled = false;
    syncSpacer();
  });
}
const observer = new MutationObserver(scheduleCheck);
const resizeObserver = new ResizeObserver(scheduleCheck);

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync" && changes.exceptions) apply();
});

if (document.body) {
  apply().then(() => {
    observer.observe(document.body, {
      childList: true,
      attributes: true,
      attributeFilter: ["style", "class"],
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["style", "class"],
    });
    resizeObserver.observe(document.body);
    resizeObserver.observe(document.documentElement);
  });
}
