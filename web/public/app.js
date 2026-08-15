const app = document.querySelector("#app");
const toast = document.querySelector("#toast");
const logoutButton = document.querySelector("#logout-button");
const sessionUser = document.querySelector("#session-user");
const BACKEND_URL = (window.RECETARIO_CONFIG?.backendUrl || "").replace(/\/$/, "");
const TOKEN_KEY = "recetario_access_token";
const USER_KEY = "recetario_username";
let toastTimer;

function getToken() { return sessionStorage.getItem(TOKEN_KEY); }

function backendPath(path) { return `${BACKEND_URL}${path}`; }

function setSession(accessToken, username) {
  sessionStorage.setItem(TOKEN_KEY, accessToken);
  sessionStorage.setItem(USER_KEY, username);
  updateSessionUi();
}

function clearSession() {
  sessionStorage.removeItem(TOKEN_KEY);
  sessionStorage.removeItem(USER_KEY);
  updateSessionUi();
}

function updateSessionUi() {
  const username = sessionStorage.getItem(USER_KEY);
  document.body.classList.toggle("authenticated", Boolean(getToken()));
  sessionUser.textContent = username ? `Hola, ${username}` : "";
}

const api = {
  async request(path, options = {}) {
    const { authenticated = true, ...fetchOptions } = options;
    const headers = { ...(fetchOptions.headers || {}) };
    if (fetchOptions.body && !(fetchOptions.body instanceof FormData)) headers["Content-Type"] = "application/json";
    if (authenticated && getToken()) headers.Authorization = `Bearer ${getToken()}`;
    const response = await fetch(backendPath(`/api${path}`), {
      ...fetchOptions,
      headers,
    });
    if (!response.ok) {
      let message = "No se ha podido completar la operación";
      try {
        const error = await response.json();
        message = typeof error.detail === "string" ? error.detail : message;
      } catch (_) {
        // The fallback message is enough when a proxy returns HTML.
      }
      if (response.status === 401 && authenticated) {
        clearSession();
        location.hash = "#/login";
      }
      throw new Error(message);
    }
    return response.status === 204 ? null : response.json();
  },
  list(search = "") {
    const query = search ? `?search=${encodeURIComponent(search)}` : "";
    return this.request(`/recipes${query}`);
  },
  get(id) { return this.request(`/recipes/${id}`); },
  create(data) { return this.request("/recipes", { method: "POST", body: JSON.stringify(data) }); },
  update(id, data) { return this.request(`/recipes/${id}`, { method: "PUT", body: JSON.stringify(data) }); },
  remove(id) { return this.request(`/recipes/${id}`, { method: "DELETE" }); },
  login(username, password) {
    return this.request("/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
      authenticated: false,
    });
  },
};

async function loadProtectedImage(image, path) {
  try {
    const response = await fetch(backendPath(path), {
      headers: { Authorization: `Bearer ${getToken()}` },
    });
    if (!response.ok) throw new Error("No se puede cargar la foto");
    image.src = URL.createObjectURL(await response.blob());
  } catch (_) {
    image.remove();
  }
}

function showToast(message, isError = false) {
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.className = `toast visible${isError ? " error" : ""}`;
  toastTimer = setTimeout(() => { toast.className = "toast"; }, 3200);
}

function showLoading(label = "Preparando la receta…") {
  app.innerHTML = `<div class="loading-page" role="status"><span class="spinner"></span><p>${label}</p></div>`;
}

function showError(error) {
  app.innerHTML = "";
  const box = document.createElement("div");
  box.className = "error-box";
  const title = document.createElement("h2");
  title.textContent = "Algo no ha salido bien";
  const text = document.createElement("p");
  text.textContent = error.message || "No se puede conectar con el servidor.";
  const link = document.createElement("a");
  link.className = "button";
  link.href = "#/";
  link.textContent = "Volver al recetario";
  box.append(title, text, link);
  app.append(box);
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function updateNavigation(route) {
  document.querySelectorAll(".mobile-nav a").forEach((item) => item.classList.remove("active"));
  const active = route === "new" ? "new" : "home";
  document.querySelector(`[data-nav="${active}"]`)?.classList.add("active");
}

function renderLogin() {
  updateNavigation("login");
  app.innerHTML = `
    <section class="login-page">
      <form class="login-card">
        <div class="login-symbol" aria-hidden="true">⌁</div>
        <p class="eyebrow">Recetario privado</p>
        <h1>Bienvenido</h1>
        <p class="lead">Entra con tu usuario para consultar y guardar las recetas de casa.</p>
        <div class="field">
          <label for="login-username">Usuario</label>
          <input id="login-username" name="username" autocomplete="username" autocapitalize="none" required>
        </div>
        <div class="field">
          <label for="login-password">Contraseña</label>
          <input id="login-password" name="password" type="password" autocomplete="current-password" required>
        </div>
        <p class="login-error" role="alert"></p>
        <button class="button button-primary" type="submit">Entrar</button>
      </form>
    </section>`;

  const form = app.querySelector("form");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const submit = form.querySelector("button");
    const errorBox = form.querySelector(".login-error");
    submit.disabled = true;
    submit.textContent = "Entrando…";
    errorBox.textContent = "";
    try {
      const session = await api.login(form.elements.username.value, form.elements.password.value);
      setSession(session.access_token, session.username);
      location.hash = "#/";
      await router();
    } catch (error) {
      errorBox.textContent = error.message;
      submit.disabled = false;
      submit.textContent = "Entrar";
    }
  });
  form.elements.username.focus();
}

