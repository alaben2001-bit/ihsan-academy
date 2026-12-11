/* أكاديمية الإحسان — طبقة الحركة والتفاعل. لا تغيّر منطق التطبيق. */
(() => {
  "use strict";

  const reduced = () => Boolean(
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ||
    document.documentElement.classList.contains("reduced-motion") ||
    document.documentElement.classList.contains("ihsan-reduced-motion")
  );

  // 1) عدّاد تصاعدي لأرقام الإحصاءات، وليس لأي رقم يحتوي نصًا إضافيًا.
  function animateNumber(el) {
    const target = Number(el.textContent.trim().replace(/,/g, ""));
    if (!Number.isFinite(target) || el.dataset.uiCounted) return;
    el.dataset.uiCounted = "1";
    if (reduced() || target === 0) return;
    const start = performance.now();
    const duration = 700;
    el.classList.add("ui-count");
    const tick = now => {
      const progress = Math.min(1, (now - start) / duration);
      el.textContent = String(Math.round(target * (1 - Math.pow(1 - progress, 3))));
      if (progress < 1) requestAnimationFrame(tick);
      else el.textContent = String(target);
    };
    el.textContent = "0";
    requestAnimationFrame(tick);
  }

  // 2) ظهور متدرج لعناصر الصفحة بعد كل إعادة رسم.
  function reveal() {
    const view = document.getElementById("view");
    const root = view || document.getElementById("app");
    if (!root) return;
    const targets = view
      ? view.querySelectorAll(".stat, .card, .learning-domain-card")
      : root.querySelectorAll(".module-welcome, .module-card, .auth-layout .welcome, .auth-layout .panel");
    targets.forEach((el, index) => {
      if (el.dataset.uiR) return;
      el.dataset.uiR = "1";
      if (reduced()) return;
      el.classList.add("ui-reveal");
      el.style.setProperty("--d", Math.min(index, 8) * 55 + "ms");
    });
    if (view) view.querySelectorAll(".stat strong, .stat .num").forEach(animateNumber);
    mountAcademyWorld();
  }

  let scheduled = false;
  function scheduleReveal() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      reveal();
    });
  }

  // 4) بوابة ثلاثية الأبعاد تظهر في لوحة اليوم فقط، دون لمس بيانات التطبيق أو مساراته.
  function mountAcademyWorld() {
    const view = document.getElementById("view");
    if (!view || view.querySelector(".ihsan-world-hero")) return;
    // هذه العلامة موجودة في لوحة اليوم وحدها، فلا تظهر الزخرفة داخل صفحات الإدارة الأخرى.
    if (!view.querySelector(".daily-nourishment-grid")) return;

    const student = Boolean(view.querySelector(".student-dashboard"));
    const anchor = student ? view.querySelector(".student-dashboard") : view.querySelector(".stats");
    if (!anchor) return;

    const hero = document.createElement("section");
    hero.className = "ihsan-world-hero";
    hero.setAttribute("aria-labelledby", "ihsan-world-title");
    hero.innerHTML =
      '<div class="ihsan-world-copy">' +
        '<span class="ihsan-world-kicker">مَنَارَاتُ العِلْمِ وَبَسَاتِينُ الإِحْسَان</span>' +
        '<h2 id="ihsan-world-title">' + (student ? 'رحلتك في بناء العلم والعمل' : 'عالمٌ يجمع العلمَ بالعمل') + '</h2>' +
        '<p>' + (student
          ? 'خطوة واضحة كل يوم: تعلّم، راجع، أحسن خُلُقك، وثبّت ما أنجزت.'
          : 'بيئة تعليمية مترابطة؛ أبوابها واضحة، وأدواتها قريبة، وعمقها البصري لا يزاحم إنجاز المهام.') + '</p>' +
        '<button class="ihsan-world-toggle" type="button" aria-pressed="false">غيّر زاوية المشهد</button>' +
      '</div>' +
      '<div class="ihsan-world-stage" aria-hidden="true">' +
        '<div class="ihsan-world-scene">' +
          '<div class="ihsan-world-ground"></div>' +
          '<div class="ihsan-world-orbit"></div>' +
          '<div class="ihsan-world-hall"></div>' +
          '<i class="ihsan-world-column one"></i><i class="ihsan-world-column two"></i>' +
          '<div class="ihsan-world-step"></div>' +
        '</div>' +
      '</div>';

    anchor.before(hero);
    const scene = hero.querySelector(".ihsan-world-scene");
    const toggle = hero.querySelector(".ihsan-world-toggle");
    toggle.addEventListener("click", () => {
      const opened = hero.classList.toggle("is-open");
      toggle.setAttribute("aria-pressed", String(opened));
      toggle.textContent = opened ? "إعادة المنظور" : "غيّر زاوية المشهد";
    });

    if (!reduced() && window.matchMedia?.("(pointer: fine)").matches) {
      hero.addEventListener("pointermove", event => {
        const rect = hero.getBoundingClientRect();
        const x = (event.clientX - rect.left) / rect.width - .5;
        const y = (event.clientY - rect.top) / rect.height - .5;
        scene.style.setProperty("--world-tilt-x", (y * -5).toFixed(2) + "deg");
        scene.style.setProperty("--world-tilt-y", (x * 7).toFixed(2) + "deg");
      });
      hero.addEventListener("pointerleave", () => {
        scene.style.setProperty("--world-tilt-x", "0deg");
        scene.style.setProperty("--world-tilt-y", "0deg");
      });
    }
  }

  // App shell re-renders #view, so observe the stable #app container.
  function watch() {
    const app = document.getElementById("app");
    if (!app) return setTimeout(watch, 300);
    new MutationObserver(scheduleReveal).observe(app, { childList: true, subtree: true });
    scheduleReveal();
  }

  // 3) تكبير الإحصاءات والرسوم اختياريًا، دون اعتراض البطاقات القابلة للنقر.
  function openZoom(source) {
    const overlay = document.createElement("div");
    overlay.className = "ui-zoom-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "عرض مكبّر");

    const panel = document.createElement("div");
    panel.className = "ui-zoom-panel";

    const stage = document.createElement("div");
    stage.className = "ui-zoom-stage";
    const clone = source.cloneNode(true);
    clone.querySelectorAll?.("[id]").forEach(node => node.removeAttribute("id"));
    clone.querySelectorAll?.("a").forEach(node => node.removeAttribute("href"));
    clone.querySelectorAll?.("button, input, select, textarea").forEach(node => {
      node.setAttribute("tabindex", "-1");
      if ("disabled" in node) node.disabled = true;
    });
    stage.appendChild(clone);

    const bar = document.createElement("div");
    bar.className = "ui-zoom-bar";
    bar.innerHTML = '<button type="button" data-z="in" aria-label="تكبير">+</button>' +
      '<button type="button" data-z="out" aria-label="تصغير">−</button>' +
      '<button type="button" data-z="reset" aria-label="إعادة الحجم">↺</button>' +
      '<button type="button" data-z="close" aria-label="إغلاق">×</button>';

    panel.append(stage, bar);
    overlay.appendChild(panel);
    document.body.appendChild(overlay);

    let scale = 1;
    const apply = () => { clone.style.transform = `scale(${scale})`; };
    const onKey = event => { if (event.key === "Escape") close(); };
    const close = () => {
      overlay.remove();
      document.removeEventListener("keydown", onKey);
      try { source.focus?.({ preventScroll: true }); } catch (error) {}
    };
    bar.addEventListener("click", event => {
      const action = event.target.closest("[data-z]")?.dataset.z;
      if (action === "in") scale = Math.min(3, scale + 0.25);
      if (action === "out") scale = Math.max(1, scale - 0.25);
      if (action === "reset") scale = 1;
      if (action === "close") return close();
      apply();
    });
    stage.addEventListener("wheel", event => {
      event.preventDefault();
      scale = Math.min(3, Math.max(1, scale - Math.sign(event.deltaY) * 0.1));
      apply();
    }, { passive: false });
    overlay.addEventListener("click", event => { if (event.target === overlay) close(); });
    document.addEventListener("keydown", onKey);
    bar.querySelector('[data-z="close"]').focus();
  }

  document.addEventListener("click", event => {
    if (window.getSelection?.().toString()) return;
    const target = event.target.closest("#view .stat, #view .card svg, #view .ui-zoomable");
    if (!target) return;
    if (target.closest("button, a, input, select, textarea, label, summary")) return;
    if (getComputedStyle(target).cursor === "pointer") return;
    openZoom(target);
  });

  watch();
})();
