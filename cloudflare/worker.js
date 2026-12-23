/**
 * Tu Compra — Cloudflare Worker para guardar cambios de categoría en GitHub.
 *
 * Configura estos secrets en Cloudflare:
 *   GITHUB_TOKEN       Token fine-grained con Contents: Read and write SOLO en Tu-compra.
 *   TURNSTILE_SECRET   Clave secreta del widget Turnstile.
 *
 * Variable:
 *   TURNSTILE_SITE_KEY Clave pública del widget Turnstile.
 *
 * Después de desplegar, configura la URL del Worker en la aplicación.
 */
const OWNER = "camachotirado-maker";
const REPO = "Tu-compra";
const BRANCH = "main";
const CATALOG_PATH = "catalogo/catalogo.json";
const ALLOWED_ORIGIN = "https://camachotirado-maker.github.io";

function cors(origin) {
  const allowed = origin === ALLOWED_ORIGIN ? origin : ALLOWED_ORIGIN;
  return {
    "Access-Control-Allow-Origin": allowed,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin"
  };
}
function json(data, status, origin) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...cors(origin) }
  });
}
async function verifyTurnstile(token, secret, ip) {
  const body = new URLSearchParams({ secret, response: token });
  if (ip) body.set("remoteip", ip);
  const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    body
  });
  const result = await response.json();
  return result.success === true;
}
async function githubRequest(url, token, options = {}) {
  return fetch(url, {
    ...options,
    headers: {
      "Authorization": `Bearer ${token}`,
      "User-Agent": "Tu-compra-Cloudflare-Worker",
      "Accept": "application/vnd.github.object+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(options.headers || {})
    }
  });
}
async function readCatalogFile(fileUrl, token) {
  const metadataResponse = await githubRequest(fileUrl + `?ref=${BRANCH}`, token);
  if (!metadataResponse.ok) return { response: metadataResponse };
  const file = await metadataResponse.json();
  // Para archivos grandes, pedir el contenido raw directamente a la API de GitHub.
  // Se conserva el SHA de la respuesta de metadatos para poder actualizar el archivo después.
  const rawResponse = await githubRequest(fileUrl + `?ref=${BRANCH}`, token, {
    headers: { "Accept": "application/vnd.github.raw" }
  });
  if (!rawResponse.ok) return { response: rawResponse };
  try { return { file, catalog: JSON.parse(await rawResponse.text()) }; }
  catch { return { error: "El catálogo de GitHub no es JSON válido" }; }
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors(origin) });
    }
    if (origin !== ALLOWED_ORIGIN) return json({ error: "Origen no permitido" }, 403, origin);
    const url = new URL(request.url);
    if (url.pathname === "/recipes" && request.method === "POST") {
      if (!env.AI) return json({ error: "Falta activar Workers AI en las conexiones del Worker de Cloudflare." }, 503, origin);
      let body;
      try { body = await request.json(); } catch { return json({ error: "La lista enviada no es válida." }, 400, origin); }
      const items = Array.isArray(body && body.items) ? body.items : [];
      if ((!items.length && body.mode !== "family" && !(body.mode === "single" && body.recipeMode === "family")) || items.length > 100) return json({ error: "Añade entre 1 y 100 productos pendientes a Mi lista." }, 400, origin);
      const cleanItems = items.map(item => ({
        name: String(item && item.name || "").trim().slice(0, 100),
        qty: Math.max(1, Math.min(99, Number(item && item.qty) || 1))
      })).filter(item => item.name);
      if (!cleanItems.length && body.mode !== "family" && !(body.mode === "single" && body.recipeMode === "family")) return json({ error: "No se encontraron productos válidos en Mi lista." }, 400, origin);
      const mode = String(body.mode || "list");
      const single = mode === "single";
      const family = mode === "family" || body.recipeMode === "family";
      const mealType = body.mealType === "cena" ? "cena" : "comida";
      const schema = single ? { recipe: { name: "nombre", level: "Fácil|Medio|Alto", time: "40 min", serves: 5, ingredients: ["cantidad e ingrediente"], steps: ["paso detallado"] } } : { comidas: [{ name: "nombre", level: "Fácil|Medio|Alto", time: "40 min", serves: 5, ingredients: ["cantidad e ingrediente"], steps: ["paso detallado"] }], cenas: [{ name: "nombre", level: "Fácil|Medio|Alto", time: "30 min", serves: 5, ingredients: ["cantidad e ingrediente"], steps: ["paso detallado"] }] };
      const prompt = [
        "Eres un cocinero experto en cocina casera española, económica, saludable y variada.",
        single ? "Genera UNA receta nueva para sustituir la receta indicada. No repitas el plato ni hagas una variación superficial." : "Genera exactamente 10 recetas diferentes para comidas y 10 para cenas.",
        family ? "Es un recetario familiar variado: reparte guisos, verduras, carnes, pescados, arroces, pastas, legumbres y platos al horno." : "Prioriza aprovechar los productos de la lista y mantén variedad real: guisos, verduras, carnes, pescados, arroces, pastas, legumbres y platos al horno.",
        "Todas las cantidades deben ser para EXACTAMENTE 5 personas. Especifica cantidades y unidades en cada ingrediente.",
        "Clasifica cada receta con el campo level, usando exactamente uno de estos valores: Fácil, Medio o Alto. En las 10 comidas genera exactamente 3 Fácil, 4 Medio y 3 Alto; repite esa misma distribución en las 10 cenas. Fácil: técnicas básicas y pocos pasos. Medio: varias tareas o técnicas sencillas. Alto: elaboración más exigente, varias preparaciones o técnicas, sin ingredientes raros ni dificultad artificial. No llames Alto a una receta solo por llevar mucho tiempo. Incluye tiempo razonable, 5 a 8 ingredientes por receta y solo 3 o 4 pasos breves, claros y seguros. Mantén cada receta concisa para que quepan las 20.",
        "Incluye los ingredientes que falten para que la aplicación pueda señalarlos como pendientes de compra.",
        "No repitas recetas. Responde solo con JSON válido, sin Markdown.",
        single ? "Tipo de plato: " + mealType + ". El nivel solicitado es OBLIGATORIAMENTE " + (["Fácil","Medio","Alto"].includes(String(body.level)) ? String(body.level) : "Medio") + ". La receta debe tener una dificultad real acorde: Fácil = preparación sencilla, técnicas básicas y máximo 3 pasos simples; Medio = varias tareas o técnicas domésticas y 3-4 pasos; Alto = elaboración más trabajada, varias preparaciones o técnicas culinarias y 3-4 pasos. No cambies el nivel solicitado ni lo elijas por tu cuenta. Devuelve una receta NUEVA, con nombre y plato claramente distintos; no repitas ni adaptes la receta anterior. Receta anterior PROHIBIDA: " + String(body.avoid || "").slice(0,120) + ". Si el nombre o el plato coincide con el anterior, genera otro plato distinto." : "",
        "Productos de la lista de compra: " + JSON.stringify(cleanItems),
        "Estructura JSON exacta: " + JSON.stringify(schema)
      ].filter(Boolean).join("\\n");
      try {
        const generated = await env.AI.run("@cf/google/gemma-4-26b-a4b-it", {
          messages: [
            { role: "system", content: "Devuelve únicamente un objeto JSON válido, sin Markdown ni texto adicional." },
            { role: "user", content: prompt }
          ],
          response_format: { type: "json_object" },
          max_completion_tokens: 16000,
          chat_template_kwargs: { enable_thinking: false },
          temperature: 0.3
        });
        const rawOutput = generated?.response ?? generated?.choices?.[0]?.message?.content ?? generated?.result?.response ?? "";
        const output = (typeof rawOutput === "string" ? rawOutput : JSON.stringify(rawOutput)).trim()
          .replace(/^\x60{3}(?:json)?\s*/i, "").replace(/\s*\x60{3}$/, "");
        if (!output) return json({ error: "La IA no devolvió contenido de texto. Inténtalo de nuevo." }, 502, origin);
        let parsed;
        try { parsed = JSON.parse(output); }
        catch { return json({ error: "La IA devolvió una respuesta incompleta o no válida. Inténtalo de nuevo." }, 502, origin); }
        const cleanRecipe = recipe => ({ name: String(recipe && recipe.name || "Receta"), level: ["Fácil","Medio","Alto"].includes(String(recipe && recipe.level || "")) ? String(recipe.level) : "Medio", time: String(recipe && recipe.time || "40 min"), serves: 5, ingredients: Array.isArray(recipe && recipe.ingredients) ? recipe.ingredients.map(String).slice(0,30) : [], steps: Array.isArray(recipe && recipe.steps) ? recipe.steps.map(String).slice(0,15) : [] });
        if (single) {
          if (!parsed.recipe || !Array.isArray(parsed.recipe.ingredients) || !Array.isArray(parsed.recipe.steps)) return json({ error: "La IA no ha devuelto una receta completa." }, 502, origin);
          const newRecipe = cleanRecipe(parsed.recipe);
          const requestedLevel = ["Fácil","Medio","Alto"].includes(String(body.level)) ? String(body.level) : "Medio";
          if (newRecipe.name.trim().toLocaleLowerCase("es") === String(body.avoid || "").trim().toLocaleLowerCase("es")) return json({ error: "La IA ha repetido la receta anterior. Pulsa «Cambiar receta» otra vez para obtener un plato diferente." }, 502, origin);
          if (newRecipe.level !== requestedLevel) return json({ error: "La IA no ha respetado el nivel " + requestedLevel + ". Pulsa «Cambiar receta» otra vez." }, 502, origin);
          return json({ recipe: newRecipe }, 200, origin);
        }
        if (!Array.isArray(parsed.comidas) || !Array.isArray(parsed.cenas) || parsed.comidas.length < 10 || parsed.cenas.length < 10) return json({ error: "La IA no ha devuelto las 20 recetas completas. Pulsa actualizar para intentarlo otra vez." }, 502, origin);
        return json({ comidas: parsed.comidas.slice(0,10).map(cleanRecipe), cenas: parsed.cenas.slice(0,10).map(cleanRecipe) }, 200, origin);
      } catch (error) {
        return json({ error: "No se pudieron generar las recetas. " + String(error && error.message || "").slice(0, 180) }, 502, origin);
      }
    }

    if (!env.GITHUB_TOKEN) return json({ error: "Falta configurar GITHUB_TOKEN" }, 500, origin);

    if (request.method === "GET") {
      const url = `https://api.github.com/repos/${OWNER}/${REPO}/contents/${CATALOG_PATH}`;
      const loaded = await readCatalogFile(url, env.GITHUB_TOKEN);
      if (loaded.response && !loaded.response.ok) {
        const detail = (await loaded.response.text()).slice(0, 500);
        return json({ error: "No se pudo leer el catálogo", githubStatus: loaded.response.status, detail }, 502, origin);
      }
      if (loaded.error) return json({ error: loaded.error }, 500, origin);
      const catalog = loaded.catalog;
      const overrides = {};
      for (const product of (catalog.products || [])) {
        const key = [product.shop || "", product.product_id || "", String(product.name || "").toLocaleLowerCase("es"), String(product.brand || "").toLocaleLowerCase("es")].join("|");
        overrides[key] = product.category || "";
      }
      return json({ overrides }, 200, origin);
    }

    if (request.method !== "POST") return json({ error: "Método no permitido" }, 405, origin);
    if (!env.TURNSTILE_SECRET) return json({ error: "Falta configurar TURNSTILE_SECRET" }, 500, origin);

    let body;
    try { body = await request.json(); } catch { return json({ error: "Solicitud no válida" }, 400, origin); }
    const { shop, productId, name, brand, category, turnstileToken } = body || {};
    if (!name || !category || !turnstileToken || !["Lidl", "Mercadona", "Ambos"].includes(shop)) {
      return json({ error: "Faltan datos obligatorios" }, 400, origin);
    }
    const validTurnstile = await verifyTurnstile(turnstileToken, env.TURNSTILE_SECRET, request.headers.get("CF-Connecting-IP"));
    if (!validTurnstile) return json({ error: "No se pudo verificar la solicitud" }, 403, origin);

    const fileUrl = `https://api.github.com/repos/${OWNER}/${REPO}/contents/${CATALOG_PATH}`;
    const loaded = await readCatalogFile(fileUrl, env.GITHUB_TOKEN);
    if (loaded.response && !loaded.response.ok) {
      const detail = (await loaded.response.text()).slice(0, 500);
      return json({ error: "No se pudo leer el catálogo de GitHub", githubStatus: loaded.response.status, detail }, 502, origin);
    }
    if (loaded.error) return json({ error: loaded.error }, 500, origin);
    const file = loaded.file;
    const catalog = loaded.catalog;

    const normalizedName = String(name).trim().toLocaleLowerCase("es");
    const match = (catalog.products || []).find(p =>
      String(p.shop || "") === shop &&
      (productId ? String(p.product_id || "") === String(productId) :
        String(p.name || "").trim().toLocaleLowerCase("es") === normalizedName &&
        String(p.brand || "").toLocaleLowerCase("es") === String(brand || "").toLocaleLowerCase("es"))
    );
    if (!match) return json({ error: "No se encontró el producto en el catálogo compartido" }, 404, origin);
    match.category = String(category);

    const text = JSON.stringify(catalog, null, 2);
    const bytes = new TextEncoder().encode(text);
    let binary = "";
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    const encoded = btoa(binary);
    const put = await githubRequest(fileUrl, env.GITHUB_TOKEN, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: `Actualizar categoría: ${String(name).slice(0, 70)}`,
        content: encoded,
        sha: file.sha,
        branch: BRANCH
      })
    });
    if (!put.ok) {
      const detail = await put.text();
      return json({ error: "GitHub no pudo guardar el cambio", detail: detail.slice(0, 300) }, 502, origin);
    }
    return json({ ok: true, category }, 200, origin);
  }
};