function makeMeta(recipe) {
  const meta = element("div", "meta");
  if (recipe.prep_minutes) meta.append(element("span", "", `◷ ${recipe.prep_minutes} min`));
  if (recipe.servings) meta.append(element("span", "", `♙ ${recipe.servings} raciones`));
  return meta;
}

function createRecipeCard(recipe) {
  const card = element("article", "recipe-card");
  const link = document.createElement("a");
  link.href = `#/receta/${recipe.id}`;
  const imageBox = element("div", "card-image");
  if (recipe.cover_image) {
    const image = document.createElement("img");
    image.alt = "";
    image.loading = "lazy";
    loadProtectedImage(image, recipe.cover_image);
    imageBox.append(image);
  } else {
    imageBox.textContent = "⌁";
    imageBox.setAttribute("aria-hidden", "true");
  }
  const body = element("div", "card-body");
  body.append(element("h2", "", recipe.title));
  body.append(element("p", "", recipe.description || "Una receta guardada con cariño."));
  body.append(makeMeta(recipe));
  link.append(imageBox, body);
  card.append(link);
  return card;
}

async function renderHome() {
  updateNavigation("home");
  showLoading("Abriendo el recetario…");
  try {
    const recipes = await api.list();
    app.innerHTML = `
      <section class="hero">
        <div>
          <p class="eyebrow">Recetas de casa</p>
          <h1>¿Qué cocinamos hoy?</h1>
          <p class="lead">Tus platos favoritos, explicados paso a paso y siempre a mano.</p>
        </div>
        <p class="recipe-count"></p>
      </section>
      <label class="search-wrap">
        <span aria-hidden="true">⌕</span>
        <input type="search" placeholder="Buscar por nombre o ingrediente…" aria-label="Buscar recetas">
      </label>
      <section id="recipe-results" aria-live="polite"></section>`;

    const count = app.querySelector(".recipe-count");
    const results = app.querySelector("#recipe-results");
    const search = app.querySelector("input[type=search]");

    const draw = (items) => {
      count.textContent = `${items.length} ${items.length === 1 ? "receta" : "recetas"}`;
      results.innerHTML = "";
      if (!items.length) {
        const empty = element("div", "empty");
        empty.innerHTML = `<div class="empty-illustration" aria-hidden="true">♨</div><h2>Aquí empieza algo rico</h2><p>No hay recetas que mostrar todavía.</p><a class="button button-primary" href="#/nueva">Añadir la primera receta</a>`;
        results.append(empty);
        return;
      }
      const grid = element("div", "recipe-grid");
      items.forEach((recipe) => grid.append(createRecipeCard(recipe)));
      results.append(grid);
    };

    draw(recipes);
    let timer;
    search.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        try { draw(await api.list(search.value)); }
        catch (error) { showToast(error.message, true); }
      }, 250);
    });
  } catch (error) {
    showError(error);
  }
}

function addStepEditor(container, step = { text: "", image_url: null }) {
  const editor = element("div", "step-editor");
  editor.dataset.imageUrl = step.image_url || "";
  const number = element("span", "step-number");
  const content = element("div", "step-content");
  const textarea = document.createElement("textarea");
  textarea.required = true;
  textarea.maxLength = 2000;
  textarea.placeholder = "Describe este paso con claridad…";
  textarea.setAttribute("aria-label", "Descripción del paso");
  textarea.value = step.text;

  const photoRow = element("div", "photo-row");
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/jpeg,image/png,image/webp,image/heic,image/heif";
  input.className = "photo-input";
  input.setAttribute("aria-label", "Foto del paso");
  photoRow.append(input);

  let preview;
  if (step.image_url) {
    preview = document.createElement("img");
    preview.className = "preview";
    preview.alt = "Foto actual del paso";
    loadProtectedImage(preview, step.image_url);
    photoRow.prepend(preview);
    const removePhoto = element("button", "link-button", "Quitar foto");
    removePhoto.type = "button";
    removePhoto.addEventListener("click", () => {
      editor.dataset.imageUrl = "";
      preview.remove();
      removePhoto.remove();
      input.value = "";
    });
    photoRow.append(removePhoto);
  }

  input.addEventListener("change", () => {
    if (!input.files[0]) return;
    if (preview) preview.remove();
    preview = document.createElement("img");
    preview.className = "preview";
    preview.src = URL.createObjectURL(input.files[0]);
    preview.alt = "Vista previa de la foto";
    photoRow.prepend(preview);
  });

  const remove = element("button", "remove-step", "×");
  remove.type = "button";
  remove.title = "Eliminar paso";
  remove.setAttribute("aria-label", "Eliminar este paso");
  remove.addEventListener("click", () => {
    if (container.children.length === 1) {
      showToast("La receta necesita al menos un paso", true);
      return;
    }
    editor.remove();
    renumberSteps(container);
  });

  content.append(textarea, photoRow);
  editor.append(number, content, remove);
  container.append(editor);
  renumberSteps(container);
  if (!step.text) textarea.focus();
}

