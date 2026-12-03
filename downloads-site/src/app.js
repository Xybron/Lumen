(() => {
  "use strict";
  // Keep the first photograph continuous. Only the navigation surface changes;
  // fixed positioning means shrinking never shifts the document or its anchors.
  const header = document.querySelector(".site-header");
  let headerFrame = 0;
  function updateHeader() {
    headerFrame = 0;
    header?.classList.toggle("is-scrolled", window.scrollY > 40);
  }
  function queueHeader() {
    if (!headerFrame) headerFrame = requestAnimationFrame(updateHeader);
  }
  function connectHeader() {
    header?.classList.add("header-enhanced");
    updateHeader();
    window.addEventListener("scroll", queueHeader, { passive: true });
  }
  connectHeader();
  // The complete walkthrough is readable without JavaScript. Enhancement turns
  // it into an explicitly controlled tab set; it never advances on a timer.
  const storyTabs = [...document.querySelectorAll("[data-story]")];
  const storyPanels = [...document.querySelectorAll("[data-story-panel]")];
  function selectStory(selected, focus = false) {
    storyTabs.forEach((tab) => {
      const active = tab.dataset.story === selected;
      tab.setAttribute("aria-selected", String(active));
      tab.tabIndex = active ? 0 : -1;
      if (active && focus) tab.focus();
    });
    storyPanels.forEach((panel) => {
      panel.hidden = panel.dataset.storyPanel !== selected;
      panel.setAttribute("role", "tabpanel");
      panel.setAttribute(
        "aria-labelledby",
        `story-tab-${panel.dataset.storyPanel}`,
      );
      panel.tabIndex = 0;
    });
    window.ScrollTrigger?.refresh();
  }
  if (storyTabs.length && storyPanels.length) {
    storyTabs.forEach((tab, index) => {
      tab.addEventListener("click", () => selectStory(tab.dataset.story));
      tab.addEventListener("keydown", (event) => {
        const next =
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? storyTabs.length - 1
              : event.key === "ArrowRight"
                ? (index + 1) % storyTabs.length
                : event.key === "ArrowLeft"
                  ? (index - 1 + storyTabs.length) % storyTabs.length
                  : null;
        if (next === null) return;
        event.preventDefault();
        selectStory(storyTabs[next].dataset.story, true);
      });
    });
    document.querySelector(".story-tabs").hidden = false;
    document.documentElement.classList.add("stories-enhanced");
    selectStory("prepare");
  }
  const tabs = [...document.querySelectorAll("[data-platform]")];
  const panels = [...document.querySelectorAll("[data-panel]")];
  const hint = document.querySelector("#platform-hint");
  const query = new URLSearchParams(location.search);
  const requestedPlatform = query.get("platform");
  const requestedArch = query.get("arch");
  const platform =
    requestedPlatform === "win32"
      ? "windows"
      : requestedPlatform === "darwin"
        ? "mac"
        : /Windows/i.test(navigator.userAgent)
          ? "windows"
          : "mac";

  function selectPlatform(selected, focus = false) {
    tabs.forEach((tab) => {
      const active = tab.dataset.platform === selected;
      tab.setAttribute("aria-selected", String(active));
      tab.tabIndex = active ? 0 : -1;
      if (active && focus) tab.focus();
    });
    panels.forEach((panel) => {
      panel.hidden = panel.dataset.panel !== selected;
      panel.setAttribute("role", "tabpanel");
      panel.tabIndex = 0;
    });
    hint.textContent =
      selected === "mac"
        ? "Choose the chip in your Mac. Find it in Apple menu → About This Mac."
        : "For a Windows PC with a 64-bit Intel or AMD processor.";
    window.ScrollTrigger?.refresh();
  }
  if (tabs.length && panels.length) {
    tabs.forEach((tab, index) => {
      tab.addEventListener("click", () => selectPlatform(tab.dataset.platform));
      tab.addEventListener("keydown", (event) => {
        const next =
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? tabs.length - 1
              : event.key === "ArrowRight"
                ? (index + 1) % tabs.length
                : event.key === "ArrowLeft"
                  ? (index - 1 + tabs.length) % tabs.length
                  : null;
        if (next === null) return;
        event.preventDefault();
        selectPlatform(tabs[next].dataset.platform, true);
      });
    });
    document.querySelector(".platform-tabs").hidden = false;
    document.documentElement.classList.add("enhanced");
    selectPlatform(platform);
    const target =
      requestedPlatform === "darwin" && ["arm64", "x64"].includes(requestedArch)
        ? `mac-${requestedArch}`
        : requestedPlatform === "win32" && requestedArch === "x64"
          ? "windows-x64"
          : null;
    if (target)
      document
        .querySelector(`[data-target="${target}"]`)
        ?.classList.add("is-target");
  }

  function revealAnswer(hash) {
    let id;
    try {
      id = decodeURIComponent(hash.replace(/^#/, ""));
    } catch {
      return;
    }
    const target = document.getElementById(id);
    if (target?.matches(".faq-list details")) {
      target.open = true;
      window.ScrollTrigger?.refresh();
    }
  }
  document.querySelectorAll('a[href^="#"]').forEach((link) =>
    link.addEventListener("click", (event) => {
      revealAnswer(link.hash);
      if (event.detail === 0 && link.classList.contains("skip-link")) {
        const target = document.getElementById("downloads");
        target.tabIndex = -1;
        target.focus({ preventScroll: true });
      }
    }),
  );
  window.addEventListener("hashchange", () => revealAnswer(location.hash));
  revealAnswer(location.hash);
  document
    .querySelectorAll("details")
    .forEach((details) =>
      details.addEventListener("toggle", () => window.ScrollTrigger?.refresh()),
    );

  const toast = document.querySelector(".toast");
  let toastTimer;
  function announce(message) {
    clearTimeout(toastTimer);
    toast.textContent = message;
    toast.hidden = false;
    toastTimer = setTimeout(() => {
      toast.hidden = true;
    }, 4500);
  }
  document.querySelectorAll(".copy-checksum").forEach((button) => {
    button.hidden = false;
    button.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(button.dataset.copy);
        announce("Checksum copied.");
      } catch {
        const input = button.parentElement.querySelector("input");
        input.focus();
        input.select();
        announce("Checksum selected. Use your device’s Copy command.");
      }
    });
  });

  // All content and download links are usable before this enhancement runs.
  // Touch and reduced-motion visitors keep native scrolling.
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const finePointer = matchMedia("(hover: hover) and (pointer: fine)");
  let disposeMotion = () => {};
  let suspended = false;
  function startMotion() {
    disposeMotion();
    disposeMotion = () => {};
    const { gsap, ScrollTrigger, Lenis } = window;
    if (suspended || reduced.matches || !gsap || !ScrollTrigger) return;
    gsap.registerPlugin(ScrollTrigger);
    let lenis;
    let tickerAttached = false;
    let disposed = false;
    // Split only plain heading text. Preserve its complete accessible name and
    // restore the original markup when motion is disabled or the page leaves.
    const headingSnapshots = [...document.querySelectorAll("h1, h2")].map(
      (heading) => ({
        heading,
        html: heading.innerHTML,
        label: heading.getAttribute("aria-label"),
      }),
    );
    headingSnapshots.forEach(({ heading }) => {
      heading.setAttribute(
        "aria-label",
        heading.innerText.replace(/\s+/g, " ").trim(),
      );
      const walker = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT);
      const nodes = [];
      while (walker.nextNode()) nodes.push(walker.currentNode);
      nodes.forEach((node) => {
        const fragment = document.createDocumentFragment();
        node.textContent.split(/(\s+)/).forEach((word) => {
          if (!word.trim()) {
            fragment.append(document.createTextNode(word));
            return;
          }
          const span = document.createElement("span");
          span.className = "motion-word";
          span.setAttribute("aria-hidden", "true");
          span.textContent = word;
          fragment.append(span);
        });
        node.replaceWith(fragment);
      });
    });
    const intro = gsap.timeline();
    const context = gsap.context(() => {
      const reveal = {
        y: 14,
        opacity: 0.7,
        duration: 0.8,
        ease: "power2.out",
        clearProps: "transform,opacity",
      };
      intro
        .from(".hero-intro", reveal, 0)
        .from("h1 .motion-word", { ...reveal, stagger: 0.055 }, 0.08)
        .from(
          ".hero-description, .hero-actions",
          { ...reveal, stagger: 0.1 },
          0.34,
        );
      gsap.utils.toArray(".reveal").forEach((element) => {
        const sequence = gsap.timeline({
          scrollTrigger: { trigger: element, start: "top 94%", once: true },
        });
        const words = element.querySelectorAll("h2 .motion-word");
        if (words.length)
          sequence.from(words, { ...reveal, y: 10, stagger: 0.045 }, 0);
        sequence.from(element, { ...reveal, y: 16 }, words.length ? 0.12 : 0);
      });
      // Optical depth follows the visitor's scroll, never a looping animation.
      // The untransformed composition is the complete touch/no-motion fallback.
      if (finePointer.matches) {
        gsap.utils.toArray(".glass-accent").forEach((accent) => {
          gsap.from(accent, {
            y: 24,
            rotation: -7,
            ease: "none",
            scrollTrigger: {
              trigger: accent,
              start: "top bottom",
              end: "bottom center",
              scrub: true,
            },
          });
        });
        gsap.utils
          .toArray(".community-scene img, .broadcast-photo")
          .forEach((photo) => {
            gsap.fromTo(
              photo,
              { yPercent: -3, scale: 1.08 },
              {
                yPercent: 3,
                scale: 1.08,
                ease: "none",
                scrollTrigger: {
                  trigger: photo.parentElement,
                  start: "top bottom",
                  end: "bottom top",
                  scrub: true,
                },
              },
            );
          });
        gsap.from(".notes-artifacts", {
          y: 55,
          ease: "none",
          scrollTrigger: {
            trigger: ".notes-canvas",
            start: "top 85%",
            end: "center center",
            scrub: true,
          },
        });
      }
    });
    const tick = (seconds) => lenis?.raf(seconds * 1000);
    if (finePointer.matches && Lenis) {
      lenis = new Lenis({
        autoRaf: false,
        smoothWheel: true,
        syncTouch: false,
        duration: 0.85,
        // Lenis already reads the same CSS scroll-padding as native anchors.
        anchors: true,
      });
      lenis.on("scroll", ScrollTrigger.update);
    }
    function activity() {
      const active = !document.hidden && document.hasFocus();
      if (active) {
        intro.resume();
        if (lenis && !tickerAttached) {
          lenis.start();
          gsap.ticker.add(tick);
          tickerAttached = true;
        }
      } else {
        intro.pause();
        if (tickerAttached) {
          gsap.ticker.remove(tick);
          tickerAttached = false;
        }
        lenis?.stop();
      }
    }
    const refresh = () => {
      if (!disposed) {
        lenis?.resize();
        ScrollTrigger.refresh();
      }
    };
    document.fonts?.ready.then(refresh);
    window.addEventListener("load", refresh, { once: true });
    document.addEventListener("visibilitychange", activity);
    window.addEventListener("blur", activity);
    window.addEventListener("focus", activity);
    activity();
    disposeMotion = () => {
      disposed = true;
      document.removeEventListener("visibilitychange", activity);
      window.removeEventListener("blur", activity);
      window.removeEventListener("focus", activity);
      window.removeEventListener("load", refresh);
      gsap.ticker.remove(tick);
      lenis?.destroy();
      intro.kill();
      context.revert();
      headingSnapshots.forEach(({ heading, html, label }) => {
        heading.innerHTML = html;
        if (label === null) heading.removeAttribute("aria-label");
        else heading.setAttribute("aria-label", label);
      });
      ScrollTrigger.getAll().forEach((trigger) => trigger.kill());
    };
  }
  reduced.addEventListener("change", startMotion);
  finePointer.addEventListener("change", startMotion);
  window.addEventListener("pagehide", () => {
    window.removeEventListener("scroll", queueHeader);
    cancelAnimationFrame(headerFrame);
    headerFrame = 0;
    suspended = true;
    disposeMotion();
    clearTimeout(toastTimer);
    toast.hidden = true;
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) {
      connectHeader();
      suspended = false;
      startMotion();
    }
  });
  startMotion();
})();
