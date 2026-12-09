// Apply the saved visual identity before the stylesheet paints, so there is no flash.
(function () {
  var presets = {
    "ruby-night": { scheme: "dark", color: "#30091a" },
    "emerald-night": { scheme: "dark", color: "#071d16" },
    "ruby-day": { scheme: "light", color: "#fdf5f2" },
    "emerald-day": { scheme: "light", color: "#f4f7f2" }
  };
  // Default (owner-approved 2026-12-09): deep-green dark; soft light green
  // when the system prefers light. A system-derived choice is not persisted,
  // so an OS change is respected on the next visit.
  var id = "emerald-night";
  try {
    var stored = localStorage.getItem("ihsan_identity");
    if (presets[stored]) {
      id = stored;
      // "ruby-night" was the old automatic default. Migrate it to the approved emerald identity
      // unless the visitor explicitly selected it in the identity studio or the legacy theme control.
      var legacyIndex = localStorage.getItem("ihsan_theme_index");
      var intentionallySaved = localStorage.getItem("ihsan_identity_choice_saved") === "1" || legacyIndex === "0";
      if (stored === "ruby-night" && !intentionallySaved) {
        id = "emerald-night";
        try { localStorage.setItem("ihsan_identity", id); } catch (e) {}
      }
    } else {
      // One-time migration from legacy theme keys (kept local-only; no data changes).
      var legacyIndex = localStorage.getItem("ihsan_theme_index");
      var legacyMode = localStorage.getItem("ihsan_theme_mode");
      var migrated = legacyIndex === "1" || legacyIndex === "0";
      if (legacyIndex === "1") id = "emerald-night";
      else if (legacyIndex === "0") id = "ruby-night";
      else if (window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches) id = "emerald-day";
      if (migrated) { try { localStorage.setItem("ihsan_identity", id); } catch (e) {} }
    }
  } catch (error) {}
  var preset = presets[id];
  var root = document.documentElement;
  root.setAttribute("data-identity", id);
  root.setAttribute("data-appearance", preset.scheme);
  root.setAttribute("data-appearance-palette", id);
  root.setAttribute("data-appearance-background", "classic");
  root.style.colorScheme = preset.scheme;
  var schemeMeta = document.querySelector('meta[name="color-scheme"]');
  if (schemeMeta) schemeMeta.setAttribute("content", preset.scheme);
  var themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) themeMeta.setAttribute("content", preset.color);
})();