function renumberSteps(container) {
  [...container.children].forEach((step, index) => {
    step.querySelector(".step-number").textContent = index + 1;
  });
}

async function uploadImage(file) {
  const body = new FormData();
  body.append("file", file);
  const response = await fetch(backendPath("/media/upload"), {
    method: "POST",
    headers: { Authorization: `Bearer ${getToken()}` },
    body,
  });
  if (response.status === 401) {
    clearSession();
    location.hash = "#/login";
  }
  if (!response.ok) {
    let message = "No se ha podido subir una foto";
    try { message = (await response.json()).detail || message; } catch (_) {}
    throw new Error(message);
  }
  return response.json();
}

async function renderForm(recipeId = null) {
  updateNavigation("new");
  let recipe = null;
  if (recipeId) {
    showLoading("Cargando la receta…");
    try { recipe = await api.get(recipeId); }
    catch (error) { showError(error); return; }
  }

  app.innerHTML = `
    <section class="form-shell">
      <a href="${recipe ? `#/receta/${recipe.id}` : "#/"}" class="back-link">← Volver</a>
      <header class="form-header">
        <p class="eyebrow">${recipe ? "Editar" : "Nueva receta"}</p>
        <h1>${recipe ? "Ajusta tu receta" : "Guarda algo delicioso"}</h1>
      </header>
      <form class="recipe-form">
        <section class="form-card">
          <h2>Lo esencial</h2>
          <div class="field"><label for="title">Nombre de la receta</label><input id="title" name="title" required maxlength="140" placeholder="Ej. Lentejas de la abuela"></div>
          <div class="field"><label for="description">Descripción</label><textarea id="description" name="description" maxlength="1500" placeholder="Una pequeña historia, cuándo la preparas…"></textarea></div>
          <div class="field-row">
            <div class="field"><label for="servings">Raciones</label><input id="servings" name="servings" type="number" inputmode="numeric" min="1" max="100" placeholder="4"></div>
            <div class="field"><label for="prep_minutes">Tiempo total (min)</label><input id="prep_minutes" name="prep_minutes" type="number" inputmode="numeric" min="1" max="10000" placeholder="45"></div>
          </div>
        </section>
        <section class="form-card">
          <h2>Ingredientes</h2>
          <div class="field">
            <label for="ingredients">Uno por línea</label>
            <textarea id="ingredients" name="ingredients" required placeholder="2 cebollas&#10;400 g de tomate&#10;Aceite de oliva"></textarea>
            <small>Así aparecerán ordenados y serán fáciles de consultar mientras cocinas.</small>
          </div>
        </section>
        <section class="form-card">
          <h2>Preparación</h2>
          <div id="steps" class="steps-list"></div>
          <button id="add-step" class="button button-small" type="button">＋ Añadir otro paso</button>
        </section>
        <div class="form-actions">
          <a class="button" href="${recipe ? `#/receta/${recipe.id}` : "#/"}">Cancelar</a>
          <button class="button button-primary" type="submit">${recipe ? "Guardar cambios" : "Guardar receta"}</button>
        </div>
      </form>
    </section>`;

  const form = app.querySelector("form");
  const steps = app.querySelector("#steps");
  if (recipe) {
    form.elements.title.value = recipe.title;
    form.elements.description.value = recipe.description;
    form.elements.servings.value = recipe.servings || "";
    form.elements.prep_minutes.value = recipe.prep_minutes || "";
    form.elements.ingredients.value = recipe.ingredients.join("\n");
    recipe.steps.forEach((step) => addStepEditor(steps, step));
  } else {
    addStepEditor(steps);
  }

  app.querySelector("#add-step").addEventListener("click", () => addStepEditor(steps));
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const submit = form.querySelector("button[type=submit]");
    const originalLabel = submit.textContent;
    submit.disabled = true;
    try {
      const stepEditors = [...steps.querySelectorAll(".step-editor")];
      const stepData = [];
      for (let index = 0; index < stepEditors.length; index += 1) {
        const editor = stepEditors[index];
        const file = editor.querySelector("input[type=file]").files[0];
        let imageUrl = editor.dataset.imageUrl || null;
        if (file) {
          submit.textContent = `Subiendo foto ${index + 1} de ${stepEditors.length}…`;
          imageUrl = (await uploadImage(file)).url;
        }
        stepData.push({ text: editor.querySelector("textarea").value.trim(), image_url: imageUrl });
      }

      submit.textContent = "Guardando…";
      const payload = {
        title: form.elements.title.value.trim(),
        description: form.elements.description.value.trim(),
        servings: form.elements.servings.value ? Number(form.elements.servings.value) : null,
        prep_minutes: form.elements.prep_minutes.value ? Number(form.elements.prep_minutes.value) : null,
        ingredients: form.elements.ingredients.value.split("\n").map((item) => item.trim()).filter(Boolean),
        steps: stepData,
      };
      const saved = recipe ? await api.update(recipe.id, payload) : await api.create(payload);
      showToast(recipe ? "Cambios guardados" : "Receta guardada");
      location.hash = `#/receta/${saved.id}`;
    } catch (error) {
      showToast(error.message, true);
      submit.disabled = false;
      submit.textContent = originalLabel;
    }
  });
}

