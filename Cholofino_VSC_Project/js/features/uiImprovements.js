
export function initSmartHeader() {
    const header = document.querySelector(".header-wrap");
    if (!header) return;

    let lastScroll = 0;
    const SCROLL_THRESHOLD = 50; // Lower threshold
    let ticking = false;

    window.addEventListener(
        "scroll",
        () => {
            if (!ticking) {
                window.requestAnimationFrame(() => {
                    const current = window.scrollY;

                    // Ignore negative scroll (rubber band)
                    if (current < 0) {
                        ticking = false;
                        return;
                    }

                    // Always show at top
                    if (current < SCROLL_THRESHOLD) {
                        header.classList.remove("is-hidden");
                    }
                    // Scroll Down -> Hide
                    else if (current > lastScroll && !header.classList.contains("is-hidden")) {
                        // Check if near bottom
                        if (window.innerHeight + current < document.documentElement.scrollHeight) {
                            header.classList.add("is-hidden");
                        }
                    }
                    // Scroll Up -> Show
                    else if (current < lastScroll && header.classList.contains("is-hidden")) {
                        header.classList.remove("is-hidden");
                    }

                    lastScroll = Math.max(0, current);
                    ticking = false;
                });
                ticking = true;
            }
        },
        { passive: true }
    );
}

export function initCinematicSearch() {
    const input = document.getElementById("q");
    if (!input) return;

    const onFocus = () => document.body.classList.add("is-searching");
    const onBlur = () => setTimeout(() => document.body.classList.remove("is-searching"), 100);

    input.addEventListener("focus", onFocus);
    input.addEventListener("blur", onBlur);

    input.addEventListener("keydown", (e) => {
        if (e.key === "Escape") input.blur();
    });
}

export function initRipple() {
    document.addEventListener("click", (e) => {
        const target = e.target.closest(".btn, .news-card, .navbar a, .brand");
        if (!target) return;

        const style = getComputedStyle(target);
        if (style.position === "static") {
            target.style.position = "relative";
            target.style.overflow = "hidden";
        }

        const rect = target.getBoundingClientRect();
        const size = Math.max(rect.width, rect.height);
        const x = e.clientX - rect.left - size / 2;
        const y = e.clientY - rect.top - size / 2;

        const ripple = document.createElement("span");
        ripple.className = "ripple-effect";
        ripple.style.width = ripple.style.height = `${size}px`;
        ripple.style.left = `${x}px`;
        ripple.style.top = `${y}px`;

        target.appendChild(ripple);

        setTimeout(() => {
            ripple.remove();
        }, 600);
    });
}

export function showSkeletons() {
    const grid = document.getElementById("newsGrid");
    if (!grid) return;

    let html = "";
    for (let i = 0; i < 6; i++) {
        html += `
      <article class="news-card skeleton-card">
        <div class="news-media skeleton" style="aspect-ratio: 16/9;"></div>
        <div class="news-body">
          <div class="skeleton" style="width: 30%; height: 20px; margin-bottom: 10px;"></div>
          <div class="skeleton" style="width: 90%; height: 24px; margin-bottom: 8px;"></div>
          <div class="skeleton" style="width: 60%; height: 24px; margin-bottom: 12px;"></div>
          <div class="skeleton" style="width: 100%; height: 60px;"></div>
        </div>
      </article>
    `;
    }
    grid.innerHTML = html;
}

// === ULTRA PACK (Editorial Edition) ===

// Feature 11: Subtle Tilt (News Style)
export function initSubtleTilt() {
    let _tiltRAF = null;
    document.addEventListener('mousemove', (e) => {
        if (_tiltRAF) return;
        _tiltRAF = requestAnimationFrame(() => {
            const card = e.target.closest('.news-card');
            if (!card) { _tiltRAF = null; return; }

            const rect = card.getBoundingClientRect();
            const x = e.clientX - rect.left;
            const y = e.clientY - rect.top;

            // Very subtle rotation (max 1.5 deg)
            const w = rect.width;
            const h = rect.height;

            const px = (x / w) * 2 - 1;
            const py = (y / h) * 2 - 1;

            const rX = py * -1.5;
            const rY = px * 1.5;

            card.style.transform = `perspective(1000px) rotateX(${rX}deg) rotateY(${rY}deg) scale(1.02)`;
            _tiltRAF = null;
        });
    });

    document.addEventListener('mouseout', (e) => {
        const card = e.target.closest('.news-card');
        if (card) {
            card.style.transform = '';
        }
    });
}

