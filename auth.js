(() => {
  let csrfToken;

  async function getCsrfToken() {
    if (csrfToken) return csrfToken;
    const response = await fetch("/api/csrf", { credentials: "same-origin", cache: "no-store" });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || "Could not start a secure session.");
    csrfToken = body.csrfToken;
    return csrfToken;
  }

  async function submitAuthForm(form) {
    const message = document.querySelector("#form-message");
    const submit = form.querySelector('[type="submit"]');
    const formData = new FormData(form);
    const payload = Object.fromEntries(formData.entries());
    const endpoint = form.dataset.mode === "register" ? "/api/auth/register" : "/api/auth/login";
    message.textContent = "";
    message.classList.remove("visible");
    submit.disabled = true;
    submit.textContent = form.dataset.mode === "register" ? "Creating account…" : "Signing in…";

    try {
      const token = await getCsrfToken();
      const response = await fetch(endpoint, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": token },
        body: JSON.stringify(payload),
      });
      const body = response.status === 204 ? {} : await response.json();
      if (!response.ok) throw new Error(body.error || "We couldn't sign you in. Please try again.");
      window.location.assign("/app");
    } catch (error) {
      message.textContent = error.message;
      message.classList.add("visible");
      submit.disabled = false;
      submit.textContent = form.dataset.mode === "register" ? "Create demo account" : "Sign in";
    }
  }

  async function logout() {
    const button = document.querySelector("#logout-button");
    if (button) button.disabled = true;
    try {
      const token = await getCsrfToken();
      const response = await fetch("/api/auth/logout", {
        method: "POST",
        credentials: "same-origin",
        headers: { "X-CSRF-Token": token },
      });
      if (!response.ok) {
        const body = await response.json();
        throw new Error(body.error || "Could not sign out. Please try again.");
      }
      await response.json();
      window.location.assign("/login");
    } catch (error) {
      if (button) button.disabled = false;
      const message = document.querySelector("#form-message") || document.querySelector("#toast");
      if (message) {
        message.textContent = error.message;
        message.classList.add("visible");
      }
    }
  }

  async function loadProfile() {
    const response = await fetch("/api/me", { credentials: "same-origin", cache: "no-store" });
    if (response.status === 401) {
      window.location.replace("/login");
      return;
    }
    if (!response.ok) throw new Error("Could not load your account.");
    const { user } = await response.json();
    const name = document.querySelector("#user-name");
    const overviewName = document.querySelector("#overview-user-name");
    const sidebarName = document.querySelector("#sidebar-user-name");
    const avatar = document.querySelector("#user-avatar");
    if (name) name.textContent = user.name.split(" ")[0];
    if (overviewName) overviewName.textContent = user.name;
    if (sidebarName) sidebarName.textContent = user.name;
    if (avatar) avatar.textContent = user.name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  }

  document.addEventListener("DOMContentLoaded", () => {
    const form = document.querySelector("#auth-form");
    if (form) form.addEventListener("submit", (event) => {
      event.preventDefault();
      submitAuthForm(form);
    });
    const logoutButton = document.querySelector("#logout-button");
    if (logoutButton) logoutButton.addEventListener("click", logout);
    if (document.querySelector("#user-name")) {
      loadProfile().catch(() => window.location.replace("/login"));
    }
  });

  window.orbitAuth = { getCsrfToken };
})();
