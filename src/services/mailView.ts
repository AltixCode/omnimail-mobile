/**
 * Code that runs inside the message WebView, kept as a string because Hermes
 * cannot turn a function back into its source.
 *
 * Mail sets its own colours and fixed widths, so a theme stylesheet cannot fix
 * either: colours are rewritten element by element and wide layouts are scaled.
 */
export const MAIL_VIEW_LIB = `
  var MIN_SCALE = 0.55;

  function parseColor(value) {
    var m = /^rgba?\\(([^)]+)\\)/.exec(value || "");
    if (!m) return null;
    var p = m[1].split(/[ ,\\/]+/).map(parseFloat);
    var a = p.length > 3 ? p[3] : 1;
    return a === 0 ? null : [p[0], p[1], p[2], a];
  }

  function luminance(c) {
    var l = [c[0], c[1], c[2]].map(function (v) {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2];
  }

  function contrast(a, b) {
    var x = luminance(a), y = luminance(b);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  }

  function mix(from, to, amount) {
    return [0, 1, 2].map(function (i) { return Math.round(from[i] + (to[i] - from[i]) * amount); });
  }

  // Only near-white surfaces are replaced; brand colours and dark blocks stay.
  function darkBackground(c) {
    if (luminance(c) < 0.6) return null;
    return mix([17, 24, 39], [255, 255, 255], Math.min(0.12, (1 - luminance(c)) * 0.5));
  }

  function readableText(color, background) {
    if (contrast(color, background) >= 4.5) return null;
    // Keep the sender's hierarchy: as strong on dark as it was on white.
    var wanted = Math.max(4.5, Math.min(13, contrast(color, [255, 255, 255])));
    var target = contrast([255, 255, 255], background) >= contrast([0, 0, 0], background) ? [255, 255, 255] : [0, 0, 0];
    for (var amount = 0.1; amount < 1; amount += 0.05) {
      var next = mix(color, target, amount);
      if (contrast(next, background) >= wanted) return next;
    }
    return target;
  }

  function fitScale(viewWidth, contentWidth) {
    if (!viewWidth || contentWidth <= viewWidth) return 1;
    return Math.max(MIN_SCALE, Math.floor((viewWidth / contentWidth) * 100) / 100);
  }
`;

const APPLY = `
  function paint(el, property, rgb) {
    el.style.setProperty(property, "rgb(" + rgb.join(",") + ")", "important");
  }

  function darkenMail() {
    var elements = [document.body].concat([].slice.call(document.body.querySelectorAll("*")));
    elements.forEach(function (el) {
      var style = getComputedStyle(el);
      var bg = parseColor(style.backgroundColor);
      var dark = bg && darkBackground(bg);
      if (dark) paint(el, "background-color", dark);
      var border = parseFloat(style.borderTopWidth) > 0 && parseColor(style.borderTopColor);
      var darkBorder = border && darkBackground(border);
      if (darkBorder) paint(el, "border-color", mix(darkBorder, [255, 255, 255], 0.15));
    });
    elements.forEach(function (el) {
      var hasText = [].some.call(el.childNodes, function (n) { return n.nodeType === 3 && n.nodeValue.trim(); });
      if (!hasText) return;
      var background = null;
      for (var node = el; node && !background; node = node.parentElement) {
        var style = getComputedStyle(node);
        if (style.backgroundImage !== "none") return;
        background = parseColor(style.backgroundColor);
      }
      var color = parseColor(getComputedStyle(el).color);
      var readable = color && background && readableText(color, background);
      if (readable) paint(el, "color", readable);
    });
  }

  function fitMail() {
    document.body.style.zoom = 1;
    var scale = fitScale(document.documentElement.clientWidth, document.documentElement.scrollWidth);
    document.body.style.zoom = scale;
  }
`;

/** The full script for one message. */
export function mailViewScript(isDark: boolean): string {
  return `${MAIL_VIEW_LIB}${APPLY}
    function reportHeight() {
      var h = Math.ceil(document.body.getBoundingClientRect().bottom);
      if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(String(h));
    }
    function layout() { fitMail(); reportHeight(); }
    ${isDark ? "darkenMail();" : ""}
    layout();
    window.addEventListener("load", layout);
    [].forEach.call(document.images, function (img) { img.addEventListener("load", layout); });
    if (window.ResizeObserver) new ResizeObserver(reportHeight).observe(document.body);
  `;
}