// Feature 13: Nav Pill (Liquid)
export function initNavPill() {
    const nav = document.querySelector('.navbar');
    if (!nav) return;

    let pill = nav.querySelector('.nav-pill');
    if (!pill) {
        pill = document.createElement('div');
        pill.className = 'nav-pill';
        nav.prepend(pill);
    }

    const update = () => {
        const active = nav.querySelector('a[aria-current="page"]');
        if (active) {
            pill.style.opacity = '1';
            pill.style.width = `${active.offsetWidth}px`;
            pill.style.left = `${active.offsetLeft}px`;
        } else {
            pill.style.opacity = '0';
        }
    };

    update();
    window.addEventListener('resize', update);

    nav.addEventListener('click', (e) => {
        if (e.target.tagName === 'A') setTimeout(update, 50);
    });
}

// Feature 14: Parallax Hero (Subtle)
export function initParallaxHero() {
    // Disabled by user request (Static Hero)
    /*
    const heroImg = document.getElementById('heroImg');
    if (!heroImg) return;

    window.addEventListener('scroll', () => {
        const scrolled = window.scrollY;
        if (scrolled > 600) return;

        heroImg.style.transform = `translateY(${scrolled * 0.4}px)`;

        const heroTitle = document.getElementById('heroTitle');
        if (heroTitle) {
            heroTitle.style.opacity = Math.max(0, 1 - (scrolled / 400));
        }
    }, { passive: true });
    */
}

// === READER PACK (Trilogy Finale) ===

// Feature 18: Reading Time
export function initReadingTime() {
    // Only for article modal/page
    const calculate = (text) => {
        const words = text.trim().split(/\s+/).length;
        return Math.ceil(words / 200); // 200 wpm
    };

    // We observe the modal opening to inject the time
    const observer = new MutationObserver((mutations) => {
        mutations.forEach((m) => {
            if (m.target.id === 'modalText' && m.target.textContent) {
                const time = calculate(m.target.textContent);
                const meta = document.getElementById('modalMeta');
                if (meta && !meta.innerHTML.includes('⏱️')) {
                    const span = document.createElement('span');
                    span.innerHTML = ` • ⏱️ ${time} min`;
                    meta.appendChild(span);
                }
            }
        });
    });

    const modalText = document.getElementById('modalText');
    if (modalText) observer.observe(modalText, { childList: true, characterData: true, subtree: true });
}

// Feature 20: Cookie Consent (Glass)
export function initCookieConsent() {
    if (localStorage.getItem('cholofino_cookies') === 'accepted') return;

    const html = `
    <div class="cookie-glass" id="cookieBanner">
      <p>🍪 <strong>Mejor experiencia:</strong> Usamos cookies para recordar tu tema y preferencias. ¿Aceptas?</p>
      <div class="cookie-actions">
        <button class="cookie-btn accept" id="cookieAccept">Sí, aceptar</button>
      </div>
    </div>
  `;
    document.body.insertAdjacentHTML('beforeend', html);

    const banner = document.getElementById('cookieBanner');
    const btn = document.getElementById('cookieAccept');

    // Slide in after 2.5s (Avoid GPU freeze by waiting for notification)
    setTimeout(() => banner.classList.add('is-visible'), 2500);

    btn.onclick = () => {
        banner.classList.remove('is-visible');
        localStorage.setItem('cholofino_cookies', 'accepted');
        setTimeout(() => banner.remove(), 600);
    };
}