async function renderRecipe(id) {
  updateNavigation("home");
  showLoading();
  try {
    const recipe = await api.get(id);
    app.innerHTML = "";
    const shell = element("article", "detail-shell");
    const back = element("a", "back-link", "← Todas las recetas");
    back.href = "#/";

    const header = element("header", "detail-header");
    const titleBox = element("div");
    titleBox.append(element("p", "eyebrow", "Receta de casa"), element("h1", "", recipe.title));
    if (recipe.description) titleBox.append(element("p", "detail-description", recipe.description));
    const actions = element("div", "detail-actions");
    const edit = element("a", "button button-small", "Editar");
    edit.href = `#/editar/${recipe.id}`;
    const remove = element("button", "button button-small button-danger", "Eliminar");
    remove.type = "button";
    remove.addEventListener("click", async () => {
      if (!confirm(`¿Eliminar “${recipe.title}”? Esta acción no se puede deshacer.`)) return;
      remove.disabled = true;
      try {
        await api.remove(recipe.id);
        showToast("Receta eliminada");
        location.hash = "#/";
      } catch (error) {
        remove.disabled = false;
        showToast(error.message, true);
      }
    });
    actions.append(edit, remove);
    header.append(titleBox, actions);

    const detailMeta = element("div", "detail-meta");
    if (recipe.prep_minutes) detailMeta.append(element("span", "", `◷ ${recipe.prep_minutes} min`));
    if (recipe.servings) detailMeta.append(element("span", "", `♙ ${recipe.servings} raciones`));

    const ingredients = element("section", "ingredients");
    ingredients.append(element("h2", "", "Ingredientes"));
    const list = document.createElement("ul");
    recipe.ingredients.forEach((ingredient) => list.append(element("li", "", ingredient)));
    ingredients.append(list);

    const method = element("section", "method");
    method.append(element("h2", "", "Paso a paso"));
    const methodList = element("div", "method-list");
    recipe.steps.forEach((step, index) => {
      const item = element("div", "method-step");
      item.append(element("span", "method-number", String(index + 1)));
      const content = element("div");
      content.append(element("p", "", step.text));
      if (step.image_url) {
        const image = document.createElement("img");
        image.alt = `Foto del paso ${index + 1}`;
        image.loading = "lazy";
        loadProtectedImage(image, step.image_url);
        content.append(image);
      }
      item.append(content);
      methodList.append(item);
    });
    method.append(methodList);
    shell.append(back, header, detailMeta, ingredients, method);
    app.append(shell);
  } catch (error) {
    showError(error);
  }
}

async function router() {
  const parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  window.scrollTo(0, 0);
  if (!getToken()) {
    renderLogin();
    return;
  }
  if (parts[0] === "login") {
    location.hash = "#/";
    return;
  }
  if (!parts.length) await renderHome();
  else if (parts[0] === "nueva") await renderForm();
  else if (parts[0] === "receta" && /^\d+$/.test(parts[1])) await renderRecipe(parts[1]);
  else if (parts[0] === "editar" && /^\d+$/.test(parts[1])) await renderForm(parts[1]);
  else {
    location.hash = "#/";
    return;
  }
  app.focus({ preventScroll: true });
}

window.addEventListener("hashchange", router);
window.addEventListener("DOMContentLoaded", () => {
  updateSessionUi();
  logoutButton.addEventListener("click", () => {
    clearSession();
    location.hash = "#/login";
    router();
  });
  router();
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js");
});
