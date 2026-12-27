/**
 * Worker « agrireseauonline » — frontal Cloudflare d'AgriRéseau.
 *
 * - Sert le frontend statique (dossier public/) via la liaison ASSETS.
 * - Renvoie toutes les requêtes /api/* vers le service Render
 *   « agrireseau-pro », qui héberge l'application Express + la base Neon.
 *   Les cookies de session (express-session) sont transmis dans les deux
 *   sens, donc la connexion fonctionne à travers le proxy.
 * - Toute autre adresse inconnue renvoie index.html (application
 *   monopage), comme le faisait app.get('*') dans server.js.
 */

const RENDER_ORIGIN = "https://agrireseau-pro.onrender.com";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/api/")) {
      const upstream = new URL(url.pathname + url.search, RENDER_ORIGIN);
      const headers = new Headers(request.headers);
      headers.set("host", upstream.host);

      const response = await fetch(upstream, {
        method: request.method,
        headers,
        body:
          request.method === "GET" || request.method === "HEAD"
            ? undefined
            : request.body,
        redirect: "manual",
      });

      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
    }

    let assetResponse;
    try {
      assetResponse = await env.ASSETS.fetch(request);
    } catch (error) {
      console.error("ASSETS.fetch failed", url.pathname, error);
      assetResponse = null;
    }
    // Application monopage : une adresse sans fichier correspondant
    // (/commercial, lien d'affiliation…) reçoit index.html en 200 à la
    // même adresse, comme app.get('*') dans server.js. Sans ce repli,
    // la liaison ASSETS répondait 500 (erreur 1101) sur ces adresses.
    if (
      (!assetResponse || assetResponse.status === 404) &&
      (request.method === "GET" || request.method === "HEAD") &&
      !/\.[a-z0-9]+$/i.test(url.pathname)
    ) {
      assetResponse = await env.ASSETS.fetch(new URL("/", url.origin).href);
    }
    if (!assetResponse) {
      return new Response("Service indisponible", { status: 503 });
    }
    // Un fichier absent (image, script…) ne doit pas recevoir index.html
    // en 200 : le repli SPA d'ASSETS le fait, on rétablit un vrai 404
    // (sinon le précache PWA pourrait stocker du HTML comme icône).
    if (
      /\.(?!html$)[a-z0-9]+$/i.test(url.pathname) &&
      (assetResponse.headers.get("content-type") || "").includes("text/html")
    ) {
      return new Response("Introuvable", { status: 404 });
    }
    // HTML/CSS/JS/manifest et le service worker lui-même : revalidation
    // systématique, pour qu'une PWA installée détecte la nouvelle version
    // (le service worker fait ensuite du network-first avec repli cache).
    // Les réponses /api/* ci-dessus ne sont pas touchées (cookies, auth).
    if (
      url.pathname === "/" ||
      !/\.[a-z0-9]+$/i.test(url.pathname) ||
      /\.(?:html|css|js|webmanifest)$/i.test(url.pathname)
    ) {
      const headers = new Headers(assetResponse.headers);
      headers.set("Cache-Control", "no-cache");
      return new Response(assetResponse.body, {
        status: assetResponse.status,
        statusText: assetResponse.statusText,
        headers,
      });
    }
    return assetResponse;
  },
};
